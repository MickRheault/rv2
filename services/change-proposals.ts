import { getSupabaseAdmin } from '@/lib/supabase/admin';
import {
  CANONICAL_CONDITION_TYPE_NAMES,
  ConditionTypeCatalog,
  getExplicitConditionName,
  getExplicitConditionTypeId,
  resolveConditionName,
  resolveConditionNotes,
  resolveConditionTypeIdFromEntry,
  toConditionNotesMap,
} from '@/lib/motorcycle-conditions-helpers';
import { normalizeMotorcycleYearRange } from '@/lib/utils';
import { getShopUrl } from '@/lib/utils/urls';
import {
  convertLegacyRateTiersToOffers,
  hydrateRentalOffersFromRows,
  NormalizedRentalOffer,
  projectOffersToLegacyDaily,
  RentalOfferConflictError,
} from '@/lib/rental-offers';
import {
  ApplicationStatus,
  CoverageStatus,
  hasStrictNonDailyOrExtensionOffers,
  hydrateBaselineOffersAndRates,
  isPriceOnRequestProposalData,
  isPricingOnlyCandidate,
  MAX_PROPOSAL_ITEMS,
  MAX_SHORT_LABEL_LENGTH,
  MAX_TEXT_FIELD_LENGTH,
  NormalizedActionableItemSummary,
  ProposalIdempotencyConflictError,
  ProposalVersionConflictError,
  ReconciliationStatus,
  computeCanonicalSha256Digest,
  normalizeAndValidateReconciliationReport,
  normalizeOptionalProposalOriginalOffers,
  normalizeProposalOriginalOffersSnapshot,
  normalizeScopeForComparison,
  planCandidateOperations,
  stripIdsFromNormalizedOffers,
  validateAndNormalizeProposalMotorcyclePricing,
  validateBoundedString,
  validateHttpUrl,
  validateMotorcycleRateTiers,
  validateRequiredUuid,
} from '@/lib/reconciliation-report';
import { TaskSchedulerService } from './task-scheduler';
import { serializeOffersForRpc } from './rental-offers';
import { revalidateTourCaches } from '@/lib/cache/revalidateTours';
import { normalizeTourNameKey, slugifyTourSlug } from '@/lib/tours';
import {
  tourExtrasArraySchema,
  tourPatchSchema,
  tourPricesArraySchema,
  tourSaveSchema,
} from '@/lib/validation/tours';

export { CANONICAL_CONDITION_TYPE_NAMES, ProposalIdempotencyConflictError, ProposalVersionConflictError };

export class GeodataImmutabilityError extends Error {
  constructor(field: string) {
    super(
      `Forbidden geodata mutation: Field '${field}' is strictly immutable to preserve Google Maps sync.`
    );
    this.name = 'GeodataImmutabilityError';
  }
}

export class ProposalItemValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProposalItemValidationError';
  }
}

export class StaleConditionStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StaleConditionStateError';
  }
}

export class StaleCategoryStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StaleCategoryStateError';
  }
}

export class StaleMotorcycleStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StaleMotorcycleStateError';
  }
}

export class CandidateNotFoundError extends Error {
  constructor(candidateId: string) {
    super(`Candidate not found: ${candidateId}`);
    this.name = 'CandidateNotFoundError';
  }
}

export class ProposalNotFoundError extends Error {
  constructor(proposalId: string) {
    super(`Proposal not found: ${proposalId}`);
    this.name = 'ProposalNotFoundError';
  }
}

export class ProposalRejectionConflictError extends Error {
  readonly currentStatus: string;
  readonly currentVersion: number;
  constructor(message: string, currentStatus: string, currentVersion: number) {
    super(message);
    this.name = 'ProposalRejectionConflictError';
    this.currentStatus = currentStatus;
    this.currentVersion = currentVersion;
  }
}

export const PROPOSAL_FILTER_STATUSES = new Set([
  'pending',
  'reviewing',
  'applied',
  'partially_applied',
  'rejected',
  'acknowledged',
  'superseded',
] as const);

export type ProposalFilterStatus =
  typeof PROPOSAL_FILTER_STATUSES extends Set<infer T> ? T : never;

export interface CategoryCatalogEntry {
  id: string;
  name: string;
}

export interface CategoryCatalog {
  byId: Map<string, CategoryCatalogEntry>;
  loadedFromDb: boolean;
}

export interface ExtractedCategoryField {
  provided: boolean;
  rawValue: unknown;
  normalizedId: string | null;
}

const CATEGORIES_PAGE_SIZE = 500;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function hasExplicitCategoryField(rawObj: unknown): boolean {
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) {
    return false;
  }
  const record = rawObj as Record<string, any>;
  const hasCamel =
    Object.prototype.hasOwnProperty.call(record, 'categoryId') &&
    record.categoryId !== undefined;
  const hasSnake =
    Object.prototype.hasOwnProperty.call(record, 'category_id') &&
    record.category_id !== undefined;
  return hasCamel || hasSnake;
}

export function extractAndValidateCategorySyntax(
  rawObj: unknown,
  options: {
    itemLabel: string;
    fieldName?: string;
    required: boolean;
    allowNull: boolean;
  }
): ExtractedCategoryField {
  const fieldName = options.fieldName || 'categoryId';
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) {
    if (options.required) {
      throw new ProposalItemValidationError(
        `Item ${options.itemLabel} (field '${fieldName}'): ${fieldName} is required when adding a motorcycle.`
      );
    }
    return { provided: false, rawValue: undefined, normalizedId: null };
  }

  const record = rawObj as Record<string, any>;
  const hasCamel =
    Object.prototype.hasOwnProperty.call(record, 'categoryId') &&
    record.categoryId !== undefined;
  const hasSnake =
    Object.prototype.hasOwnProperty.call(record, 'category_id') &&
    record.category_id !== undefined;

  if (hasCamel && hasSnake) {
    const camelVal = record.categoryId;
    const snakeVal = record.category_id;
    const bothNull = camelVal === null && snakeVal === null;
    const bothSameString =
      typeof camelVal === 'string' &&
      typeof snakeVal === 'string' &&
      camelVal.trim().toLowerCase() === snakeVal.trim().toLowerCase();
    if (!bothNull && !bothSameString) {
      throw new ProposalItemValidationError(
        `Item ${options.itemLabel} (field '${fieldName}'): conflicting categoryId ('${String(
          camelVal
        )}') and category_id ('${String(snakeVal)}') values.`
      );
    }
  }

  if (!hasCamel && !hasSnake) {
    if (options.required) {
      throw new ProposalItemValidationError(
        `Item ${options.itemLabel} (field '${fieldName}'): ${fieldName} is required when adding a motorcycle.`
      );
    }
    return { provided: false, rawValue: undefined, normalizedId: null };
  }

  const rawValue = hasCamel ? record.categoryId : record.category_id;

  if (rawValue === null) {
    if (options.allowNull) {
      return { provided: true, rawValue: null, normalizedId: null };
    }
    throw new ProposalItemValidationError(
      `Item ${options.itemLabel} (field '${fieldName}'): ${fieldName} cannot be null.`
    );
  }

  if (typeof rawValue !== 'string' || rawValue.trim().length === 0) {
    throw new ProposalItemValidationError(
      `Item ${options.itemLabel} (field '${fieldName}'): ${fieldName} must be a non-empty UUID string.`
    );
  }

  const trimmed = rawValue.trim();
  if (!UUID_REGEX.test(trimmed)) {
    throw new ProposalItemValidationError(
      `Item ${options.itemLabel} (field '${fieldName}'): invalid ${fieldName} '${trimmed}' (malformed UUID).`
    );
  }

  return { provided: true, rawValue: trimmed, normalizedId: trimmed };
}

export function collectRequestedCategoryIds(
  items: ConditionBearingItem[] = []
): string[] {
  const idSet = new Set<string>();
  for (const item of items) {
    if (item?.entity_type && item.entity_type !== 'motorcycle') continue;
    for (const dataObj of [item?.proposed_data, item?.original_data]) {
      if (!dataObj || typeof dataObj !== 'object' || Array.isArray(dataObj)) continue;
      const record = dataObj as Record<string, any>;
      const raw =
        record.categoryId !== undefined ? record.categoryId : record.category_id;
      if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (UUID_REGEX.test(trimmed)) {
          idSet.add(trimmed);
        }
      }
    }
  }
  return Array.from(idSet);
}

async function loadCategoryCatalog(
  supabase: any,
  items: ConditionBearingItem[] = []
): Promise<CategoryCatalog> {
  const byId = new Map<string, CategoryCatalogEntry>();
  const requestedIds = collectRequestedCategoryIds(items);
  if (items.length > 0 && requestedIds.length === 0) {
    return { byId, loadedFromDb: true };
  }

  const consumeCatalogResponse = (res: any): any[] => {
    if (res?.error) {
      throw new Error(`Failed to load categories catalog: ${res.error.message}`);
    }
    const rows = res?.data || [];
    for (const row of rows) {
      if (row?.id && row?.name) {
        const entry = { id: String(row.id), name: String(row.name) };
        byId.set(entry.id.toLowerCase(), entry);
      }
    }
    return rows;
  };

  const table = supabase?.from?.('categories');
  if (table?.select) {
    const initialQuery = table.select('id, name');
    let usedInitialQuery = false;

    if (requestedIds.length > 0 && typeof initialQuery?.in === 'function') {
      for (let i = 0; i < requestedIds.length; i += CATEGORIES_PAGE_SIZE) {
        const chunk = requestedIds.slice(i, i + CATEGORIES_PAGE_SIZE);
        const query = !usedInitialQuery ? initialQuery : table.select('id, name');
        usedInitialQuery = true;
        consumeCatalogResponse(await query.in('id', chunk));
      }
      return { byId, loadedFromDb: true };
    }

    const pageStartQuery = !usedInitialQuery ? initialQuery : table.select('id, name');
    usedInitialQuery = true;

    if (typeof pageStartQuery?.range === 'function') {
      let offset = 0;
      let currentQuery = pageStartQuery;
      while (true) {
        const rows = consumeCatalogResponse(
          await currentQuery.range(offset, offset + CATEGORIES_PAGE_SIZE - 1)
        );
        if (rows.length < CATEGORIES_PAGE_SIZE) {
          break;
        }
        offset += rows.length;
        currentQuery = table.select('id, name');
      }
      return { byId, loadedFromDb: true };
    }

    consumeCatalogResponse(await Promise.resolve(pageStartQuery));
    return { byId, loadedFromDb: true };
  }

  return { byId, loadedFromDb: false };
}

function normalizeCanonicalCategoryObject(
  dataObj: Record<string, any>,
  categoryId: string | null,
  categoryName?: string | null
): Record<string, any> {
  const next = { ...dataObj };
  delete next.category_id;
  next.categoryId = categoryId;
  if (categoryName !== undefined) {
    next.categoryName = categoryName;
  }
  return next;
}

export interface MotorcycleConditionProposalEntry {
  condition_type_id: string;
  name: string;
  notes: string | null;
}

export interface ConditionBearingItem {
  entity_type?: string;
  proposed_data?: unknown;
  original_data?: unknown;
}

const CONDITION_TYPES_PAGE_SIZE = 500;

export function collectRequestedConditionTypeIds(
  items: ConditionBearingItem[] = []
): { requestedIds: string[]; hasNameOnlyEntries: boolean } {
  const idSet = new Set<string>();
  let hasNameOnlyEntries = false;

  for (const item of items) {
    if (item?.entity_type && item.entity_type !== 'motorcycle') continue;
    const proposedConds = (item?.proposed_data as Record<string, any> | null | undefined)?.conditions;
    const originalConds = (item?.original_data as Record<string, any> | null | undefined)?.conditions;
    for (const arr of [proposedConds, originalConds]) {
      if (!Array.isArray(arr)) continue;
      for (const entry of arr) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const explicitId = getExplicitConditionTypeId(entry);
        if (explicitId) {
          idSet.add(explicitId);
        } else if (getExplicitConditionName(entry)) {
          hasNameOnlyEntries = true;
        }
      }
    }
  }

  return {
    requestedIds: Array.from(idSet),
    hasNameOnlyEntries,
  };
}

async function loadConditionTypeCatalog(
  supabase: any,
  items: ConditionBearingItem[] = []
): Promise<ConditionTypeCatalog> {
  const byId = new Map<string, { id: string; name: string }>();
  const byName = new Map<string, { id: string; name: string }>();

  const consumeCatalogResponse = (res: any): any[] => {
    if (res?.error) {
      throw new Error(`Failed to load condition_types catalog: ${res.error.message}`);
    }
    const rows = res?.data || [];
    for (const row of rows) {
      if (row?.id && row?.name) {
        const entry = { id: String(row.id), name: String(row.name) };
        byId.set(entry.id, entry);
        byName.set(entry.name.toLowerCase(), entry);
      }
    }
    return rows;
  };

  const table = supabase?.from?.('condition_types');
  if (table?.select) {
    const { requestedIds, hasNameOnlyEntries } = collectRequestedConditionTypeIds(items);
    if (items.length > 0 && requestedIds.length === 0 && !hasNameOnlyEntries) {
      return { byId, byName, loadedFromDb: true };
    }

    const initialQuery = table.select('id, name');
    let usedInitialQuery = false;

    if (requestedIds.length > 0 && typeof initialQuery?.in === 'function') {
      for (let i = 0; i < requestedIds.length; i += CONDITION_TYPES_PAGE_SIZE) {
        const chunk = requestedIds.slice(i, i + CONDITION_TYPES_PAGE_SIZE);
        const query = !usedInitialQuery ? initialQuery : table.select('id, name');
        usedInitialQuery = true;
        consumeCatalogResponse(await query.in('id', chunk));
      }
      if (!hasNameOnlyEntries) {
        return { byId, byName, loadedFromDb: true };
      }
    }

    const pageStartQuery = !usedInitialQuery ? initialQuery : table.select('id, name');
    usedInitialQuery = true;

    if (typeof pageStartQuery?.range === 'function') {
      let offset = 0;
      let currentQuery = pageStartQuery;
      while (true) {
        const rows = consumeCatalogResponse(
          await currentQuery.range(offset, offset + CONDITION_TYPES_PAGE_SIZE - 1)
        );
        if (rows.length < CONDITION_TYPES_PAGE_SIZE) {
          break;
        }
        offset += rows.length;
        currentQuery = table.select('id, name');
      }
      return { byId, byName, loadedFromDb: true };
    }

    consumeCatalogResponse(await Promise.resolve(pageStartQuery));
    return { byId, byName, loadedFromDb: true };
  }

  for (const [id, name] of Object.entries(CANONICAL_CONDITION_TYPE_NAMES)) {
    const entry = { id, name };
    byId.set(id, entry);
    byName.set(name.toLowerCase(), entry);
  }
  return { byId, byName, loadedFromDb: false };
}

export function normalizeAndValidateMotorcycleConditions(
  rawConditions: any,
  catalog: ConditionTypeCatalog,
  enforceCatalogExistence = true
): MotorcycleConditionProposalEntry[] | undefined {
  if (rawConditions === undefined) {
    return undefined;
  }

  if (!Array.isArray(rawConditions)) {
    throw new ProposalItemValidationError(
      'proposedData.conditions must be an array of { condition_type_id, notes } when provided.'
    );
  }

  const seenTypeIds = new Set<string>();
  return rawConditions.map((rawCond: any, idx: number) => {
    if (!rawCond || typeof rawCond !== 'object' || Array.isArray(rawCond)) {
      throw new ProposalItemValidationError(
        `Motorcycle condition at index ${idx} must be an object with condition_type_id and notes.`
      );
    }

    const explicitId = getExplicitConditionTypeId(rawCond);
    const typeId = enforceCatalogExistence
      ? explicitId
      : resolveConditionTypeIdFromEntry(rawCond, catalog);
    if (!typeId) {
      throw new ProposalItemValidationError(
        `Invalid condition_type_id at index ${idx}: condition_type_id is required.`
      );
    }

    if (enforceCatalogExistence && !catalog.byId.has(typeId)) {
      throw new ProposalItemValidationError(
        `Invalid condition_type_id '${typeId}': not found in condition_types.`
      );
    }

    if (seenTypeIds.has(typeId)) {
      throw new ProposalItemValidationError(
        `Duplicate condition_type_id '${typeId}' in motorcycle conditions.`
      );
    }
    seenTypeIds.add(typeId);

    return {
      condition_type_id: typeId,
      name: catalog.byId.get(typeId)?.name || resolveConditionName(rawCond, catalog),
      notes: resolveConditionNotes(rawCond),
    };
  });
}

function areConditionStatesEqual(
  expectedOriginal: any[],
  liveDbRows: Array<{ condition_type_id: string; notes?: string | null }>,
  catalog?: ConditionTypeCatalog
): boolean {
  const expected = toConditionNotesMap(expectedOriginal, catalog);
  const live = toConditionNotesMap(liveDbRows, catalog);

  if (expected.hasUnresolvedEntry || live.hasUnresolvedEntry) {
    return false;
  }

  if (expected.map.size !== live.map.size) {
    return false;
  }

  for (const [typeId, expectedNotes] of expected.map.entries()) {
    if (!live.map.has(typeId) || live.map.get(typeId) !== expectedNotes) {
      return false;
    }
  }

  return true;
}

const IMMUTABLE_GEODATA_FIELDS = [
  'place_id',
  'provider_name',
  'full_address',
  'latitude',
  'longitude',
  'google_maps_url',
  'city_id',
];

export function validateGeodataImmutability(proposedData: Record<string, any> | null | undefined) {
  if (!proposedData || typeof proposedData !== 'object') return;
  for (const field of IMMUTABLE_GEODATA_FIELDS) {
    if (field in proposedData && proposedData[field] !== undefined) {
      throw new GeodataImmutabilityError(field);
    }
  }
}

function sanitizeOptionalUuid(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return UUID_REGEX.test(trimmed) ? trimmed : null;
}

function validateExpectedVersion(
  raw: unknown,
  options: { required: boolean; label?: string }
): number | undefined {
  const label = options.label || 'expectedVersion';
  if (raw === undefined) {
    if (options.required) {
      throw new ProposalItemValidationError(
        `${label} is required and must be a positive integer (>= 1).`
      );
    }
    return undefined;
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
    throw new ProposalItemValidationError(
      `${label} must be a positive integer (>= 1).`
    );
  }
  return raw;
}

function normalizeRateTiers(rawRates: any[], fallbackCurrency?: string) {
  if (!Array.isArray(rawRates)) return [];
  return rawRates.map((r: any) => {
    const rawMin = r?.minDays ?? r?.min_days;
    const minDays = rawMin !== undefined && rawMin !== null ? Number(rawMin) : 1;
    const rawMax = r?.maxDays !== undefined ? r?.maxDays : r?.max_days;
    const maxDays = rawMax !== undefined && rawMax !== null ? Number(rawMax) : null;
    const rawRate = r?.ratePerDay ?? r?.dailyRate ?? r?.rate_per_day ?? r?.daily_rate;
    const ratePerDay = rawRate !== undefined && rawRate !== null ? Number(rawRate) : 0;

    return {
      minDays: isNaN(minDays) ? 1 : minDays,
      maxDays: maxDays !== null && !isNaN(maxDays) ? maxDays : null,
      ratePerDay: isNaN(ratePerDay) ? 0 : ratePerDay,
      currency: r?.currency || fallbackCurrency,
    };
  });
}

function areRateTierStatesEqual(
  expectedOriginalRates: any[],
  liveTierRows: any[],
  fallbackCurrency?: string
): boolean {
  const sortKey = (a: { minDays: number; maxDays: number | null }, b: { minDays: number; maxDays: number | null }) =>
    a.minDays - b.minDays || (a.maxDays ?? Number.MAX_SAFE_INTEGER) - (b.maxDays ?? Number.MAX_SAFE_INTEGER);
  const expected = normalizeRateTiers(expectedOriginalRates, fallbackCurrency).sort(sortKey);
  const live = normalizeRateTiers(liveTierRows, fallbackCurrency).sort(sortKey);

  if (expected.length !== live.length) {
    return false;
  }

  for (let i = 0; i < expected.length; i++) {
    const exp = expected[i];
    const cur = live[i];
    if (exp.minDays !== cur.minDays || exp.maxDays !== cur.maxDays) {
      return false;
    }
    if (Number(exp.ratePerDay) !== Number(cur.ratePerDay)) {
      return false;
    }
    if (
      exp.currency &&
      String(exp.currency).trim().toUpperCase() !== String(cur.currency ?? '').trim().toUpperCase()
    ) {
      return false;
    }
  }

  return true;
}

function canonicalizeOffersForComparison(
  rawOffers: any[],
  options?: { preHydrated?: boolean }
): any[] | null {
  if (!Array.isArray(rawOffers)) return null;
  if (rawOffers.length === 0) return [];
  let normalized: NormalizedRentalOffer[];
  try {
    if (options?.preHydrated) {
      normalized = rawOffers as NormalizedRentalOffer[];
    } else if (rawOffers[0] && typeof rawOffers[0] === 'object' && 'offer_type' in rawOffers[0]) {
      normalized = hydrateRentalOffersFromRows(rawOffers);
    } else {
      normalized = normalizeProposalOriginalOffersSnapshot(rawOffers);
    }
  } catch {
    return null;
  }

  return normalized
    .map((o) => ({
      offerType: o.offerType,
      amount: Number(o.amount),
      currency: String(o.currency || '').trim().toUpperCase(),
      billingBasis: o.billingBasis,
      durationUnit: o.durationUnit,
      minDuration: Number(o.minDuration),
      maxDuration: o.maxDuration ?? null,
      minCommitment: o.minCommitment
        ? { value: Number(o.minCommitment.value), unit: o.minCommitment.unit }
        : null,
      billingIncrement: o.billingIncrement
        ? { value: Number(o.billingIncrement.value), unit: o.billingIncrement.unit }
        : null,
      supplierLabel: o.supplierLabel ?? null,
      isFrom: Boolean(o.isFrom),
      calendarEligibility: o.calendarEligibility
        ? {
            kind: o.calendarEligibility.kind,
            startDay: o.calendarEligibility.startDay,
            endDay: o.calendarEligibility.endDay,
            startTime: o.calendarEligibility.startTime ?? null,
            endTime: o.calendarEligibility.endTime ?? null,
            timezoneBasis: o.calendarEligibility.timezoneBasis,
          }
        : null,
      overlapPolicy: o.overlapPolicy ?? null,
      extensions: [...(o.extensions || [])]
        .map((ext) => ({
          amount: Number(ext.amount),
          currency: String(ext.currency || '').trim().toUpperCase(),
          billingBasis: ext.billingBasis,
          durationUnit: ext.durationUnit,
          minDuration: Number(ext.minDuration),
          maxDuration: ext.maxDuration ?? null,
          billingIncrement: ext.billingIncrement
            ? { value: Number(ext.billingIncrement.value), unit: ext.billingIncrement.unit }
            : null,
          supplierLabel: ext.supplierLabel ?? null,
          isFrom: Boolean(ext.isFrom),
        }))
        .sort((a, b) =>
          canonicalizeSortKey(a).localeCompare(canonicalizeSortKey(b))
        ),
    }))
    .sort((a, b) => canonicalizeSortKey(a).localeCompare(canonicalizeSortKey(b)));
}

function canonicalizeSortKey(obj: Record<string, any>): string {
  return JSON.stringify([
    obj.offerType ?? 'extension',
    obj.billingBasis,
    obj.durationUnit,
    obj.minDuration,
    obj.maxDuration,
    obj.currency,
    obj.supplierLabel ?? '',
    obj.calendarEligibility
      ? [
          obj.calendarEligibility.kind,
          obj.calendarEligibility.startDay,
          obj.calendarEligibility.endDay,
          obj.calendarEligibility.startTime ?? '',
          obj.calendarEligibility.endTime ?? '',
          obj.calendarEligibility.timezoneBasis,
        ]
      : null,
    obj.overlapPolicy ?? '',
    obj.amount,
  ]);
}

function areOfferStatesEqual(
  expectedOriginalOffers: any[],
  liveOffers: NormalizedRentalOffer[]
): boolean {
  const expectedCanonical = canonicalizeOffersForComparison(expectedOriginalOffers);
  const liveCanonical = canonicalizeOffersForComparison(liveOffers, { preHydrated: true });
  if (!expectedCanonical || !liveCanonical) {
    return false;
  }
  const expectedDigest = computeCanonicalSha256Digest(expectedCanonical);
  const liveDigest = computeCanonicalSha256Digest(liveCanonical);
  return expectedDigest === liveDigest;
}

function assertFreshMotorcycleCategory(
  origBike: Record<string, any>,
  liveBike: Record<string, any>,
  itemLabel: string,
  entityId: string
) {
  const extractedOrigCategory = extractAndValidateCategorySyntax(origBike, {
    itemLabel,
    fieldName: 'originalData.categoryId',
    required: false,
    allowNull: true,
  });
  const liveCategoryId =
    typeof liveBike.category_id === 'string' && liveBike.category_id.trim().length > 0
      ? liveBike.category_id.trim().toLowerCase()
      : null;
  const expectedOrigCategoryId = extractedOrigCategory.normalizedId
    ? extractedOrigCategory.normalizedId.toLowerCase()
    : null;
  if (liveCategoryId !== expectedOrigCategoryId) {
    throw new StaleCategoryStateError(
      `Stale motorcycle category for motorcycle '${entityId}': live database category_id ('${String(
        liveBike.category_id ?? null
      )}') diverged from proposal original_data.categoryId ('${String(
        extractedOrigCategory.normalizedId
      )}').`
    );
  }
}

async function loadFallbackCandidateItemMap(
  supabase: any,
  proposalId: string
): Promise<Map<string, string>> {
  const fallbackItemIdByCandidateId = new Map<string, string>();
  const repTable = supabase.from('reconciliation_reports') as any;
  const repEntriesTable = supabase.from('reconciliation_report_entries') as any;
  const repLinksTable = supabase.from('reconciliation_entry_item_links') as any;
  if (
    typeof repTable?.select !== 'function' ||
    typeof repEntriesTable?.select !== 'function' ||
    typeof repLinksTable?.select !== 'function'
  ) {
    return fallbackItemIdByCandidateId;
  }

  const repRes =
    (await repTable.select('id')?.eq?.('proposal_id', proposalId)?.maybeSingle?.()) || {
      data: null,
      error: null,
    };
  const repId = repRes?.data?.id;
  if (!repId) {
    return fallbackItemIdByCandidateId;
  }

  const entRes =
    (await repEntriesTable
      .select('id, candidate_id, disposition')
      ?.eq?.('report_id', repId)) || { data: [], error: null };
  const readyEntriesWithCand = (entRes?.data || []).filter(
    (e: any) => e.candidate_id && e.disposition === 'ready_change'
  );
  if (readyEntriesWithCand.length === 0) {
    return fallbackItemIdByCandidateId;
  }

  const entryIds = readyEntriesWithCand.map((e: any) => e.id);
  const linksRes =
    (await repLinksTable
      .select('entry_id, proposal_item_id')
      ?.in?.('entry_id', entryIds)) || { data: [], error: null };
  if (linksRes?.error) {
    throw new Error(
      `Failed to load reconciliation entry item links: ${linksRes.error.message}`
    );
  }

  const itemByEntryId = new Map<string, string>();
  for (const lnk of linksRes?.data || []) {
    if (lnk.entry_id && lnk.proposal_item_id) {
      itemByEntryId.set(lnk.entry_id, lnk.proposal_item_id);
    }
  }
  for (const e of readyEntriesWithCand) {
    const mappedItemId = itemByEntryId.get(e.id);
    if (mappedItemId) {
      fallbackItemIdByCandidateId.set(e.candidate_id, mappedItemId);
    }
  }
  return fallbackItemIdByCandidateId;
}

async function revertReadyCandidateOnRejection(params: {
  supabase: any;
  candidate: any;
  proposal: {
    id: string;
    shopId: string;
    agentRunId: string | null;
  };
  actor: {
    type: 'admin' | 'agent';
    id: string | null;
  };
  reason: string | null;
}): Promise<{ reverted: boolean; revertedVersion: number }> {
  const { supabase, candidate, proposal, actor, reason } = params;
  const candTable = supabase.from('unresolved_candidates') as any;
  const candEventsTable = supabase.from('unresolved_candidate_events') as any;
  const currentCandVersion = candidate.version ?? 1;
  const revertedVersion = currentCandVersion + 1;

  let updChain = candTable
    .update({
      state: 'open',
      linked_proposal_item_id: null,
      version: revertedVersion,
    })
    .eq('id', candidate.id);

  if (typeof updChain?.eq === 'function') {
    updChain = updChain.eq('state', 'ready_for_proposal');
    if (candidate.version !== undefined && candidate.version !== null) {
      updChain = updChain.eq('version', currentCandVersion);
    }
  }

  const updCandRes =
    typeof updChain?.select === 'function'
      ? await updChain.select('id')
      : await updChain;
  if (updCandRes?.error) {
    throw new Error(
      `Failed to revert candidate '${candidate.id}': ${updCandRes.error.message}`
    );
  }
  if (Array.isArray(updCandRes?.data) && updCandRes.data.length === 0) {
    return { reverted: false, revertedVersion: currentCandVersion };
  }

  if (typeof candEventsTable?.insert === 'function') {
    const evRes = await candEventsTable.insert({
      candidate_id: candidate.id,
      shop_id: proposal.shopId,
      event_type: 'proposal_rejected',
      actor_type: actor.type,
      actor_id: actor.id,
      agent_run_id: proposal.agentRunId,
      proposal_id: proposal.id,
      previous_state: 'ready_for_proposal',
      new_state: 'open',
      reason: reason ?? 'Linked proposal item was rejected; candidate returned to open backlog',
      issues_snapshot: candidate.current_issues ?? null,
      evidence_snapshot: candidate.latest_evidence ?? null,
    });
    if (evRes?.error) {
      throw new Error(`Failed to record candidate rejection event: ${evRes.error.message}`);
    }
  }

  return { reverted: true, revertedVersion };
}

export async function computeShopProposalReconciliationStatus(
  supabase: any,
  proposal: {
    id: string;
    shop_id: string;
    coverage_status?: string | null;
    created_at?: string | null;
  },
  options: {
    hasRejectedMutableItems?: boolean;
    newlyCreatedBikeIds?: Set<string>;
  } = {}
): Promise<ReconciliationStatus> {
  if (proposal.coverage_status !== 'complete' || options.hasRejectedMutableItems) {
    return 'unresolved';
  }

  const candTable = supabase.from('unresolved_candidates') as any;
  const resolvedBikeIds = new Set<string>(options.newlyCreatedBikeIds || []);
  if (typeof candTable?.select === 'function') {
    const candRes =
      (await candTable.select('id, state, resolved_motorcycle_id')?.eq?.('shop_id', proposal.shop_id)) || {
        data: [],
        error: null,
      };
    if (candRes?.error) {
      throw new Error(`Failed to inspect unresolved candidates: ${candRes.error.message}`);
    }
    const shopCands = candRes?.data || [];
    if (shopCands.some((c: any) => c.state === 'open' || c.state === 'ready_for_proposal')) {
      return 'unresolved';
    }
    for (const c of shopCands) {
      if (c.resolved_motorcycle_id) {
        resolvedBikeIds.add(c.resolved_motorcycle_id);
      }
    }
  }

  const reportTable = supabase.from('reconciliation_reports') as any;
  if (typeof reportTable?.select === 'function') {
    const reportRes =
      (await reportTable
        .select('id, coverage')
        ?.eq?.('proposal_id', proposal.id)
        ?.maybeSingle?.()) || { data: null, error: null };
    if (reportRes?.error) {
      throw new Error(`Failed to inspect reconciliation report: ${reportRes.error.message}`);
    }
    const report = reportRes?.data;
    if (!report || report.coverage?.discoveryComplete !== true) {
      return 'unresolved';
    }

    const entriesTable = supabase.from('reconciliation_report_entries') as any;
    const mrTable = supabase.from('motorcycle_rentals') as any;
    if (typeof entriesTable?.select === 'function' && typeof mrTable?.select === 'function') {
      const entriesRes =
        (await entriesTable
          .select('existing_motorcycle_id, disposition, candidate_id')
          ?.eq?.('report_id', report.id)) || {
          data: [],
          error: null,
        };
      if (entriesRes?.error) {
        throw new Error(
          `Failed to inspect reconciliation report entries: ${entriesRes.error.message}`
        );
      }
      const reportEntries = entriesRes?.data || [];
      if (reportEntries.some((e: any) => e.disposition === 'unresolved')) {
        return 'unresolved';
      }

      const cpiTable = supabase.from('change_proposal_items') as any;
      if (typeof cpiTable?.select === 'function') {
        const cpiRes =
          (await cpiTable
            .select('entity_id, action, status')
            ?.eq?.('proposal_id', proposal.id)) || { data: [], error: null };
        for (const it of cpiRes?.data || []) {
          if (it.action === 'add' && it.status === 'applied' && it.entity_id) {
            resolvedBikeIds.add(it.entity_id);
          }
        }
      }

      const mrChain = mrTable
        .select('id, availability_status, created_at')
        ?.eq?.('shop_id', proposal.shop_id);
      if (mrChain && typeof mrChain.then === 'function') {
        const mrRes = await mrChain;
        if (mrRes?.error) {
          throw new Error(
            `Failed to inspect shop motorcycles for reconciliation status: ${mrRes.error.message}`
          );
        }
        if (Array.isArray(mrRes?.data)) {
          const accountedIds = new Set<string>();
          for (const e of reportEntries) {
            if (!e.existing_motorcycle_id) continue;
            if (e.disposition === 'unchanged' || e.disposition === 'ready_change') {
              accountedIds.add(e.existing_motorcycle_id);
            }
          }
          for (const id of resolvedBikeIds) {
            accountedIds.add(id);
          }
          for (const bike of mrRes.data) {
            if (bike.availability_status === 'unavailable') continue;
            if (!accountedIds.has(bike.id)) {
              return 'unresolved';
            }
          }
        }
      }
    }
  }

  return 'complete';
}

/**
 * Normalizes a proposed motorcycle payload from agent/crawler/MCP aliases into canonical fields.
 */
function normalizeProposedMotorcycle(rawBike: Record<string, any>) {
  const brand = String(rawBike.brand || rawBike.brandName || rawBike.brand_name || '').trim();
  const modelName = String(rawBike.modelName || rawBike.model_name || rawBike.model || '').trim();

  const rawCategoryId =
    rawBike.categoryId !== undefined ? rawBike.categoryId : rawBike.category_id;
  const categoryId =
    typeof rawCategoryId === 'string' && rawCategoryId.trim().length > 0
      ? rawCategoryId.trim()
      : null;

  const rawCc = rawBike.engineCapacityCc ?? rawBike.engineCapacity ?? rawBike.engine_capacity_cc;
  const parsedCc = rawCc !== undefined && rawCc !== null ? Number(rawCc) : null;
  const engineCapacityCc = parsedCc !== null && !isNaN(parsedCc) ? parsedCc : null;

  const { year, year_to } = normalizeMotorcycleYearRange(rawBike);

  const rawSourceUrl = rawBike.sourceUrl ?? rawBike.source_url;
  const sourceUrl =
    typeof rawSourceUrl === 'string' && rawSourceUrl.trim().length > 0
      ? rawSourceUrl.trim()
      : null;

  const rates = normalizeRateTiers(
    Array.isArray(rawBike.rates) ? rawBike.rates : [],
    rawBike.currency
  );

  return {
    brand,
    modelName,
    categoryId,
    year,
    year_to,
    engineCapacityCc,
    sourceUrl,
    rates,
    currency: rawBike.currency,
  };
}

/**
 * Normalizes proposed shop profile updates (including camelCase businessDescription).
 */
function normalizeProposedShopProfile(rawShop?: Record<string, any> | null) {
  if (!rawShop || typeof rawShop !== 'object') return null;

  const businessDesc =
    rawShop.business_description !== undefined
      ? rawShop.business_description
      : rawShop.businessDescription;

  return {
    business_description: businessDesc,
    phone: rawShop.phone,
    website: rawShop.website,
    inclusions: Array.isArray(rawShop.inclusions) ? rawShop.inclusions : undefined,
    conditions: Array.isArray(rawShop.conditions) ? rawShop.conditions : undefined,
  };
}

/**
 * Normalizes one proposed rental_shop condition entry into its stored
 * condition_value text plus an optional explicit condition_type_id.
 * Accepts legacy plain strings and structured entries
 * ({ condition_type_id, name, notes } / { condition_value, ... }).
 */
export function normalizeShopConditionEntry(
  entry: unknown
): { value: string; conditionTypeId: string | null } | null {
  if (typeof entry === 'string') {
    const value = entry.trim();
    return value ? { value, conditionTypeId: null } : null;
  }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return null;
  }
  const record = entry as Record<string, any>;
  const candidates = [
    record.condition_value,
    record.conditionValue,
    record.notes,
    record.value,
    record.text,
    record.name,
  ];
  let value = '';
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      value = candidate.trim();
      break;
    }
  }
  if (!value) return null;
  const explicitTypeId = getExplicitConditionTypeId(record);
  return { value, conditionTypeId: explicitTypeId || null };
}

/**
 * Inserts rental rate tiers for a motorcycle, using provided fallback currency.
 * Defensively supports crawler and MCP aliases:
 * ratePerDay / dailyRate / rate_per_day, minDays / min_days, maxDays / max_days
 */
export async function insertRateTiers(
  supabase: any,
  motorcycleId: string,
  rates: any[],
  defaultCurrency?: string
) {
  const currency = defaultCurrency || rates[0]?.currency || 'THB';
  const normalized = normalizeRateTiers(rates, currency);
  const rateTiers = normalized.map((r) => ({
    motorcycle_id: motorcycleId,
    min_days: r.minDays,
    max_days: r.maxDays,
    rate_per_day: r.ratePerDay,
    currency: r.currency || currency,
  }));
  return (supabase.from('rental_rate_tiers') as any).insert(rateTiers);
}

/**
 * Determines whether a Change Proposal action is an actionable mutation
 * requiring review (add, update, delist) rather than an unchanged informational record.
 */
export function isActionableProposalAction(
  action: 'add' | 'update' | 'delist' | 'unchanged' | string
): boolean {
  return action !== 'unchanged';
}

export async function resolveConditionTypeId(
  supabase: any,
  shopId: string,
  conditionText: string,
  assignedTypeIds: Set<string>
): Promise<string | null> {
  const lower = conditionText.toLowerCase();

  // 1. Fetch condition types from database (read-only per ADR 0011)
  const { data: allTypes } = await (supabase.from('condition_types') as any)
    .select('id, name')
    .limit(100);

  if (!allTypes || allTypes.length === 0) {
    return null;
  }

  // 2. Exclude types already assigned in this batch
  const availableTypes = allTypes.filter((t: any) => !assignedTypeIds.has(t.id));
  if (availableTypes.length === 0) {
    return null;
  }

  // 3. Exclude types already in DB for this shop to preserve unique(shop_id, condition_type_id)
  const { data: existingShopConditions } = await (supabase.from('rental_shop_conditions') as any)
    .select('condition_type_id')
    .eq('shop_id', shopId);

  const existingShopTypeIds = new Set(
    (existingShopConditions || []).map((c: any) => c.condition_type_id)
  );

  const usableTypes = availableTypes.filter((t: any) => !existingShopTypeIds.has(t.id));
  if (usableTypes.length === 0) {
    return null;
  }

  // 4. Try semantic match against available usable types
  const matched = usableTypes.find((t: any) => {
    const typeName = t.name.toLowerCase();
    return lower.includes(typeName) || typeName.includes(lower.slice(0, 20));
  });

  const selected = matched || usableTypes[0];
  if (selected) {
    assignedTypeIds.add(selected.id);
    return selected.id;
  }

  return null;
}

export type ProposalEntityType = 'motorcycle' | 'rental_shop' | 'tour';
export type ProposalAction = 'add' | 'update' | 'delist' | 'unchanged';

export interface SubmittedProposalItem {
  clientItemId?: string | null;
  client_item_id?: string | null;
  entityType?: ProposalEntityType;
  entity_type?: ProposalEntityType;
  action: ProposalAction;
  entityId?: string | null;
  entity_id?: string | null;
  brandName?: string | null;
  brand_name?: string | null;
  modelName?: string | null;
  model_name?: string | null;
  originalData?: Record<string, any> | null;
  original_data?: Record<string, any> | null;
  proposedData?: Record<string, any> | null;
  proposed_data?: Record<string, any> | null;
  diffSummary?: Record<string, any> | null;
  diff_summary?: Record<string, any> | null;
}

export interface CreateProposalFromItemsInput {
  shopId: string;
  sourceUrl: string;
  agentRunId?: string | null;
  items: SubmittedProposalItem[];
}

export interface StageProposalWithReconciliationReportInput {
  shopId: string;
  sourceUrl: string;
  agentRunId: string;
  items: SubmittedProposalItem[];
  reconciliationReport: unknown;
  learnedConfig?: {
    extractionHints?: string | null;
    discoveredSourceUrl?: string | null;
  } | null;
}

const VALID_ENTITY_TYPES = new Set<string>(['motorcycle', 'rental_shop', 'tour']);
const VALID_ACTIONS = new Set<string>(['add', 'update', 'delist', 'unchanged']);

function normalizeTourProposalPayload(
  rawData: Record<string, any>,
  action: ProposalAction,
  itemLabel: string,
  shopId: string
): Record<string, any> {
  if (action === 'delist' || action === 'unchanged') {
    return { ...rawData };
  }

  const rawShopId = rawData.shop_id ?? rawData.shopId;
  if (rawShopId !== undefined && rawShopId !== null && String(rawShopId).trim() !== shopId) {
    throw new ProposalItemValidationError(
      `Tour item ${itemLabel}: proposed shop_id '${String(rawShopId)}' does not match proposal shop '${shopId}'.`
    );
  }

  const normalizedInput: Record<string, any> = {
    ...rawData,
    shop_id: shopId,
    ...(rawData.sourceUrl !== undefined && rawData.source_url === undefined
      ? { source_url: rawData.sourceUrl }
      : {}),
    ...(rawData.sourceName !== undefined && rawData.source_name === undefined
      ? { source_name: rawData.sourceName }
      : {}),
    ...(rawData.bikeIncluded !== undefined && rawData.bike_included === undefined
      ? { bike_included: rawData.bikeIncluded }
      : {}),
    ...(rawData.tourType !== undefined && rawData.tour_type === undefined
      ? { tour_type: rawData.tourType }
      : {}),
    ...(rawData.durationDays !== undefined && rawData.duration_days === undefined
      ? { duration_days: rawData.durationDays }
      : {}),
    ...(rawData.durationNights !== undefined && rawData.duration_nights === undefined
      ? { duration_nights: rawData.durationNights }
      : {}),
    ...(rawData.durationHours !== undefined && rawData.duration_hours === undefined
      ? { duration_hours: rawData.durationHours }
      : {}),
    ...(rawData.durationText !== undefined && rawData.duration_text === undefined
      ? { duration_text: rawData.durationText }
      : {}),
    ...(rawData.distanceKm !== undefined && rawData.distance_km === undefined
      ? { distance_km: rawData.distanceKm }
      : {}),
    ...(rawData.groupMin !== undefined && rawData.group_min === undefined
      ? { group_min: rawData.groupMin }
      : {}),
    ...(rawData.groupMax !== undefined && rawData.group_max === undefined
      ? { group_max: rawData.groupMax }
      : {}),
    ...(rawData.bookingUrl !== undefined && rawData.booking_url === undefined
      ? { booking_url: rawData.bookingUrl }
      : {}),
    ...(rawData.bookingMode !== undefined && rawData.booking_mode === undefined
      ? { booking_mode: rawData.bookingMode }
      : {}),
    ...(rawData.priceNote !== undefined && rawData.price_note === undefined
      ? { price_note: rawData.priceNote }
      : {}),
    ...(rawData.tour_prices !== undefined && rawData.prices === undefined
      ? { prices: rawData.tour_prices }
      : {}),
    ...(rawData.tour_extras !== undefined && rawData.extras === undefined
      ? { extras: rawData.tour_extras }
      : {}),
  };

  if (action === 'add') {
    const parsed = tourSaveSchema.safeParse(normalizedInput);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      throw new ProposalItemValidationError(
        `Tour item ${itemLabel}: ${firstIssue?.message || 'invalid tour payload'}`
      );
    }
    return parsed.data;
  }

  // update
  const parsed = tourPatchSchema.safeParse(normalizedInput);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    throw new ProposalItemValidationError(
      `Tour item ${itemLabel}: ${firstIssue?.message || 'invalid tour update payload'}`
    );
  }
  if (
    parsed.data.status === 'active' &&
    parsed.data.duration_days === null &&
    parsed.data.duration_hours === null
  ) {
    throw new ProposalItemValidationError(
      `Tour item ${itemLabel}: active tours must specify duration_days or duration_hours.`
    );
  }
  return parsed.data;
}

async function validateTourItemsForShop(
  supabase: any,
  shopId: string,
  tourItems: Array<{
    action: ProposalAction;
    entity_id: string | null;
    proposed_data: Record<string, any>;
  }>
): Promise<void> {
  if (tourItems.length === 0) return;

  // Verify shop exists (treat lookup errors as failures)
  const shopTable = supabase.from?.('rental_shops');
  if (shopTable && typeof shopTable.select === 'function') {
    const shopQuery = shopTable.select('id, slug').eq('id', shopId);
    const shopRes =
      typeof shopQuery?.maybeSingle === 'function'
        ? await shopQuery.maybeSingle()
        : typeof shopQuery?.single === 'function'
          ? await shopQuery.single()
          : null;
    if (shopRes?.error) {
      throw new Error(
        `Failed to verify shop '${shopId}' for tour proposal: ${shopRes.error.message || 'lookup error'}`
      );
    }
    if (shopRes && !shopRes.data) {
      throw new ProposalItemValidationError(`Unknown shop_id '${shopId}' for tour proposal.`);
    }
  }

  // Load existing tours for this shop to check normalized name collisions and ownership.
  // Treat any lookup error as a failure rather than proceeding with an empty list.
  const toursTable = supabase.from?.('tours');
  if (!toursTable || typeof toursTable.select !== 'function') {
    throw new Error(`Failed to verify existing tours for shop '${shopId}': tours table unavailable.`);
  }
  const q = toursTable
    .select('id, shop_id, slug, name, status, duration_days, duration_hours, booking_mode, booking_url')
    .eq('shop_id', shopId);
  const res = q && typeof q.then === 'function' ? await q : null;
  if (!res || res.error) {
    throw new Error(
      `Failed to verify tour ownership for shop '${shopId}': ${res?.error?.message || 'lookup error'}`
    );
  }
  const existingTours: any[] = Array.isArray(res.data) ? res.data : [];

  const existingById = new Map<string, any>(existingTours.map((t) => [t.id, t]));
  const seenNormalizedNames = new Set<string>();

  for (let idx = 0; idx < tourItems.length; idx++) {
    const item = tourItems[idx];
    const proposed = item.proposed_data || {};

    if (item.action === 'update' || item.action === 'delist') {
      if (!item.entity_id) {
        throw new ProposalItemValidationError(
          `Tour item at index ${idx}: action '${item.action}' requires a target tour entity_id.`
        );
      }
      const liveTour = existingById.get(item.entity_id);
      if (!liveTour || liveTour.shop_id !== shopId) {
        throw new ProposalItemValidationError(
          `Tour entityId '${item.entity_id}' was not found for shop '${shopId}' (missing target or belongs to another shop).`
        );
      }
      if (item.action === 'update') {
        const effectiveStatus = proposed.status ?? liveTour.status;
        const effectiveDays =
          proposed.duration_days !== undefined ? proposed.duration_days : liveTour.duration_days;
        const effectiveHours =
          proposed.duration_hours !== undefined ? proposed.duration_hours : liveTour.duration_hours;
        if (effectiveStatus === 'active' && effectiveDays == null && effectiveHours == null) {
          throw new ProposalItemValidationError(
            `Tour item (${item.entity_id}): active tours must specify duration_days or duration_hours.`
          );
        }
        const effectiveMode = proposed.booking_mode ?? liveTour.booking_mode;
        const effectiveUrl =
          proposed.booking_url !== undefined ? proposed.booking_url : liveTour.booking_url;
        if (effectiveMode === 'outbound_link' && (!effectiveUrl || !/^https?:\/\//i.test(effectiveUrl))) {
          throw new ProposalItemValidationError(
            `Tour item (${item.entity_id}): booking_url with http(s):// is required when booking_mode is "outbound_link".`
          );
        }
      }
    }

    if ((item.action === 'add' || item.action === 'update') && typeof proposed.name === 'string') {
      const normName = normalizeTourNameKey(proposed.name);
      if (!normName) {
        throw new ProposalItemValidationError(`Tour item at index ${idx}: tour name cannot be blank.`);
      }
      if (seenNormalizedNames.has(normName)) {
        throw new ProposalItemValidationError(
          `Duplicate tour name '${proposed.name}' within proposal for shop '${shopId}'.`
        );
      }
      seenNormalizedNames.add(normName);

      const dbCollision = existingTours.find(
        (t) => t.id !== item.entity_id && normalizeTourNameKey(String(t.name || '')) === normName
      );
      if (dbCollision) {
        throw new ProposalItemValidationError(
          `Duplicate tour name '${proposed.name}' already exists for shop '${shopId}'.`
        );
      }
    }
  }
}

const SHOP_WITH_LOCATION_SELECT = `
  rental_shops!inner (
    id,
    provider_name,
    slug,
    cities (
      name,
      provinces (
        countries (
          name
        )
      )
    )
  )
`;

function resolveProposalShopUrl(shop: any): string | undefined {
  return shop?.slug ? getShopUrl(shop) : undefined;
}

async function resolveOrCreateBrandId(
  supabase: any,
  brandName?: string | null,
  brandCache?: Map<string, Promise<string | null>>
): Promise<string | null> {
  const normalizedName = (brandName || '').trim();
  if (!normalizedName) return null;

  const cacheKey = normalizedName.toLowerCase();
  if (brandCache?.has(cacheKey)) {
    return brandCache.get(cacheKey)!;
  }

  const lookupPromise = (async () => {
    const brandsTable = supabase.from?.('brands');
    if (!brandsTable?.select) return null;

    const { data: existingBrand } =
      (await brandsTable
        .select('id')
        ?.ilike?.('name', normalizedName)
        ?.maybeSingle?.()) || { data: null };

    if (existingBrand?.id) {
      return existingBrand.id;
    }

    const { data: newBrand } =
      (await brandsTable
        .insert?.({ name: normalizedName })
        ?.select?.('id')
        ?.single?.()) || { data: null };

    return newBrand?.id || null;
  })();

  brandCache?.set(cacheKey, lookupPromise);
  return lookupPromise;
}

async function insertMotorcycleConditions(
  mcTable: any,
  motorcycleId: string,
  conditions: MotorcycleConditionProposalEntry[]
): Promise<any | null> {
  const rowsToInsert = conditions.map((c) => ({
    motorcycle_id: motorcycleId,
    condition_type_id: c.condition_type_id,
    notes: c.notes,
  }));
  try {
    const res = await mcTable.insert(rowsToInsert);
    return res?.error || null;
  } catch (err) {
    return err;
  }
}

export function normalizeProposalStatusDimensions(prop: any): {
  coverageStatus: CoverageStatus;
  reconciliationStatus: ReconciliationStatus;
  applicationStatus: ApplicationStatus;
  version: number;
} {
  const coverageStatus: CoverageStatus = prop?.coverage_status ?? 'unknown';
  const reconciliationStatus: ReconciliationStatus = prop?.reconciliation_status ?? 'unknown';
  const applicationStatus: ApplicationStatus =
    prop?.application_status ??
    (prop?.status === 'applied'
      ? 'applied'
      : prop?.status === 'partially_applied'
      ? 'partially_applied'
      : prop?.status === 'rejected'
      ? 'rejected'
      : prop?.status === 'acknowledged'
      ? 'not_applicable'
      : 'pending');
  const version: number = prop?.version ?? 1;
  return { coverageStatus, reconciliationStatus, applicationStatus, version };
}

function hasAnyLiveMotorcyclePricing(liveRow: any, liveOffers: NormalizedRentalOffer[]): boolean {
  if (liveOffers.length > 0) return true;
  if (Array.isArray(liveRow?.rental_rate_tiers) && liveRow.rental_rate_tiers.length > 0) {
    return true;
  }
  return (
    liveRow?.rental_rate_per_day !== null &&
    liveRow?.rental_rate_per_day !== undefined &&
    Number.isFinite(Number(liveRow.rental_rate_per_day)) &&
    Number(liveRow.rental_rate_per_day) > 0
  );
}

function enforceAndCaptureProposalItemOfferBaseline(item: any, liveRow: any): void {
  if (!liveRow || item.entity_type !== 'motorcycle' || !item.entity_id) return;

  const { offers: liveOffers, rates: liveProjectedRates } = hydrateBaselineOffersAndRates(liveRow);
  const isPorUpdate =
    item.action === 'update' && isPriceOnRequestProposalData(item.proposed_data);
  const hasOffersUpdate = item.proposed_data?.offers !== undefined;
  const hasRatesUpdate = Array.isArray(item.proposed_data?.rates);
  const hasLivePricing = hasAnyLiveMotorcyclePricing(liveRow, liveOffers);

  if (isPorUpdate) {
    if (!hasLivePricing) {
      throw new ProposalItemValidationError(
        `Motorcycle '${item.entity_id}' is already Price on request (no published offers, legacy tiers, or daily rate to remove); record it as 'unchanged' in reconciliationReport.entries instead.`
      );
    }

    const nextOrig = item.original_data ? { ...item.original_data } : {};
    if (nextOrig.offers === undefined || nextOrig.offers === null) {
      if (liveOffers.length > 0) {
        nextOrig.offers = stripIdsFromNormalizedOffers(liveOffers);
      } else {
        delete nextOrig.offers;
      }
    }
    if (nextOrig.rates === undefined && liveProjectedRates.length > 0) {
      nextOrig.rates = liveProjectedRates;
    }
    if (nextOrig.rental_rate_per_day === undefined) {
      nextOrig.rental_rate_per_day = liveRow.rental_rate_per_day ?? null;
    }
    if (nextOrig.rental_rate_currency === undefined) {
      nextOrig.rental_rate_currency = liveRow.rental_rate_currency ?? null;
    }
    if (nextOrig.model === undefined && liveRow.model) {
      nextOrig.model = liveRow.model;
    }
    if (nextOrig.brand === undefined && liveRow.brands?.name) {
      nextOrig.brand = liveRow.brands.name;
    }
    item.original_data = nextOrig;
    return;
  }

  if (
    item.action === 'update' &&
    !hasOffersUpdate &&
    hasRatesUpdate &&
    hasStrictNonDailyOrExtensionOffers(liveOffers)
  ) {
    throw new RentalOfferConflictError(
      `Cannot stage legacy rates-only update for motorcycle '${item.entity_id}' because it currently holds non-daily, calendar-restricted, or extension rental offers; submit proposedData.offers instead.`
    );
  }

  if (item.action === 'delist' || (item.action === 'update' && (hasOffersUpdate || hasRatesUpdate))) {
    const nextOrig = item.original_data ? { ...item.original_data } : {};
    let mutatedOrig = false;
    if (nextOrig.offers === undefined || nextOrig.offers === null) {
      if (liveOffers.length === 0 && hasLivePricing) {
        if (item.action === 'update' && hasOffersUpdate) {
          throw new ProposalItemValidationError(
            `Cannot capture originalData.offers snapshot for motorcycle '${item.entity_id}': live pricing exists in the database but could not be normalized into rental offers.`
          );
        }
        if (nextOrig.offers === null) {
          delete nextOrig.offers;
          mutatedOrig = true;
        }
        if (
          nextOrig.rental_rate_per_day === undefined &&
          liveRow.rental_rate_per_day !== undefined
        ) {
          nextOrig.rental_rate_per_day = liveRow.rental_rate_per_day ?? null;
          mutatedOrig = true;
        }
      } else {
        nextOrig.offers = stripIdsFromNormalizedOffers(liveOffers);
        mutatedOrig = true;
      }
    }
    if (
      nextOrig.rates === undefined &&
      (item.action === 'delist' || hasOffersUpdate) &&
      liveProjectedRates.length > 0
    ) {
      nextOrig.rates = liveProjectedRates;
      mutatedOrig = true;
    }
    if (item.action === 'update' && !hasLivePricing) {
      if (nextOrig.pricingMode === undefined) {
        nextOrig.pricingMode = 'price_on_request';
        mutatedOrig = true;
      }
      if (nextOrig.rental_rate_per_day === undefined) {
        nextOrig.rental_rate_per_day = null;
        mutatedOrig = true;
      }
    }
    if (mutatedOrig) {
      item.original_data = nextOrig;
    }
  }
}

async function persistMotorcyclePricingOnApply(params: {
  supabase: any;
  motorcycleId: string;
  validatedOffers: NormalizedRentalOffer[] | undefined;
  legacyRates: Array<{ minDays: number; maxDays: number | null; ratePerDay: number; currency?: string }>;
  fallbackCurrency?: string | null;
  hasOffersRpc: boolean;
  clearExistingLegacyTiers?: boolean;
  onFailureRollback: () => Promise<void>;
}): Promise<{ replacedOffersViaRpc: boolean }> {
  const {
    supabase,
    motorcycleId,
    validatedOffers,
    legacyRates,
    fallbackCurrency,
    hasOffersRpc,
    clearExistingLegacyTiers = false,
    onFailureRollback,
  } = params;

  if (validatedOffers) {
    if (!hasOffersRpc) {
      await onFailureRollback();
      throw new Error('replace_motorcycle_rental_offers RPC is required to persist rental offers');
    }
    const rpcRes = await supabase.rpc('replace_motorcycle_rental_offers', {
      p_motorcycle_id: motorcycleId,
      p_payload: serializeOffersForRpc(validatedOffers),
    });
    if (rpcRes?.error) {
      await onFailureRollback();
      throw new Error(`Failed to persist motorcycle rental offers: ${rpcRes.error.message}`);
    }
    return { replacedOffersViaRpc: true };
  }

  if (legacyRates.length > 0) {
    if (hasOffersRpc) {
      const resolvedFallbackCurr = fallbackCurrency || 'THB';
      const convertedOffers = convertLegacyRateTiersToOffers(
        legacyRates.map((r) => ({
          ...r,
          currency: r.currency || resolvedFallbackCurr,
        }))
      );
      const rpcRes = await supabase.rpc('replace_motorcycle_rental_offers', {
        p_motorcycle_id: motorcycleId,
        p_payload: serializeOffersForRpc(convertedOffers),
      });
      if (rpcRes?.error) {
        await onFailureRollback();
        throw new Error(`Failed to persist motorcycle rate tiers: ${rpcRes.error.message}`);
      }
      return { replacedOffersViaRpc: true };
    }

    if (clearExistingLegacyTiers) {
      await supabase.from('rental_rate_tiers').delete().eq('motorcycle_id', motorcycleId);
    }
    await insertRateTiers(supabase, motorcycleId, legacyRates, fallbackCurrency || undefined);
  }

  return { replacedOffersViaRpc: false };
}

function mapLiveMotorcycleToBaselineData(
  liveBike: any,
  fallbackBrand: string | null = null,
  fallbackModel: string | null = null
) {
  const rawCategoryId = liveBike.category_id ?? liveBike.categories?.id ?? null;
  const categoryId =
    typeof rawCategoryId === 'string' && rawCategoryId.trim().length > 0
      ? rawCategoryId.trim()
      : null;
  const rawCategoryName = liveBike.categories?.name ?? null;
  const categoryName =
    categoryId && typeof rawCategoryName === 'string' && rawCategoryName.trim().length > 0
      ? rawCategoryName.trim()
      : null;
  const { offers, rates: projectedRates } = hydrateBaselineOffersAndRates(liveBike, {
    fallbackLegacyCurrency: 'THB',
  });
  return {
    brand: liveBike.brands?.name ?? fallbackBrand,
    model: liveBike.model ?? fallbackModel,
    categoryId,
    categoryName,
    year: liveBike.year ?? null,
    year_to: liveBike.year_to ?? null,
    engineCapacityCc: liveBike.engine_capacity_cc ?? null,
    sourceUrl: liveBike.source_url ?? null,
    rates: projectedRates,
    offers,
    conditions: (liveBike.motorcycle_conditions || []).map((mc: any) => ({
      condition_type_id: mc.condition_type_id,
      name: resolveConditionName(mc),
      notes: resolveConditionNotes(mc),
    })),
  };
}

const APPLY_CONCURRENCY = 10;

export class ChangeProposalService {
  /**
   * Validates and stages an explicit 1-to-1 array of agent-computed Change Proposal Items (ADR 0016).
   */
  static async createProposalFromItems(input: CreateProposalFromItemsInput) {
    if (!Array.isArray(input.items)) {
      throw new ProposalItemValidationError('items must be an array of Change Proposal Items.');
    }
    if (input.items.length === 0) {
      throw new ProposalItemValidationError(
        'items must not be empty when reconciliationReport is not supplied.'
      );
    }
    if (input.items.length > MAX_PROPOSAL_ITEMS) {
      throw new ProposalItemValidationError(
        `items exceeds maximum of ${MAX_PROPOSAL_ITEMS} items.`
      );
    }

    const seenEntityKeys = new Set<string>();

    const normalizedItems = input.items.map((raw, index) => {
      if (!raw || typeof raw !== 'object') {
        throw new ProposalItemValidationError(`Item at index ${index} must be an object.`);
      }

      const entityType = (raw.entityType ?? raw.entity_type ?? 'motorcycle') as ProposalEntityType;
      if (!VALID_ENTITY_TYPES.has(entityType)) {
        throw new ProposalItemValidationError(
          `Item at index ${index} has invalid entityType '${String(entityType)}'. Expected 'motorcycle', 'rental_shop', or 'tour'.`
        );
      }

      const action = raw.action as ProposalAction;
      if (!VALID_ACTIONS.has(action)) {
        throw new ProposalItemValidationError(
          `Item at index ${index} has invalid action '${String(action)}'. Expected 'add', 'update', 'delist', or 'unchanged'.`
        );
      }

      const rawEntityId = raw.entityId ?? raw.entity_id ?? (entityType === 'rental_shop' ? input.shopId : null);
      const entityId =
        typeof rawEntityId === 'string' && rawEntityId.trim().length > 0
          ? rawEntityId.trim()
          : null;

      if (action !== 'add' && !entityId) {
        throw new ProposalItemValidationError(
          `Item at index ${index} with action '${action}' requires a non-empty entityId.`
        );
      }

      if (entityId) {
        const entityKey = `${entityType}:${entityId}`;
        if (seenEntityKeys.has(entityKey)) {
          throw new ProposalItemValidationError(
            `Duplicate entityId '${entityId}' for entityType '${entityType}' at index ${index}.`
          );
        }
        seenEntityKeys.add(entityKey);
      }

      const proposedData = (raw.proposedData ?? raw.proposed_data ?? {}) as Record<string, any>;
      validateGeodataImmutability(proposedData);

      const originalData = (raw.originalData ?? raw.original_data ?? null) as Record<string, any> | null;
      const diffSummary = (raw.diffSummary ?? raw.diff_summary ?? null) as Record<string, any> | null;

      const rawBrand =
        raw.brandName ??
        raw.brand_name ??
        proposedData.brand ??
        proposedData.brandName ??
        (entityType === 'rental_shop'
          ? 'Shop Profile'
          : entityType === 'tour'
            ? 'Tour'
            : null);
      const brandName = typeof rawBrand === 'string' && rawBrand.trim().length > 0 ? rawBrand.trim() : null;

      const rawModel =
        raw.modelName ??
        raw.model_name ??
        proposedData.modelName ??
        proposedData.model ??
        (entityType === 'rental_shop'
          ? 'General Information & Policies'
          : entityType === 'tour'
            ? proposedData.name ?? null
            : null);
      const modelName = typeof rawModel === 'string' && rawModel.trim().length > 0 ? rawModel.trim() : null;

      if (entityType === 'motorcycle' && action === 'add' && (!brandName || !modelName)) {
        throw new ProposalItemValidationError(
          `Item at index ${index} with action 'add' requires non-empty brandName and modelName.`
        );
      }

      const itemLabel = entityId ? `at index ${index} (${entityId})` : `at index ${index}`;
      let normalizedProposedData: Record<string, any> = { ...proposedData };
      let normalizedOriginalData: Record<string, any> | null = originalData
        ? { ...originalData }
        : null;

      if (entityType === 'motorcycle') {
        if (action === 'add' || action === 'update') {
          const extractedProposedCat = extractAndValidateCategorySyntax(proposedData, {
            itemLabel,
            fieldName: 'categoryId',
            required: action === 'add',
            allowNull: false,
          });
          if (extractedProposedCat.provided && extractedProposedCat.normalizedId) {
            normalizedProposedData = normalizeCanonicalCategoryObject(
              normalizedProposedData,
              extractedProposedCat.normalizedId
            );
          }
          if (
            normalizedProposedData.offers !== undefined ||
            normalizedProposedData.pricingMode !== undefined ||
            normalizedProposedData.pricing_mode !== undefined ||
            normalizedProposedData.priceOnRequest !== undefined ||
            normalizedProposedData.price_on_request !== undefined
          ) {
            normalizedProposedData = validateAndNormalizeProposalMotorcyclePricing(
              normalizedProposedData,
              {
                itemLabel,
                required: action === 'add',
                allowPriceOnRequest: false,
                action,
                validationErrorCtor: ProposalItemValidationError,
              }
            );
          }
        } else if (hasExplicitCategoryField(proposedData)) {
          const extractedInformationalCat = extractAndValidateCategorySyntax(proposedData, {
            itemLabel,
            fieldName: 'categoryId',
            required: false,
            allowNull: true,
          });
          if (extractedInformationalCat.provided) {
            normalizedProposedData = normalizeCanonicalCategoryObject(
              normalizedProposedData,
              extractedInformationalCat.normalizedId
            );
          }
        }

        if (normalizedOriginalData && hasExplicitCategoryField(normalizedOriginalData)) {
          const extractedOrigCat = extractAndValidateCategorySyntax(normalizedOriginalData, {
            itemLabel,
            fieldName: 'originalData.categoryId',
            required: false,
            allowNull: true,
          });
          if (extractedOrigCat.provided) {
            normalizedOriginalData = normalizeCanonicalCategoryObject(
              normalizedOriginalData,
              extractedOrigCat.normalizedId,
              extractedOrigCat.normalizedId === null
                ? normalizedOriginalData.categoryName ?? null
                : undefined
            );
          }
        }

        if (normalizedOriginalData) {
          normalizedOriginalData = normalizeOptionalProposalOriginalOffers(normalizedOriginalData, {
            itemLabel,
            validationErrorCtor: ProposalItemValidationError,
          });
        }
      } else if (entityType === 'tour') {
        if (action === 'add' && entityId) {
          throw new ProposalItemValidationError(
            `Tour item ${itemLabel}: action 'add' must have entityId = null.`
          );
        }
        normalizedProposedData = normalizeTourProposalPayload(
          normalizedProposedData,
          action,
          itemLabel,
          input.shopId
        );
      }

      return {
        entity_type: entityType,
        action,
        entity_id: entityId,
        brand_name: brandName,
        model_name: modelName,
        original_data: normalizedOriginalData,
        proposed_data: normalizedProposedData,
        diff_summary: diffSummary,
        status: (isActionableProposalAction(action) ? 'pending' : 'applied') as 'pending' | 'applied',
      };
    });

    const summaryCounts = {
      add: normalizedItems.filter((i) => i.action === 'add').length,
      update: normalizedItems.filter((i) => i.action === 'update').length,
      delist: normalizedItems.filter((i) => i.action === 'delist').length,
      unchanged: normalizedItems.filter((i) => i.action === 'unchanged').length,
    };

    const hasMutableItems = normalizedItems.some((item) => isActionableProposalAction(item.action));
    const initialProposalStatus = hasMutableItems ? 'pending' : 'applied';

    const supabase = getSupabaseAdmin();

    // Validate and enrich motorcycle categoryId against categories catalog if present on any item
    const hasMotorcycleCategories = normalizedItems.some(
      (i) =>
        i.entity_type === 'motorcycle' &&
        (hasExplicitCategoryField(i.proposed_data) || hasExplicitCategoryField(i.original_data))
    );
    if (hasMotorcycleCategories) {
      const categoryCatalog = await loadCategoryCatalog(supabase, normalizedItems);
      for (let index = 0; index < normalizedItems.length; index++) {
        const item = normalizedItems[index];
        if (item.entity_type !== 'motorcycle') continue;
        const itemLabel = item.entity_id ? `at index ${index} (${item.entity_id})` : `at index ${index}`;

        if (item.proposed_data && hasExplicitCategoryField(item.proposed_data)) {
          const propCatId = item.proposed_data.categoryId as string | null;
          if (propCatId !== null) {
            const matched = categoryCatalog.byId.get(propCatId.toLowerCase());
            if (!matched) {
              if (item.action === 'add' || item.action === 'update') {
                throw new ProposalItemValidationError(
                  `Item ${itemLabel} (field 'categoryId'): unknown categoryId '${propCatId}' (not found in categories catalog).`
                );
              }
            } else {
              item.proposed_data = normalizeCanonicalCategoryObject(
                item.proposed_data,
                matched.id,
                matched.name
              );
            }
          }
        }

        if (item.original_data && hasExplicitCategoryField(item.original_data)) {
          const origCatId = item.original_data.categoryId as string | null;
          if (origCatId === null) {
            item.original_data = normalizeCanonicalCategoryObject(item.original_data, null, null);
          } else {
            const matched = categoryCatalog.byId.get(origCatId.toLowerCase());
            if (!matched) {
              if (item.action === 'add' || item.action === 'update') {
                throw new ProposalItemValidationError(
                  `Item ${itemLabel} (field 'originalData.categoryId'): unknown categoryId '${origCatId}' (not found in categories catalog).`
                );
              }
            } else {
              item.original_data = normalizeCanonicalCategoryObject(
                item.original_data,
                matched.id,
                matched.name
              );
            }
          }
        }
      }
    }

    // Validate and normalize motorcycle-level conditions if present on any item
    const hasMotorcycleConditions = normalizedItems.some(
      (i) =>
        i.entity_type === 'motorcycle' &&
        (i.proposed_data?.conditions !== undefined || i.original_data?.conditions !== undefined)
    );
    if (hasMotorcycleConditions) {
      const conditionCatalog = await loadConditionTypeCatalog(supabase, normalizedItems);
      for (const item of normalizedItems) {
        if (item.entity_type !== 'motorcycle') continue;
        if (item.proposed_data && item.proposed_data.conditions !== undefined) {
          const normalizedConds = normalizeAndValidateMotorcycleConditions(
            item.proposed_data.conditions,
            conditionCatalog,
            true
          );
          item.proposed_data = {
            ...item.proposed_data,
            conditions: normalizedConds,
          };
        }
        if (item.original_data && item.original_data.conditions !== undefined) {
          const normalizedOrigConds = normalizeAndValidateMotorcycleConditions(
            item.original_data.conditions,
            conditionCatalog,
            false
          );
          item.original_data = {
            ...item.original_data,
            conditions: normalizedOrigConds,
          };
        }
      }
    }

    // Verify shop ownership & legacy rates-only overwrite guard for any referenced motorcycle entityIds
    const motorcycleEntityIds = normalizedItems
      .filter((i) => i.entity_type === 'motorcycle' && i.entity_id)
      .map((i) => i.entity_id as string);
    if (motorcycleEntityIds.length > 0) {
      const ownershipQuery = (supabase.from('motorcycle_rentals') as any)
        ?.select?.(
          'id, shop_id, rental_rate_per_day, rental_rate_currency, rental_offers ( * ), rental_rate_tiers ( min_days, max_days, rate_per_day, currency )'
        )
        ?.in?.('id', motorcycleEntityIds);
      if (ownershipQuery) {
        const { data: existingRows } = await ownershipQuery;
        if (Array.isArray(existingRows) && existingRows.length > 0) {
          const rowById = new Map<string, any>(existingRows.map((r: any) => [r.id, r]));
          for (const targetId of motorcycleEntityIds) {
            const liveRow = rowById.get(targetId);
            const ownerShopId = liveRow?.shop_id;
            if (!ownerShopId || ownerShopId !== input.shopId) {
              throw new ProposalItemValidationError(
                `Motorcycle entityId '${targetId}' does not belong to shop '${input.shopId}'.`
              );
            }
          }
          for (const item of normalizedItems) {
            if (item.entity_type !== 'motorcycle' || !item.entity_id) continue;
            enforceAndCaptureProposalItemOfferBaseline(item, rowById.get(item.entity_id));
          }
        }
      }
    }

    // Validate tour proposal items against shop & existing shop tours
    const tourProposalItems = normalizedItems.filter((i) => i.entity_type === 'tour');
    if (tourProposalItems.length > 0) {
      await validateTourItemsForShop(supabase, input.shopId, tourProposalItems);
    }

    // 1. Insert parent proposal record
    const initialApplicationStatus: ApplicationStatus = hasMutableItems ? 'pending' : 'applied';
    const { data: proposal, error: proposalError } = await (supabase
      .from('change_proposals') as any)
      .insert({
        shop_id: input.shopId,
        source_url: input.sourceUrl,
        agent_run_id: input.agentRunId || null,
        raw_snapshot: {
          items: input.items,
        },
        status: initialProposalStatus,
        coverage_status: 'unknown',
        reconciliation_status: 'unknown',
        application_status: initialApplicationStatus,
        summary_counts: summaryCounts,
      })
      .select()
      .single();

    if (proposalError) {
      throw new Error(`Failed to stage change proposal: ${proposalError.message}`);
    }

    // 2. Insert child Change Proposal Items
    if (normalizedItems.length > 0) {
      const itemsToInsert = normalizedItems.map((item) => ({
        proposal_id: proposal.id,
        ...item,
      }));

      const { error: itemsError } = await (supabase
        .from('change_proposal_items') as any)
        .insert(itemsToInsert);

      if (itemsError) {
        try {
          const rollbackQuery = (supabase.from('change_proposals') as any).delete?.();
          if (rollbackQuery && typeof rollbackQuery.eq === 'function') {
            await rollbackQuery.eq('id', proposal.id);
          }
        } catch (rollbackErr) {
          console.error('Failed to roll back parent change proposal after item staging error:', rollbackErr);
        }
        throw new Error(`Failed to stage change proposal items: ${itemsError.message}`);
      }
    }

    // 3. Supersede any previous pending proposal for the same (shopId, agentRunId)
    if (input.agentRunId && typeof input.agentRunId === 'string' && input.agentRunId.trim().length > 0) {
      try {
        const supersedeQuery = (supabase.from('change_proposals') as any).delete?.();
        if (supersedeQuery && typeof supersedeQuery.eq === 'function') {
          await supersedeQuery
            .eq('shop_id', input.shopId)
            .eq('agent_run_id', input.agentRunId)
            .eq('status', 'pending')
            .neq('id', proposal.id);
        }
      } catch (supersedeErr) {
        console.error('Failed to replace prior pending proposal for agentRunId:', supersedeErr);
      }
    }

    // 4. Advance shop crawl timestamp to mark task completed (legacy behavior)
    await TaskSchedulerService.recordCrawlSuccess(input.shopId);

    return {
      proposal,
      summaryCounts,
      itemsCount: normalizedItems.length,
      coverageStatus: 'unknown' as CoverageStatus,
      reconciliationStatus: 'unknown' as ReconciliationStatus,
      applicationStatus: initialApplicationStatus,
    };
  }

  /**
   * Validates and atomically stages a new-format Change Proposal carrying a Reconciliation Report (schemaVersion 1).
   * Does NOT advance shop_agent_configs.last_run_at or write crawl_runs ("proposal staged" != "crawl complete").
   */
  static async stageProposalWithReconciliationReport(
    input: StageProposalWithReconciliationReportInput
  ) {
    const shopId = validateRequiredUuid(input.shopId, 'shopId', ProposalItemValidationError);
    const sourceUrl = validateHttpUrl(
      input.sourceUrl,
      'sourceUrl',
      ProposalItemValidationError
    );
    const agentRunId = validateBoundedString(
      input.agentRunId,
      'agentRunId',
      MAX_SHORT_LABEL_LENGTH,
      ProposalItemValidationError
    );

    let normalizedLearnedConfig: {
      extractionHints?: string | null;
      discoveredSourceUrl?: string | null;
    } | null = null;
    if (input.learnedConfig) {
      normalizedLearnedConfig = {};
      if (input.learnedConfig.extractionHints !== undefined) {
        normalizedLearnedConfig.extractionHints =
          input.learnedConfig.extractionHints === null
            ? null
            : validateBoundedString(
                input.learnedConfig.extractionHints,
                'learnedConfig.extractionHints',
                MAX_TEXT_FIELD_LENGTH,
                ProposalItemValidationError
              );
      }
      if (input.learnedConfig.discoveredSourceUrl !== undefined) {
        normalizedLearnedConfig.discoveredSourceUrl =
          input.learnedConfig.discoveredSourceUrl === null
            ? null
            : validateHttpUrl(
                input.learnedConfig.discoveredSourceUrl,
                'learnedConfig.discoveredSourceUrl',
                ProposalItemValidationError
              );
      }
    }

    if (!Array.isArray(input.items)) {
      throw new ProposalItemValidationError('items must be an array of actionable Change Proposal Items.');
    }
    if (input.items.length > MAX_PROPOSAL_ITEMS) {
      throw new ProposalItemValidationError(
        `items exceeds maximum of ${MAX_PROPOSAL_ITEMS} items.`
      );
    }

    const seenEntityKeys = new Set<string>();
    const seenClientItemIds = new Set<string>();

    const normalizedItems = input.items.map((raw, index) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new ProposalItemValidationError(`Item at index ${index} must be an object.`);
      }

      const rawClientId = raw.clientItemId ?? raw.client_item_id;
      let clientItemId: string | null = null;
      if (rawClientId !== undefined && rawClientId !== null) {
        clientItemId = validateBoundedString(
          rawClientId,
          `items[${index}].clientItemId`,
          MAX_SHORT_LABEL_LENGTH,
          ProposalItemValidationError
        );
        if (seenClientItemIds.has(clientItemId)) {
          throw new ProposalItemValidationError(
            `Duplicate clientItemId '${clientItemId}' at items[${index}].`
          );
        }
        seenClientItemIds.add(clientItemId);
      }

      const entityType = (raw.entityType ?? raw.entity_type ?? 'motorcycle') as ProposalEntityType;
      if (!VALID_ENTITY_TYPES.has(entityType)) {
        throw new ProposalItemValidationError(
          `Item at index ${index} has invalid entityType '${String(entityType)}'. Expected 'motorcycle', 'rental_shop', or 'tour'.`
        );
      }

      const action = raw.action as ProposalAction;
      if (action === 'unchanged') {
        throw new ProposalItemValidationError(
          `Item at index ${index} has action 'unchanged'; when reconciliationReport is supplied, items[] must contain only actionable mutations ('add', 'update', 'delist') and unchanged inventory belongs in reconciliationReport.entries[].`
        );
      }
      if (action !== 'add' && action !== 'update' && action !== 'delist') {
        throw new ProposalItemValidationError(
          `Item at index ${index} has invalid action '${String(action)}'. Expected 'add', 'update', or 'delist'.`
        );
      }

      const rawEntityId =
        raw.entityId ?? raw.entity_id ?? (entityType === 'rental_shop' ? shopId : null);
      const entityId =
        rawEntityId !== undefined &&
        rawEntityId !== null &&
        !(typeof rawEntityId === 'string' && rawEntityId.trim().length === 0)
          ? validateRequiredUuid(
              rawEntityId,
              `items[${index}].entityId`,
              ProposalItemValidationError
            )
          : null;

      if (action !== 'add' && !entityId) {
        throw new ProposalItemValidationError(
          `Item at index ${index} with action '${action}' requires a non-empty entityId.`
        );
      }
      if (entityType === 'rental_shop' && entityId !== shopId) {
        throw new ProposalItemValidationError(
          `Rental shop item at index ${index} cannot target cross-shop entityId '${String(entityId)}'.`
        );
      }

      if (entityId) {
        const entityKey = `${entityType}:${entityId}`;
        if (seenEntityKeys.has(entityKey)) {
          throw new ProposalItemValidationError(
            `Duplicate entityId '${entityId}' for entityType '${entityType}' at index ${index}.`
          );
        }
        seenEntityKeys.add(entityKey);
      }

      const proposedData = (raw.proposedData ?? raw.proposed_data ?? {}) as Record<string, any>;
      validateGeodataImmutability(proposedData);

      if (proposedData.sourceUrl !== undefined && proposedData.sourceUrl !== null) {
        validateHttpUrl(
          proposedData.sourceUrl,
          `items[${index}].proposedData.sourceUrl`,
          ProposalItemValidationError
        );
      }
      if (proposedData.source_url !== undefined && proposedData.source_url !== null) {
        validateHttpUrl(
          proposedData.source_url,
          `items[${index}].proposedData.source_url`,
          ProposalItemValidationError
        );
      }

      const originalData = (raw.originalData ?? raw.original_data ?? null) as Record<
        string,
        any
      > | null;
      const diffSummary = (raw.diffSummary ?? raw.diff_summary ?? null) as Record<
        string,
        any
      > | null;

      const rawBrand =
        raw.brandName ??
        raw.brand_name ??
        proposedData.brand ??
        proposedData.brandName ??
        (entityType === 'rental_shop'
          ? 'Shop Profile'
          : entityType === 'tour'
            ? 'Tour'
            : null);
      const brandName =
        typeof rawBrand === 'string' && rawBrand.trim().length > 0 ? rawBrand.trim() : null;

      const rawModel =
        raw.modelName ??
        raw.model_name ??
        proposedData.modelName ??
        proposedData.model ??
        (entityType === 'rental_shop'
          ? 'General Information & Policies'
          : entityType === 'tour'
            ? proposedData.name ?? null
            : null);
      const modelName =
        typeof rawModel === 'string' && rawModel.trim().length > 0 ? rawModel.trim() : null;

      if (entityType === 'motorcycle' && action === 'add' && (!brandName || !modelName)) {
        throw new ProposalItemValidationError(
          `Item at index ${index} with action 'add' requires non-empty brandName and modelName.`
        );
      }

      const itemLabel = entityId ? `at index ${index} (${entityId})` : `at index ${index}`;
      let normalizedProposedData: Record<string, any> = { ...proposedData };
      let normalizedOriginalData: Record<string, any> | null = originalData
        ? { ...originalData }
        : null;

      if (entityType === 'motorcycle') {
        if (action === 'add' || action === 'update') {
          const extractedProposedCat = extractAndValidateCategorySyntax(proposedData, {
            itemLabel,
            fieldName: 'categoryId',
            required: action === 'add',
            allowNull: false,
          });
          if (extractedProposedCat.provided && extractedProposedCat.normalizedId) {
            normalizedProposedData = normalizeCanonicalCategoryObject(
              normalizedProposedData,
              extractedProposedCat.normalizedId
            );
          }

          // Enforce complete positive pricing (offers or legacy rates) or verified price_on_request intent on add/update
          normalizedProposedData = validateAndNormalizeProposalMotorcyclePricing(
            normalizedProposedData,
            {
              itemLabel,
              required: action === 'add',
              allowPriceOnRequest: action === 'add' || action === 'update',
              action,
              validationErrorCtor: ProposalItemValidationError,
            }
          );
        } else if (hasExplicitCategoryField(proposedData)) {
          const extractedInformationalCat = extractAndValidateCategorySyntax(proposedData, {
            itemLabel,
            fieldName: 'categoryId',
            required: false,
            allowNull: true,
          });
          if (extractedInformationalCat.provided) {
            normalizedProposedData = normalizeCanonicalCategoryObject(
              normalizedProposedData,
              extractedInformationalCat.normalizedId
            );
          }
        }

        if (normalizedOriginalData && hasExplicitCategoryField(normalizedOriginalData)) {
          const extractedOrigCat = extractAndValidateCategorySyntax(normalizedOriginalData, {
            itemLabel,
            fieldName: 'originalData.categoryId',
            required: false,
            allowNull: true,
          });
          if (extractedOrigCat.provided) {
            normalizedOriginalData = normalizeCanonicalCategoryObject(
              normalizedOriginalData,
              extractedOrigCat.normalizedId,
              extractedOrigCat.normalizedId === null
                ? normalizedOriginalData.categoryName ?? null
                : undefined
            );
          }
        }

        if (normalizedOriginalData) {
          normalizedOriginalData = normalizeOptionalProposalOriginalOffers(normalizedOriginalData, {
            itemLabel,
            validationErrorCtor: ProposalItemValidationError,
          });
        }
      } else if (entityType === 'tour') {
        if (action === 'add' && entityId) {
          throw new ProposalItemValidationError(
            `Tour item ${itemLabel}: action 'add' must have entityId = null.`
          );
        }
        normalizedProposedData = normalizeTourProposalPayload(
          normalizedProposedData,
          action,
          itemLabel,
          shopId
        );
      }

      const { year, year_to } = normalizeMotorcycleYearRange(normalizedProposedData);

      return {
        index,
        client_item_id: clientItemId,
        entity_type: entityType,
        action: action as 'add' | 'update' | 'delist',
        entity_id: entityId,
        brand_name: brandName,
        model_name: modelName,
        year,
        year_to,
        original_data: normalizedOriginalData,
        proposed_data: normalizedProposedData,
        diff_summary: diffSummary,
        status: 'pending' as const,
      };
    });

    const itemSummaries: NormalizedActionableItemSummary[] = normalizedItems.map((it) => {
      const isPor = isPriceOnRequestProposalData(it.proposed_data);
      const hasPricingRestore =
        it.entity_type === 'motorcycle' &&
        it.action === 'update' &&
        !isPor &&
        ((Array.isArray(it.proposed_data?.offers) && it.proposed_data.offers.length > 0) ||
          (Array.isArray(it.proposed_data?.rates) && it.proposed_data.rates.length > 0));
      return {
        index: it.index,
        clientItemId: it.client_item_id,
        entityType: it.entity_type,
        action: it.action,
        entityId: it.entity_id,
        brandName: it.brand_name,
        modelName: it.model_name,
        year: it.year,
        yearTo: it.year_to,
        pricingMode: isPor ? 'price_on_request' : 'published',
        priceOnRequest: isPor ? it.proposed_data?.priceOnRequest ?? null : null,
        hasPricingRestore,
        sourceUrl: it.proposed_data?.sourceUrl ?? it.proposed_data?.source_url ?? null,
      };
    });

    const validatedReport = normalizeAndValidateReconciliationReport(
      input.reconciliationReport,
      {
        items: itemSummaries,
        validationErrorCtor: ProposalItemValidationError,
      }
    );

    const supabase = getSupabaseAdmin();

    // Validate tour items against shop & existing shop tours
    const stagedTourItems = normalizedItems.filter((i) => i.entity_type === 'tour');
    if (stagedTourItems.length > 0) {
      await validateTourItemsForShop(supabase, shopId, stagedTourItems);
    }

    // Validate category catalog references
    const hasMotorcycleCategories = normalizedItems.some(
      (i) =>
        i.entity_type === 'motorcycle' &&
        (hasExplicitCategoryField(i.proposed_data) || hasExplicitCategoryField(i.original_data))
    );
    if (hasMotorcycleCategories) {
      const categoryCatalog = await loadCategoryCatalog(supabase, normalizedItems);
      for (const item of normalizedItems) {
        if (item.entity_type !== 'motorcycle') continue;
        const itemLabel = item.entity_id
          ? `at index ${item.index} (${item.entity_id})`
          : `at index ${item.index}`;
        if (item.proposed_data && hasExplicitCategoryField(item.proposed_data)) {
          const catId = item.proposed_data.categoryId as string | null;
          if (catId !== null) {
            const matched = categoryCatalog.byId.get(catId.toLowerCase());
            if (!matched) {
              throw new ProposalItemValidationError(
                `Item ${itemLabel} (field 'categoryId'): unknown categoryId '${catId}' (not found in categories catalog).`
              );
            }
            item.proposed_data = normalizeCanonicalCategoryObject(
              item.proposed_data,
              matched.id,
              matched.name
            );
          }
        }
        if (item.original_data && hasExplicitCategoryField(item.original_data)) {
          const origCatId = item.original_data.categoryId as string | null;
          if (origCatId !== null) {
            const matched = categoryCatalog.byId.get(origCatId.toLowerCase());
            if (matched) {
              item.original_data = normalizeCanonicalCategoryObject(
                item.original_data,
                matched.id,
                matched.name
              );
            } else if (
              categoryCatalog.loadedFromDb &&
              (item.action === 'add' || item.action === 'update')
            ) {
              throw new ProposalItemValidationError(
                `Item ${itemLabel} (field 'originalData.categoryId'): unknown categoryId '${origCatId}' (not found in categories catalog).`
              );
            } else {
              item.original_data = normalizeCanonicalCategoryObject(
                item.original_data,
                origCatId,
                item.original_data.categoryName ?? undefined
              );
            }
          }
        }
      }
    }

    // Validate condition_types catalog references
    const hasMotorcycleConditions = normalizedItems.some(
      (i) =>
        i.entity_type === 'motorcycle' &&
        (i.proposed_data?.conditions !== undefined || i.original_data?.conditions !== undefined)
    );
    if (hasMotorcycleConditions) {
      const conditionCatalog = await loadConditionTypeCatalog(supabase, normalizedItems);
      for (const item of normalizedItems) {
        if (item.entity_type !== 'motorcycle') continue;
        if (item.proposed_data && item.proposed_data.conditions !== undefined) {
          item.proposed_data = {
            ...item.proposed_data,
            conditions: normalizeAndValidateMotorcycleConditions(
              item.proposed_data.conditions,
              conditionCatalog,
              true
            ),
          };
        }
        if (item.original_data && item.original_data.conditions !== undefined) {
          item.original_data = {
            ...item.original_data,
            conditions: normalizeAndValidateMotorcycleConditions(
              item.original_data.conditions,
              conditionCatalog,
              false
            ),
          };
        }
      }
    }

    // Strictly verify shop ownership for ALL referenced motorcycle IDs across items[] and report entries[]
    const referencedBikeIds = Array.from(
      new Set([
        ...normalizedItems
          .filter((i) => i.entity_type === 'motorcycle' && i.entity_id)
          .map((i) => i.entity_id as string),
        ...validatedReport.entries
          .map((e) => e.existingMotorcycleId)
          .filter((id): id is string => Boolean(id)),
        ...validatedReport.entries
          .map((e) => e.duplicateOfMotorcycleId)
          .filter((id): id is string => Boolean(id)),
      ])
    );

    const liveReferencedBikeById = new Map<string, any>();
    if (referencedBikeIds.length > 0) {
      const { data: bikeRows, error: bikeOwnershipErr } = await (supabase
        .from('motorcycle_rentals') as any)
        .select(
          'id, shop_id, model, brands ( name ), rental_rate_per_day, rental_rate_currency, rental_offers ( * ), rental_rate_tiers ( min_days, max_days, rate_per_day, currency )'
        )
        .in('id', referencedBikeIds);

      if (bikeOwnershipErr) {
        throw new Error(`Failed to verify motorcycle ownership: ${bikeOwnershipErr.message}`);
      }

      for (const r of bikeRows || []) {
        liveReferencedBikeById.set(r.id, r);
      }
      for (const bikeId of referencedBikeIds) {
        const ownerShopId = liveReferencedBikeById.get(bikeId)?.shop_id;
        if (!ownerShopId || ownerShopId !== shopId) {
          throw new ProposalItemValidationError(
            `Motorcycle ID '${bikeId}' does not exist or does not belong to shop '${shopId}'.`
          );
        }
      }
    }

    // Compute payloadDigest BEFORE checking replay so identical retries short-circuit cleanly
    const canonicalItemsForDigest = normalizedItems.map((it) => ({
      clientItemId: it.client_item_id,
      entityType: it.entity_type,
      action: it.action,
      entityId: it.entity_id,
      brandName: it.brand_name,
      modelName: it.model_name,
      originalData: it.original_data,
      proposedData: it.proposed_data,
      diffSummary: it.diff_summary,
    }));
    const payloadDigest = computeCanonicalSha256Digest({
      shopId,
      sourceUrl,
      items: canonicalItemsForDigest,
      reportDigest: validatedReport.reportDigest,
      learnedConfig: normalizedLearnedConfig,
    });

    // Load active shop baseline motorcycles & existing unresolved candidates & existing shop proposals
    const [activeBikesRes, existingCandidatesRes, shopProposalsRes] = await Promise.all([
      (supabase.from('motorcycle_rentals') as any)
        .select('id, availability_status')
        .eq('shop_id', shopId)
        .or('availability_status.is.null,availability_status.neq.unavailable'),
      (supabase.from('unresolved_candidates') as any)
        .select('*')
        .eq('shop_id', shopId),
      (supabase.from('change_proposals') as any)
        .select('id, agent_run_id, status, payload_digest')
        .eq('shop_id', shopId),
    ]);

    const isIdenticalReplay = (shopProposalsRes?.data || []).some(
      (p: any) => p.agent_run_id === agentRunId && p.payload_digest === payloadDigest
    );

    if (!isIdenticalReplay) {
      for (const item of normalizedItems) {
        if (item.entity_type !== 'motorcycle' || !item.entity_id) continue;
        enforceAndCaptureProposalItemOfferBaseline(item, liveReferencedBikeById.get(item.entity_id));
      }
    }

    const activeBaselineIds = new Set<string>(
      (activeBikesRes?.data || []).map((b: any) => b.id)
    );
    const existingCandidates = existingCandidatesRes?.data || [];

    // Determine prior pending proposals for the same (shopId, scope) to supersede BEFORE planning candidates,
    // and load scopes for all existing candidates' latest_proposal_id so complete runs can auto-close stale same-scope candidates.
    const priorPendingIds = (shopProposalsRes?.data || [])
      .filter((p: any) => p.status === 'pending' && p.agent_run_id !== agentRunId)
      .map((p: any) => p.id as string);
    const candidateProposalIds = existingCandidates
      .map((c: any) => c.latest_proposal_id)
      .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0);
    const scopeLookupProposalIds = Array.from(
      new Set<string>([...priorPendingIds, ...candidateProposalIds])
    );

    const proposalScopesById = new Map<string, any>();
    if (scopeLookupProposalIds.length > 0) {
      const { data: priorReports, error: priorReportsErr } = await (supabase
        .from('reconciliation_reports') as any)
        .select('proposal_id, scope')
        .in('proposal_id', scopeLookupProposalIds);
      if (priorReportsErr) {
        throw new Error(
          `Failed to load prior reconciliation report scopes: ${priorReportsErr.message}`
        );
      }
      for (const rep of priorReports || []) {
        if (rep?.proposal_id && rep.scope !== undefined && rep.scope !== null) {
          proposalScopesById.set(rep.proposal_id, rep.scope);
        }
      }
    }

    const targetScopeKey = normalizeScopeForComparison(validatedReport.scope);
    const supersededProposalIds = priorPendingIds.filter((pid: string) => {
      const repScope = proposalScopesById.get(pid);
      if (!repScope) return false;
      return normalizeScopeForComparison(repScope) === targetScopeKey;
    });

    const supersededSet = new Set<string>(supersededProposalIds);
    const effectiveExistingCandidates = existingCandidates.map((c: any) =>
      c.state === 'ready_for_proposal' && c.latest_proposal_id && supersededSet.has(c.latest_proposal_id)
        ? { ...c, state: 'open' }
        : c
    );

    const candidatePlan = planCandidateOperations({
      entries: validatedReport.entries,
      items: itemSummaries,
      existingCandidates: effectiveExistingCandidates,
      coverage: validatedReport.coverage,
      sourceUrl,
      validationErrorCtor: ProposalItemValidationError,
      scope: validatedReport.scope,
      proposalScopesById,
      agentRunId,
    });

    const accountedExistingBikeIds = new Set<string>(
      validatedReport.entries
        .filter((e) => e.disposition === 'unchanged' || e.disposition === 'ready_change')
        .map((e) => e.existingMotorcycleId)
        .filter((id): id is string => Boolean(id))
    );
    let allActiveBaselineAccounted = true;
    for (const activeId of activeBaselineIds) {
      if (!accountedExistingBikeIds.has(activeId)) {
        allActiveBaselineAccounted = false;
        break;
      }
    }

    const coverageStatus: CoverageStatus = validatedReport.coverage.status;
    const reconciliationStatus: ReconciliationStatus =
      coverageStatus === 'complete' &&
      validatedReport.coverage.discoveryComplete &&
      validatedReport.serverCounts.unresolvedModels === 0 &&
      candidatePlan.remainingOpenOrPendingCount === 0 &&
      allActiveBaselineAccounted
        ? 'complete'
        : 'unresolved';

    const hasActionableItems = normalizedItems.length > 0;
    const applicationStatus: ApplicationStatus = hasActionableItems
      ? 'pending'
      : 'not_applicable';

    const initialProposalStatus = hasActionableItems
      ? 'pending'
      : coverageStatus === 'complete' && reconciliationStatus === 'complete'
      ? 'acknowledged'
      : 'pending';

    const summaryCounts = {
      add: validatedReport.serverCounts.add,
      update: validatedReport.serverCounts.update,
      delist: validatedReport.serverCounts.delist,
      unchanged: validatedReport.serverCounts.unchangedModels,
      unresolved: validatedReport.serverCounts.unresolvedModels,
      excluded: validatedReport.serverCounts.excludedModels,
      duplicate: validatedReport.serverCounts.duplicateModels,
    };

    const rpcPayload = {
      shopId,
      sourceUrl,
      agentRunId,
      payloadDigest,
      initialProposalStatus,
      coverageStatus,
      reconciliationStatus,
      applicationStatus,
      summaryCounts,
      rawSnapshot: {
        items: input.items,
        reconciliationReport: validatedReport.rawReport,
        ...(normalizedLearnedConfig?.extractionHints
          ? { extractionHints: normalizedLearnedConfig.extractionHints }
          : {}),
      },
      items: normalizedItems.map(({ index: _idx, year: _y, year_to: _yt, ...dbItem }) => dbItem),
      candidateOps: candidatePlan.operations,
      reportDigest: validatedReport.reportDigest,
      scope: validatedReport.scope,
      coverage: validatedReport.coverage,
      serverCounts: validatedReport.serverCounts,
      rawReport: validatedReport.rawReport,
      entries: validatedReport.entries,
      supersededProposalIds,
      learnedConfig: normalizedLearnedConfig,
    };

    const { data: rpcResult, error: rpcError } = await (supabase as any).rpc(
      'stage_change_proposal_with_report',
      { p_payload: rpcPayload }
    );

    if (rpcError) {
      if (rpcError.code === '23505') {
        const { data: racedProp } = await (supabase.from('change_proposals') as any)
          .select('*')
          .eq('shop_id', shopId)
          .eq('agent_run_id', agentRunId)
          .maybeSingle();
        if (racedProp && racedProp.payload_digest === payloadDigest) {
          const { data: racedRep } = await (supabase.from('reconciliation_reports') as any)
            .select('*')
            .eq('proposal_id', racedProp.id)
            .maybeSingle();
          if (racedRep) {
            return {
              replayed: true,
              proposalId: racedProp.id as string,
              proposalVersion: (racedProp.version ?? 1) as number,
              proposalStatus: racedProp.status as string,
              reportId: racedRep.id as string,
              reportVersion: (racedRep.report_version ?? 1) as number,
              serverCounts: racedRep.server_counts,
              summaryCounts: racedProp.summary_counts ?? summaryCounts,
              itemsCount: normalizedItems.length,
              coverageStatus: (racedProp.coverage_status ?? coverageStatus) as CoverageStatus,
              reconciliationStatus: (racedProp.reconciliation_status ??
                reconciliationStatus) as ReconciliationStatus,
              applicationStatus: (racedProp.application_status ??
                applicationStatus) as ApplicationStatus,
              reportDigest: racedRep.report_digest as string,
            };
          }
        }
      }
      if (
        rpcError.code === '23505' ||
        String(rpcError.message || '').includes('IDEMPOTENCY_CONFLICT')
      ) {
        throw new ProposalIdempotencyConflictError(
          `Conflict: A different payload was already submitted for shopId '${shopId}' and agentRunId '${agentRunId}'. Submit a new agentRunId for revisions.`
        );
      }
      throw new Error(`Failed to stage proposal and reconciliation report: ${rpcError.message}`);
    }

    return {
      replayed: Boolean(rpcResult.replayed),
      proposalId: rpcResult.proposalId as string,
      proposalVersion: rpcResult.proposalVersion as number,
      proposalStatus: rpcResult.proposalStatus as string,
      reportId: rpcResult.reportId as string,
      reportVersion: rpcResult.reportVersion as number,
      serverCounts: rpcResult.serverCounts,
      summaryCounts,
      itemsCount: normalizedItems.length,
      coverageStatus: rpcResult.coverageStatus as CoverageStatus,
      reconciliationStatus: rpcResult.reconciliationStatus as ReconciliationStatus,
      applicationStatus: rpcResult.applicationStatus as ApplicationStatus,
      reportDigest: rpcResult.reportDigest as string,
    };
  }

  private static async queryProposalsPage(options: {
    status?: ProposalFilterStatus | string;
    shopId?: string;
    limit: number;
    offset: number;
  }) {
    const supabase = getSupabaseAdmin();
    const { limit, offset } = options;

    let orderedQuery: any = supabase
      .from('change_proposals')
      .select(
        `
        id,
        shop_id,
        agent_run_id,
        source_url,
        status,
        coverage_status,
        reconciliation_status,
        application_status,
        version,
        summary_counts,
        created_at,
        reviewed_at,
        ${SHOP_WITH_LOCATION_SELECT}
      `,
        { count: 'exact' }
      )
      .order('created_at', { ascending: false });

    if (typeof orderedQuery?.order === 'function') {
      orderedQuery = orderedQuery.order('id', { ascending: true });
    }

    let query = orderedQuery.range(offset, offset + limit - 1);

    if (options.status) {
      query = query.eq('status', options.status);
    }
    if (options.shopId) {
      query = query.eq('shop_id', options.shopId);
    }

    const { data, count, error } = await query;

    if (error) {
      throw new Error(`Failed to load change proposals: ${error.message}`);
    }

    const proposalIds = (data || []).map((r: any) => r.id).filter(Boolean);
    const reportSummaryByProposalId = new Map<string, any>();
    if (proposalIds.length > 0) {
      const repQuery = (supabase.from('reconciliation_reports') as any)
        ?.select?.('id, proposal_id, report_version, report_digest, server_counts')
        ?.in?.('proposal_id', proposalIds);
      if (repQuery && typeof repQuery.then === 'function') {
        const { data: repRows, error: repErr } = await repQuery;
        if (repErr) {
          throw new Error(`Failed to load reconciliation report summaries: ${repErr.message}`);
        }
        for (const rep of repRows || []) {
          reportSummaryByProposalId.set(rep.proposal_id, rep);
        }
      }
    }

    const proposals = (data || []).map((row: any) => {
      const rep = reportSummaryByProposalId.get(row.id) || null;
      const dims = normalizeProposalStatusDimensions(row);
      return {
        id: row.id,
        shopId: row.shop_id,
        shopName: row.rental_shops?.provider_name,
        shopSlug: row.rental_shops?.slug,
        shopUrl: resolveProposalShopUrl(row.rental_shops),
        agentRunId: row.agent_run_id,
        sourceUrl: row.source_url,
        status: row.status,
        coverageStatus: dims.coverageStatus,
        reconciliationStatus: dims.reconciliationStatus,
        applicationStatus: dims.applicationStatus,
        version: dims.version,
        summaryCounts: row.summary_counts,
        serverCounts: rep?.server_counts ?? null,
        hasReconciliationReport: Boolean(rep),
        createdAt: row.created_at,
        reviewedAt: row.reviewed_at,
      };
    });

    const totalCount = count || 0;
    return { proposals, totalCount };
  }

  /**
   * Retrieves pending or filtered proposals for the admin review dashboard.
   */
  static async getProposals(
    options: { status?: string; shopId?: string; limit?: number; offset?: number } = {}
  ) {
    const limit =
      typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
        ? Math.floor(options.limit)
        : 20;
    const offset =
      typeof options.offset === 'number' && Number.isFinite(options.offset) && options.offset >= 0
        ? Math.floor(options.offset)
        : 0;

    return ChangeProposalService.queryProposalsPage({
      status: options.status,
      shopId: options.shopId,
      limit,
      offset,
    });
  }

  /**
   * Retrieves deterministically ordered, paginated proposals for `GET /api/agent/change-proposals`.
   */
  static async listAgentProposals(options: {
    status?: ProposalFilterStatus;
    shopId?: string;
    limit: number;
    offset: number;
  }) {
    const { limit, offset } = options;
    const { proposals, totalCount } = await ChangeProposalService.queryProposalsPage(options);
    const hasMore = offset + proposals.length < totalCount;
    const nextOffset = hasMore ? offset + proposals.length : null;

    return {
      proposals,
      totalCount,
      limit,
      offset,
      hasMore,
      nextOffset,
    };
  }

  /**
   * Retrieves full details for a single change proposal including its items, persisted reconciliation report,
   * paginated entries, item links, unresolved candidates, and decision history.
   */
  static async getProposalById(
    proposalId: string,
    options: {
      entriesLimit?: number;
      entriesOffset?: number;
      skipItemPayloadEnrichment?: boolean;
    } = {}
  ) {
    const supabase = getSupabaseAdmin();

    const { data: proposal, error: proposalError } = await supabase
      .from('change_proposals')
      .select(`
        *,
        ${SHOP_WITH_LOCATION_SELECT}
      `)
      .eq('id', proposalId)
      .single();

    if (proposalError) {
      const code = (proposalError as any).code;
      const errMsg = String(proposalError.message || '');
      if (
        code === 'PGRST116' ||
        code === '22P02' ||
        /not found|0 rows|no rows/i.test(errMsg)
      ) {
        throw new Error(`Proposal not found: ${proposalId}`);
      }
      throw new Error(`Failed to load proposal: ${errMsg || 'Database error'}`);
    }
    if (!proposal) {
      throw new Error(`Proposal not found: ${proposalId}`);
    }

    const { data: items, error: itemsError } = await supabase
      .from('change_proposal_items')
      .select('*')
      .eq('proposal_id', proposalId)
      .order('created_at', { ascending: true });

    if (itemsError) {
      throw new Error(`Failed to load proposal items: ${itemsError.message}`);
    }

    const enrichedItems = (items || []).map((item: any) => ({ ...item }));
    const hasCategoryBearingItems =
      !options.skipItemPayloadEnrichment &&
      enrichedItems.some(
        (i) =>
          i.entity_type === 'motorcycle' &&
          (hasExplicitCategoryField(i.proposed_data) || hasExplicitCategoryField(i.original_data))
      );
    if (hasCategoryBearingItems) {
      const categoryCatalog = await loadCategoryCatalog(supabase, enrichedItems);
      for (const item of enrichedItems) {
        if (item.entity_type !== 'motorcycle') continue;

        if (item.proposed_data && hasExplicitCategoryField(item.proposed_data)) {
          const extracted = extractAndValidateCategorySyntax(item.proposed_data, {
            itemLabel: `'${item.id}'`,
            fieldName: 'categoryId',
            required: false,
            allowNull: item.action === 'delist' || item.action === 'unchanged',
          });
          if (extracted.provided) {
            if (extracted.normalizedId === null) {
              item.proposed_data = normalizeCanonicalCategoryObject(item.proposed_data, null, null);
            } else {
              const matched = categoryCatalog.byId.get(extracted.normalizedId.toLowerCase());
              if (matched) {
                item.proposed_data = normalizeCanonicalCategoryObject(
                  item.proposed_data,
                  matched.id,
                  matched.name
                );
              } else if (
                categoryCatalog.loadedFromDb &&
                (item.action === 'add' || item.action === 'update')
              ) {
                throw new ProposalItemValidationError(
                  `Item '${item.id}' (field 'categoryId'): unknown categoryId '${extracted.normalizedId}' (not found in categories catalog).`
                );
              } else {
                item.proposed_data = normalizeCanonicalCategoryObject(
                  item.proposed_data,
                  extracted.normalizedId,
                  item.proposed_data.categoryName ?? undefined
                );
              }
            }
          }
        }

        if (item.original_data && hasExplicitCategoryField(item.original_data)) {
          const extractedOrig = extractAndValidateCategorySyntax(item.original_data, {
            itemLabel: `'${item.id}'`,
            fieldName: 'originalData.categoryId',
            required: false,
            allowNull: true,
          });
          if (extractedOrig.provided) {
            if (extractedOrig.normalizedId === null) {
              item.original_data = normalizeCanonicalCategoryObject(item.original_data, null, null);
            } else {
              const matched = categoryCatalog.byId.get(extractedOrig.normalizedId.toLowerCase());
              if (matched) {
                item.original_data = normalizeCanonicalCategoryObject(
                  item.original_data,
                  matched.id,
                  matched.name
                );
              } else if (
                categoryCatalog.loadedFromDb &&
                (item.action === 'add' || item.action === 'update')
              ) {
                throw new ProposalItemValidationError(
                  `Item '${item.id}' (field 'originalData.categoryId'): unknown categoryId '${extractedOrig.normalizedId}' (not found in categories catalog).`
                );
              } else {
                item.original_data = normalizeCanonicalCategoryObject(
                  item.original_data,
                  extractedOrig.normalizedId,
                  item.original_data.categoryName ?? undefined
                );
              }
            }
          }
        }
      }
    }

    // Non-destructively hydrate baseline_data for motorcycle (with entity_id) and rental_shop items
    // so partial update proposals still display all untouched fields, rate tiers, and policies in review.
    const bikeEntityIds = options.skipItemPayloadEnrichment
      ? []
      : Array.from(
          new Set(
            enrichedItems
              .filter(
                (i) =>
                  i.entity_type === 'motorcycle' &&
                  typeof i.entity_id === 'string' &&
                  i.entity_id.trim().length > 0
              )
              .map((i) => i.entity_id as string)
          )
        );
    if (bikeEntityIds.length > 0) {
      const bikesQuery = (supabase.from('motorcycle_rentals') as any)
        ?.select?.(`
          id,
          category_id,
          model,
          year,
          year_to,
          engine_capacity_cc,
          source_url,
          rental_rate_per_day,
          rental_rate_currency,
          brands ( name ),
          categories ( id, name ),
          rental_offers ( * ),
          rental_rate_tiers ( min_days, max_days, rate_per_day, currency ),
          motorcycle_conditions (
            condition_type_id,
            notes,
            condition_types ( id, name )
          )
        `)
        ?.in?.('id', bikeEntityIds);
      if (bikesQuery && typeof bikesQuery.then === 'function') {
        const { data: liveBikes } = await bikesQuery;
        if (Array.isArray(liveBikes) && liveBikes.length > 0) {
          const liveById = new Map<string, any>(liveBikes.map((b: any) => [b.id, b]));
          for (const item of enrichedItems) {
            if (item.entity_type !== 'motorcycle' || !item.entity_id) continue;
            const liveBike = liveById.get(item.entity_id);
            if (!liveBike) continue;

            item.baseline_data = mapLiveMotorcycleToBaselineData(
              liveBike,
              item.brand_name ?? null,
              item.model_name ?? null
            );
          }
        }
      }
    }

    const hasShopItems =
      !options.skipItemPayloadEnrichment &&
      enrichedItems.some((i) => i.entity_type === 'rental_shop');
    if (hasShopItems && (proposal as any).shop_id) {
      const targetShopId = (proposal as any).shop_id;
      const shopBaselineQuery = (supabase.from('rental_shops') as any)
        ?.select?.('business_description, phone, website')
        ?.eq?.('id', targetShopId);
      const inclusionsQuery = (supabase.from('rental_shop_inclusions') as any)
        ?.select?.('inclusion_text')
        ?.eq?.('shop_id', targetShopId);
      const conditionsQuery = (supabase.from('rental_shop_conditions') as any)
        ?.select?.('condition_value')
        ?.eq?.('shop_id', targetShopId);

      const [shopRes, incRes, condRes] = await Promise.all([
        typeof shopBaselineQuery?.maybeSingle === 'function'
          ? shopBaselineQuery.maybeSingle()
          : typeof shopBaselineQuery?.single === 'function'
          ? shopBaselineQuery.single()
          : Promise.resolve(null),
        inclusionsQuery && typeof inclusionsQuery.then === 'function'
          ? inclusionsQuery
          : Promise.resolve(null),
        conditionsQuery && typeof conditionsQuery.then === 'function'
          ? conditionsQuery
          : Promise.resolve(null),
      ]);

      const shopRow = shopRes?.data ?? null;
      const incRows = Array.isArray(incRes?.data) ? incRes.data : null;
      const condRows = Array.isArray(condRes?.data) ? condRes.data : null;

      if (shopRow || incRows || condRows) {
        const shopBaseline: Record<string, any> = {};
        if (shopRow) {
          shopBaseline.business_description = shopRow.business_description ?? null;
          shopBaseline.phone = shopRow.phone ?? null;
          shopBaseline.website = shopRow.website ?? null;
        }
        if (incRows) {
          shopBaseline.inclusions = incRows
            .map((r: any) => r?.inclusion_text)
            .filter((v: any): v is string => typeof v === 'string' && v.trim().length > 0);
        }
        if (condRows) {
          shopBaseline.conditions = condRows
            .map((r: any) => r?.condition_value)
            .filter((v: any): v is string => typeof v === 'string' && v.trim().length > 0);
        }
        for (const item of enrichedItems) {
          if (item.entity_type === 'rental_shop') {
            item.baseline_data = { ...shopBaseline };
          }
        }
      }
    }

    const tourBaselineIds = !options.skipItemPayloadEnrichment
      ? Array.from(
          new Set(
            enrichedItems
              .filter((i) => i.entity_type === 'tour' && i.entity_id)
              .map((i) => i.entity_id as string)
          )
        )
      : [];
    if (tourBaselineIds.length > 0) {
      const toursBaselineQuery = (supabase.from('tours') as any)
        ?.select?.('*, tour_prices (*), tour_extras (*)')
        ?.in?.('id', tourBaselineIds);
      if (toursBaselineQuery) {
        const { data: liveTours } = await toursBaselineQuery;
        if (Array.isArray(liveTours) && liveTours.length > 0) {
          const liveTourMap = new Map<string, any>(liveTours.map((t: any) => [t.id, t]));
          for (const item of enrichedItems) {
            if (item.entity_type === 'tour' && item.entity_id) {
              const liveTour = liveTourMap.get(item.entity_id);
              if (liveTour) {
                item.baseline_data = liveTour;
              }
            }
          }
        }
      }
    }

    let extractionHints: string | null | undefined = undefined;
    const rawSnapshot = (proposal as any).raw_snapshot;
    const fallbackCandidates = [
      (proposal as any).extraction_hints,
      (proposal as any).extractionHints,
      rawSnapshot && typeof rawSnapshot === 'object' ? rawSnapshot.extractionHints : undefined,
      rawSnapshot && typeof rawSnapshot === 'object' ? rawSnapshot.extraction_hints : undefined,
    ];
    for (const candidate of fallbackCandidates) {
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        extractionHints = candidate.trim();
        break;
      }
    }

    if ((proposal as any).shop_id) {
      const configQuery = (supabase.from('shop_agent_configs') as any)
        ?.select?.('extraction_hints')
        ?.eq?.('shop_id', (proposal as any).shop_id);
      if (typeof configQuery?.maybeSingle === 'function') {
        const { data: agentConfig } = await configQuery.maybeSingle();
        const configHints = agentConfig?.extraction_hints;
        if (typeof configHints === 'string' && configHints.trim().length > 0) {
          extractionHints = configHints.trim();
        } else if (extractionHints === undefined) {
          extractionHints = null;
        }
      }
    }

    // Load optional reconciliation report, paginated entries, item links, candidates, and audit history
    let report: any = null;
    let entries: any[] = [];
    let entriesPagination: {
      total: number;
      limit: number;
      offset: number;
      hasMore: boolean;
      nextOffset: number | null;
    } | null = null;
    let itemLinks: any[] = [];
    let candidates: any[] = [];
    let decisionEvents: any[] = [];
    let candidateEvents: any[] = [];

    const entriesLimit = Math.min(Math.max(options.entriesLimit ?? 200, 1), 500);
    const entriesOffset = Math.max(options.entriesOffset ?? 0, 0);

    const reportQuery = (supabase.from('reconciliation_reports') as any)
      ?.select?.('*')
      ?.eq?.('proposal_id', proposalId);
    const reportRes =
      typeof reportQuery?.maybeSingle === 'function'
        ? await reportQuery.maybeSingle()
        : null;
    if (reportRes?.error) {
      throw new Error(`Failed to load reconciliation report: ${reportRes.error.message}`);
    }
    if (reportRes?.data) {
      const rep = reportRes.data;
      report = {
        id: rep.id,
        proposalId: rep.proposal_id,
        shopId: rep.shop_id,
        agentRunId: rep.agent_run_id,
        schemaVersion: rep.schema_version,
        reportVersion: rep.report_version,
        reportDigest: rep.report_digest,
        scope: rep.scope,
        coverage: rep.coverage,
        serverCounts: rep.server_counts,
        rawReport: rep.raw_report,
        createdAt: rep.created_at,
      };

      const entriesQuery = (supabase.from('reconciliation_report_entries') as any)
        ?.select?.('*', { count: 'exact' })
        ?.eq?.('report_id', rep.id)
        ?.order?.('entry_index', { ascending: true })
        ?.range?.(entriesOffset, entriesOffset + entriesLimit - 1);
      if (entriesQuery && typeof entriesQuery.then === 'function') {
        const { data: entryRows, count: totalEntries, error: entriesErr } = await entriesQuery;
        if (entriesErr) {
          throw new Error(`Failed to load reconciliation report entries: ${entriesErr.message}`);
        }
        const total = totalEntries ?? (entryRows || []).length;
        const entryIds = (entryRows || []).map((e: any) => e.id);

        if (entryIds.length > 0) {
          const linksQuery = (supabase.from('reconciliation_entry_item_links') as any)
            ?.select?.('*')
            ?.in?.('entry_id', entryIds);
          if (linksQuery && typeof linksQuery.then === 'function') {
            const { data: linkRows, error: linksErr } = await linksQuery;
            if (linksErr) {
              throw new Error(
                `Failed to load reconciliation entry item links: ${linksErr.message}`
              );
            }
            itemLinks = linkRows || [];
          }
        }

        const linksByEntryId = new Map<string, any[]>();
        for (const lnk of itemLinks) {
          const list = linksByEntryId.get(lnk.entry_id) || [];
          list.push(lnk);
          linksByEntryId.set(lnk.entry_id, list);
        }

        // Hydrate live emerald-green baseline_data for unchanged entries referencing existingMotorcycleId
        const unchangedBikeIds = Array.from(
          new Set(
            (entryRows || [])
              .filter((e: any) => e.disposition === 'unchanged' && e.existing_motorcycle_id)
              .map((e: any) => e.existing_motorcycle_id as string)
          )
        );
        const unchangedBaselineById = new Map<string, any>();
        if (unchangedBikeIds.length > 0) {
          const unchangedBikesQuery = (supabase.from('motorcycle_rentals') as any)
            ?.select?.(`
              id,
              category_id,
              model,
              year,
              year_to,
              engine_capacity_cc,
              source_url,
              rental_rate_per_day,
              rental_rate_currency,
              brands ( name ),
              categories ( id, name ),
              rental_offers ( * ),
              rental_rate_tiers ( min_days, max_days, rate_per_day, currency ),
              motorcycle_conditions (
                condition_type_id,
                notes,
                condition_types ( id, name )
              )
            `)
            ?.in?.('id', unchangedBikeIds);
          if (unchangedBikesQuery && typeof unchangedBikesQuery.then === 'function') {
            const { data: liveUnchangedBikes, error: unchangedBikesErr } =
              await unchangedBikesQuery;
            if (unchangedBikesErr) {
              throw new Error(
                `Failed to load baseline motorcycles for unchanged entries: ${unchangedBikesErr.message}`
              );
            }
            for (const liveBike of liveUnchangedBikes || []) {
              unchangedBaselineById.set(liveBike.id, mapLiveMotorcycleToBaselineData(liveBike));
            }
          }
        }

        entries = (entryRows || []).map((e: any) => {
          const links = linksByEntryId.get(e.id) || [];
          return {
            id: e.id,
            entryIndex: e.entry_index,
            entryKey: e.entry_key,
            brand: e.brand_name,
            model: e.model_name,
            year: e.year ?? null,
            yearTo: e.year_to ?? null,
            variantLabel: e.variant_label ?? null,
            existingMotorcycleId: e.existing_motorcycle_id,
            candidateId: e.candidate_id,
            disposition: e.disposition,
            proposalItemRefs: links.map((l: any) => l.client_item_id),
            linkedProposalItemIds: links.map((l: any) => l.proposal_item_id),
            comparedAttributes: e.compared_attributes,
            issues: e.issues,
            nextAction: e.next_action,
            reason: e.reason,
            duplicateOfEntryKey: e.duplicate_of_entry_key,
            duplicateOfMotorcycleId: e.duplicate_of_motorcycle_id,
            evidence: e.evidence,
            ...(e.existing_motorcycle_id && unchangedBaselineById.has(e.existing_motorcycle_id)
              ? { baseline_data: unchangedBaselineById.get(e.existing_motorcycle_id) }
              : {}),
          };
        });

        const hasMore = entriesOffset + entries.length < total;
        entriesPagination = {
          total,
          limit: entriesLimit,
          offset: entriesOffset,
          hasMore,
          nextOffset: hasMore ? entriesOffset + entriesLimit : null,
        };
      }
    }

    if ((proposal as any).shop_id) {
      const candQuery = (supabase.from('unresolved_candidates') as any)
        ?.select?.('*')
        ?.eq?.('shop_id', (proposal as any).shop_id)
        ?.order?.('created_at', { ascending: false });
      if (candQuery && typeof candQuery.then === 'function') {
        const { data: candRows, error: candErr } = await candQuery;
        if (candErr) {
          throw new Error(`Failed to load unresolved candidates: ${candErr.message}`);
        }
        candidates = candRows || [];
      }

      const candIds = candidates.map((c: any) => c.id);
      if (candIds.length > 0) {
        const candEvQuery = (supabase.from('unresolved_candidate_events') as any)
          ?.select?.('*')
          ?.in?.('candidate_id', candIds)
          ?.order?.('created_at', { ascending: true });
        if (candEvQuery && typeof candEvQuery.then === 'function') {
          const { data: evRows, error: candEvErr } = await candEvQuery;
          if (candEvErr) {
            throw new Error(`Failed to load unresolved candidate events: ${candEvErr.message}`);
          }
          candidateEvents = evRows || [];
        }
      }
    }

    const decQuery = (supabase.from('proposal_decision_events') as any)
      ?.select?.('*')
      ?.eq?.('proposal_id', proposalId)
      ?.order?.('created_at', { ascending: true });
    if (decQuery && typeof decQuery.then === 'function') {
      const { data: decRows, error: decErr } = await decQuery;
      if (decErr) {
        throw new Error(`Failed to load proposal decision events: ${decErr.message}`);
      }
      decisionEvents = decRows || [];
    }

    const hasReconciliationMetadata =
      Boolean(report) ||
      candidates.length > 0 ||
      decisionEvents.length > 0 ||
      candidateEvents.length > 0;

    return {
      proposal: {
        ...proposal,
        shop_url: resolveProposalShopUrl((proposal as any).rental_shops),
        ...(extractionHints !== undefined ? { extraction_hints: extractionHints } : {}),
      },
      items: enrichedItems,
      ...(hasReconciliationMetadata
        ? {
            report,
            entries,
            entriesPagination,
            itemLinks,
            candidates,
            decisionEvents,
            candidateEvents,
          }
        : {}),
    };
  }

  /**
   * Agent-authenticated readback for a staged Change Proposal and its persisted Reconciliation Report.
   */
  static async getAgentProposalReadback(
    proposalId: string,
    options: { entriesLimit?: number; entriesOffset?: number } = {}
  ) {
    const detail = await ChangeProposalService.getProposalById(proposalId, {
      ...options,
      skipItemPayloadEnrichment: true,
    });
    const prop = detail.proposal as any;
    const dims = normalizeProposalStatusDimensions(prop);
    return {
      proposalId: prop.id,
      shopId: prop.shop_id,
      agentRunId: prop.agent_run_id,
      sourceUrl: prop.source_url,
      status: prop.status,
      version: dims.version,
      coverageStatus: dims.coverageStatus,
      reconciliationStatus: dims.reconciliationStatus,
      applicationStatus: dims.applicationStatus,
      summaryCounts: prop.summary_counts,
      notes: prop.notes ?? null,
      createdAt: prop.created_at,
      updatedAt: prop.updated_at,
      reviewedAt: prop.reviewed_at ?? null,
      items: detail.items.map((it: any) => ({
        id: it.id,
        clientItemId: it.client_item_id ?? null,
        entityType: it.entity_type,
        action: it.action,
        entityId: it.entity_id,
        brandName: it.brand_name,
        modelName: it.model_name,
        status: it.status,
      })),
      report: (detail as any).report ?? null,
      entries: (detail as any).entries ?? [],
      entriesPagination: (detail as any).entriesPagination ?? null,
      itemLinks: (detail as any).itemLinks ?? [],
      decisionEvents: (detail as any).decisionEvents ?? [],
      candidates: ((detail as any).candidates || []).map((c: any) => ({
        id: c.id,
        brand: c.brand_name,
        model: c.model_name,
        state: c.state,
        flaggedForReview: Boolean(c.flagged_for_review),
        currentIssues: c.current_issues,
        nextAction: c.next_action,
        version: c.version,
      })),
    };
  }

  /**
   * Acknowledges/closes a report-only Change Proposal without describing inventory as updated
   * and without resolving or deleting open Unresolved Candidates.
   */
  static async acknowledgeReportOnlyProposal(
    proposalId: string,
    options: { expectedVersion?: number; notes?: string | null; actorId?: string | null } = {}
  ) {
    const parsedExpectedVersion = validateExpectedVersion(options?.expectedVersion, {
      required: true,
    });
    const actorId = sanitizeOptionalUuid(options?.actorId);

    const supabase = getSupabaseAdmin();
    const { data: proposal, error: fetchError } = await (supabase
      .from('change_proposals') as any)
      .select('*')
      .eq('id', proposalId)
      .single();

    if (fetchError || !proposal) {
      throw new Error(`Proposal not found: ${fetchError?.message || proposalId}`);
    }

    if (proposal.application_status !== 'not_applicable') {
      throw new ProposalItemValidationError(
        `Cannot acknowledge proposal '${proposalId}' because it contains actionable items (application_status='${proposal.application_status}').`
      );
    }

    if (proposal.status === 'reviewing') {
      throw new ProposalVersionConflictError(
        `Concurrent update already in progress for proposal '${proposalId}'.`
      );
    }

    if (
      proposal.status === 'acknowledged' ||
      proposal.status === 'rejected' ||
      proposal.status === 'superseded'
    ) {
      throw new ProposalItemValidationError(
        `Proposal '${proposalId}' has already been closed with status '${proposal.status}'.`
      );
    }

    const currentVersion = proposal.version ?? 1;
    if (parsedExpectedVersion !== undefined && parsedExpectedVersion !== currentVersion) {
      throw new ProposalVersionConflictError(
        `Version conflict on proposal '${proposalId}': expected version ${parsedExpectedVersion}, found version ${currentVersion}.`
      );
    }

    const nextVersion = currentVersion + 1;
    const nowIso = new Date().toISOString();
    const { data: updatedRows, error: updateErr } = await (supabase
      .from('change_proposals') as any)
      .update({
        status: 'acknowledged',
        reviewed_at: nowIso,
        reviewed_by: actorId,
        notes: options.notes ?? proposal.notes ?? null,
        version: nextVersion,
      })
      .eq('id', proposalId)
      .eq('status', 'pending')
      .eq('version', currentVersion)
      .select('id, status, version');

    if (updateErr) {
      throw new Error(`Failed to acknowledge proposal '${proposalId}': ${updateErr.message}`);
    }
    if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
      throw new ProposalVersionConflictError(
        `Concurrent update detected while acknowledging proposal '${proposalId}'.`
      );
    }

    const decTable = supabase.from('proposal_decision_events') as any;
    if (typeof decTable?.insert === 'function') {
      const decRes = await decTable.insert({
        proposal_id: proposalId,
        shop_id: proposal.shop_id,
        decision: 'acknowledge',
        actor_id: actorId,
        proposal_version: nextVersion,
        notes: options.notes ?? null,
        metadata: {},
      });
      if (decRes?.error) {
        throw new Error(`Failed to record proposal decision event: ${decRes.error.message}`);
      }
    }

    return {
      success: true,
      status: 'acknowledged' as const,
      coverageStatus: proposal.coverage_status ?? 'unknown',
      reconciliationStatus: proposal.reconciliation_status ?? 'unknown',
      applicationStatus: 'not_applicable' as const,
      version: nextVersion,
    };
  }

  private static async throwConcurrentRejectionConflict(
    supabase: any,
    proposalId: string,
    fallbackVersion: number,
    message: string
  ): Promise<never> {
    const { data: latestRow } =
      (await (supabase.from('change_proposals') as any)
        .select('status, version')
        .eq('id', proposalId)
        .maybeSingle?.()) || { data: null };
    throw new ProposalRejectionConflictError(
      message,
      String(latestRow?.status ?? 'reviewing'),
      latestRow?.version ?? fallbackVersion
    );
  }

  /**
   * Narrow, agent-authenticated rejection-only decision path for a `pending` Change Proposal (ADR 0019 / #217).
   * Structurally incapable of approving items or mutating live catalog/shop tables.
   */
  static async rejectProposal(
    proposalId: string,
    input: {
      expectedVersion: number;
      reason: string;
    }
  ) {
    const normalizedProposalId = validateRequiredUuid(
      proposalId,
      'proposalId',
      ProposalItemValidationError
    );
    const parsedExpectedVersion = validateExpectedVersion(input?.expectedVersion, {
      required: true,
    }) as number;
    const normalizedReason = validateBoundedString(
      input?.reason,
      'reason',
      MAX_TEXT_FIELD_LENGTH,
      ProposalItemValidationError,
      false
    );

    const supabase = getSupabaseAdmin();
    const { data: proposal, error: fetchError } = await (supabase
      .from('change_proposals') as any)
      .select(
        'id, shop_id, status, coverage_status, reconciliation_status, application_status, version, agent_run_id, created_at, notes'
      )
      .eq('id', normalizedProposalId)
      .single();

    if (fetchError) {
      const code = (fetchError as any).code;
      const errMsg = String(fetchError.message || '');
      if (
        code === 'PGRST116' ||
        code === '22P02' ||
        /not found|0 rows|no rows/i.test(errMsg)
      ) {
        throw new ProposalNotFoundError(normalizedProposalId);
      }
      throw new Error(`Failed to load proposal '${normalizedProposalId}': ${errMsg}`);
    }
    if (!proposal) {
      throw new ProposalNotFoundError(normalizedProposalId);
    }

    const currentStatus = String(proposal.status);
    const currentVersion = proposal.version ?? 1;

    if (currentStatus !== 'pending') {
      throw new ProposalRejectionConflictError(
        `Cannot reject proposal '${normalizedProposalId}' because its current status is '${currentStatus}' (only 'pending' proposals can be rejected).`,
        currentStatus,
        currentVersion
      );
    }

    if (parsedExpectedVersion !== currentVersion) {
      throw new ProposalRejectionConflictError(
        `Version conflict on proposal '${normalizedProposalId}': expected version ${parsedExpectedVersion}, found version ${currentVersion}.`,
        currentStatus,
        currentVersion
      );
    }

    const { data: allItems, error: itemsError } = await supabase
      .from('change_proposal_items')
      .select('id, entity_type, action, status')
      .eq('proposal_id', normalizedProposalId);

    if (itemsError || !allItems) {
      throw new Error(
        `Failed to load items for proposal '${normalizedProposalId}': ${itemsError?.message}`
      );
    }

    // Atomically claim 'pending' -> 'reviewing' via CAS so concurrent apply/acknowledge/reject cannot race
    const { data: claimedRows, error: claimErr } = await (supabase
      .from('change_proposals') as any)
      .update({ status: 'reviewing' })
      .eq('id', normalizedProposalId)
      .eq('status', 'pending')
      .eq('version', currentVersion)
      .select('id');

    if (claimErr) {
      throw new Error(
        `Failed to claim proposal '${normalizedProposalId}' for rejection: ${claimErr.message}`
      );
    }
    if (!Array.isArray(claimedRows) || claimedRows.length === 0) {
      await ChangeProposalService.throwConcurrentRejectionConflict(
        supabase,
        normalizedProposalId,
        currentVersion,
        `Concurrent modification detected while rejecting proposal '${normalizedProposalId}'.`
      );
    }

    const isReportOnly =
      proposal.application_status === 'not_applicable' || allItems.length === 0;
    const isReconciliationProposal = Boolean(
      proposal.reconciliation_status && proposal.reconciliation_status !== 'unknown'
    );
    const pendingMutableItems = allItems.filter(
      (i: any) => isActionableProposalAction(i.action) && (!i.status || i.status === 'pending')
    );
    const previousItemStatuses = pendingMutableItems.map((i: any) => ({
      id: i.id as string,
      status: (i.status ?? 'pending') as string,
    }));
    const revertedCandidatesSnapshot: Array<{
      id: string;
      linkedProposalItemId: string | null;
      revertedVersion: number;
      currentIssues: unknown;
      latestEvidence: unknown;
    }> = [];
    const nextVersion = currentVersion + 1;
    let proposalFinalized = false;

    try {
      const nextApplicationStatus: ApplicationStatus = isReportOnly
        ? 'not_applicable'
        : 'rejected';
      const nextReconciliationStatus: ReconciliationStatus | undefined = isReconciliationProposal
        ? await computeShopProposalReconciliationStatus(supabase, proposal, {
            hasRejectedMutableItems: pendingMutableItems.length > 0,
          })
        : undefined;

      const nowIso = new Date().toISOString();

      // Finalize proposal CAS BEFORE mutating items/candidates so a concurrent CAS loss never mutates child rows
      const finalizeRes = await (supabase.from('change_proposals') as any)
        .update({
          status: 'rejected',
          application_status: nextApplicationStatus,
          ...(nextReconciliationStatus !== undefined
            ? { reconciliation_status: nextReconciliationStatus }
            : {}),
          reviewed_at: nowIso,
          reviewed_by: null,
          notes: normalizedReason,
          version: nextVersion,
        })
        .eq('id', normalizedProposalId)
        .eq('status', 'reviewing')
        .eq('version', currentVersion)
        .select('id');

      if (finalizeRes?.error) {
        throw new Error(
          `Failed to finalize proposal rejection: ${finalizeRes.error.message}`
        );
      }
      if (!Array.isArray(finalizeRes?.data) || finalizeRes.data.length === 0) {
        await ChangeProposalService.throwConcurrentRejectionConflict(
          supabase,
          normalizedProposalId,
          currentVersion,
          `Concurrent modification detected while finalizing rejection for proposal '${normalizedProposalId}'.`
        );
      }
      proposalFinalized = true;

      if (pendingMutableItems.length > 0) {
        const updItemsRes = await (supabase.from('change_proposal_items') as any)
          .update({ status: 'rejected' })
          .in(
            'id',
            pendingMutableItems.map((i: any) => i.id)
          );
        if (updItemsRes?.error) {
          throw new Error(
            `Failed to mark proposal items rejected: ${updItemsRes.error.message}`
          );
        }
      }

      const candTable = supabase.from('unresolved_candidates') as any;
      if (typeof candTable?.select === 'function' && typeof candTable?.update === 'function') {
        const rejectedItemIds = new Set<string>(pendingMutableItems.map((i: any) => i.id));
        const fallbackItemIdByCandidateId =
          isReconciliationProposal && rejectedItemIds.size > 0
            ? await loadFallbackCandidateItemMap(supabase, normalizedProposalId)
            : new Map<string, string>();

        const candRes =
          (await candTable.select('*')?.eq?.('shop_id', proposal.shop_id)) || {
            data: [],
            error: null,
          };
        if (candRes?.error) {
          throw new Error(`Failed to load unresolved candidates: ${candRes.error.message}`);
        }

        for (const cand of candRes?.data || []) {
          const effectiveLinkedItemId =
            cand.linked_proposal_item_id ?? fallbackItemIdByCandidateId.get(cand.id) ?? null;
          if (
            cand.state === 'ready_for_proposal' &&
            ((effectiveLinkedItemId && rejectedItemIds.has(effectiveLinkedItemId)) ||
              cand.latest_proposal_id === normalizedProposalId)
          ) {
            const prevLinkedItemId = cand.linked_proposal_item_id ?? null;
            const { reverted, revertedVersion } = await revertReadyCandidateOnRejection({
              supabase,
              candidate: cand,
              proposal: {
                id: normalizedProposalId,
                shopId: proposal.shop_id,
                agentRunId: proposal.agent_run_id ?? null,
              },
              actor: {
                type: 'agent',
                id: null,
              },
              reason: normalizedReason,
            });
            if (reverted) {
              revertedCandidatesSnapshot.push({
                id: cand.id,
                linkedProposalItemId: prevLinkedItemId,
                revertedVersion,
                currentIssues: cand.current_issues ?? null,
                latestEvidence: cand.latest_evidence ?? null,
              });
            }
          }
        }
      }

      const decTable = supabase.from('proposal_decision_events') as any;
      if (typeof decTable?.insert === 'function') {
        const decRes = await decTable.insert({
          proposal_id: normalizedProposalId,
          shop_id: proposal.shop_id,
          decision: 'reject',
          actor_id: null,
          proposal_version: nextVersion,
          notes: normalizedReason,
          metadata: {
            actorType: 'agent',
            authMethod: 'agent_api_key',
            rejectedItemCount: pendingMutableItems.length,
          },
        });
        if (decRes?.error) {
          throw new Error(`Failed to record proposal decision event: ${decRes.error.message}`);
        }
      }

      return {
        success: true as const,
        proposalId: normalizedProposalId,
        status: 'rejected' as const,
        version: nextVersion,
        coverageStatus: (proposal.coverage_status ?? 'unknown') as CoverageStatus,
        reconciliationStatus: (nextReconciliationStatus ??
          proposal.reconciliation_status ??
          'unknown') as ReconciliationStatus,
        applicationStatus: nextApplicationStatus,
        rejectedItemCount: pendingMutableItems.length,
        reviewedAt: nowIso,
        notes: normalizedReason,
      };
    } catch (rejectErr) {
      if (!(rejectErr instanceof ProposalRejectionConflictError)) {
        // Best-effort CAS rollback using strictly append-only audit events (ADR 0017)
        try {
          const candTable = supabase.from('unresolved_candidates') as any;
          const candEventsTable = supabase.from('unresolved_candidate_events') as any;
          for (const snap of revertedCandidatesSnapshot) {
            if (typeof candTable?.update === 'function') {
              const candRbRes = await candTable
                .update({
                  state: 'ready_for_proposal',
                  linked_proposal_item_id: snap.linkedProposalItemId,
                  version: snap.revertedVersion + 1,
                })
                .eq('id', snap.id)
                .eq('state', 'open')
                .eq('version', snap.revertedVersion)
                .select('id');
              if (
                Array.isArray(candRbRes?.data) &&
                candRbRes.data.length > 0 &&
                typeof candEventsTable?.insert === 'function'
              ) {
                await candEventsTable.insert({
                  candidate_id: snap.id,
                  shop_id: proposal.shop_id,
                  event_type: 'rejection_rollback',
                  actor_type: 'system',
                  actor_id: null,
                  agent_run_id: proposal.agent_run_id ?? null,
                  proposal_id: normalizedProposalId,
                  previous_state: 'open',
                  new_state: 'ready_for_proposal',
                  reason: 'Rolled back incomplete proposal rejection',
                  issues_snapshot: snap.currentIssues,
                  evidence_snapshot: snap.latestEvidence,
                });
              }
            }
          }
          for (const prev of previousItemStatuses) {
            await (supabase.from('change_proposal_items') as any)
              .update({ status: prev.status })
              .eq('id', prev.id)
              .eq('status', 'rejected');
          }
          await (supabase.from('change_proposals') as any)
            .update({
              status: 'pending',
              application_status: proposal.application_status ?? 'pending',
              reconciliation_status: proposal.reconciliation_status ?? 'unknown',
              reviewed_at: null,
              reviewed_by: null,
              notes: proposal.notes ?? null,
              version: currentVersion,
            })
            .eq('id', normalizedProposalId)
            .eq('status', proposalFinalized ? 'rejected' : 'reviewing')
            .eq('version', proposalFinalized ? nextVersion : currentVersion);
        } catch (rollbackErr) {
          console.error('Error rolling back failed proposal rejection:', rollbackErr);
        }
      }
      throw rejectErr;
    }
  }

  /**
   * Approves and applies all pending actionable mutation items on a pending proposal.
   */
  static async applyAll(
    proposalId: string,
    options: { expectedVersion?: number; actorId?: string | null; notes?: string | null } = {}
  ) {
    return ChangeProposalService.executeApply(proposalId, { approveAll: true }, options);
  }

  /**
   * Applies approved mutation items to live database records.
   * Enforces geodata immutability, apply-time revalidation (ownership, pricing, concurrency),
   * unresolved candidate transitions, and soft-delisting.
   */
  static async apply(
    proposalId: string,
    approvedItemIds: string[],
    options: { expectedVersion?: number; actorId?: string | null; requirePendingApplication?: boolean; notes?: string | null } = {}
  ) {
    return ChangeProposalService.executeApply(
      proposalId,
      { approveAll: false, approvedItemIds },
      options
    );
  }

  private static async executeApply(
    proposalId: string,
    selection: { approveAll: true } | { approveAll: false; approvedItemIds: string[] },
    options: { expectedVersion?: number; actorId?: string | null; requirePendingApplication?: boolean; notes?: string | null } = {}
  ) {
    const supabase = getSupabaseAdmin();
    const actorId = sanitizeOptionalUuid(options?.actorId);

    // 1. Fetch proposal
    const { data: proposal, error: propError } = await (supabase
      .from('change_proposals') as any)
      .select(
        'id, shop_id, status, coverage_status, reconciliation_status, application_status, version, agent_run_id, created_at'
      )
      .eq('id', proposalId)
      .single();

    if (propError || !proposal) {
      throw new Error(`Proposal not found: ${propError?.message || proposalId}`);
    }

    if (proposal.status === 'reviewing') {
      throw new ProposalVersionConflictError(
        `Concurrent apply or review already in progress for proposal '${proposalId}'.`
      );
    }

    if (
      proposal.status === 'applied' ||
      proposal.status === 'partially_applied' ||
      proposal.status === 'rejected' ||
      proposal.status === 'acknowledged' ||
      proposal.status === 'superseded'
    ) {
      throw new ProposalItemValidationError(
        `Cannot apply proposal with status '${proposal.status}'`
      );
    }

    const isReconciliationProposal = Boolean(
      proposal.reconciliation_status && proposal.reconciliation_status !== 'unknown'
    );
    const parsedExpectedVersion = validateExpectedVersion(options?.expectedVersion, {
      required: isReconciliationProposal,
    });

    const currentVersion = proposal.version ?? 1;
    if (parsedExpectedVersion !== undefined && parsedExpectedVersion !== currentVersion) {
      throw new ProposalVersionConflictError(
        `Version conflict on proposal '${proposalId}': expected version ${parsedExpectedVersion}, found version ${currentVersion}.`
      );
    }

    // 2. Fetch all items for this proposal
    const { data: allItems, error: itemsError } = await supabase
      .from('change_proposal_items')
      .select('*')
      .eq('proposal_id', proposalId);

    if (itemsError || !allItems) {
      throw new Error(`Failed to load items: ${itemsError?.message}`);
    }

    const isReportOnly =
      proposal.application_status === 'not_applicable' || allItems.length === 0;

    // Partition actionable mutation items from unchanged informational items
    const mutableItems = allItems.filter((i) => isActionableProposalAction(i.action));
    const previouslyAppliedItems = mutableItems.filter((i) => i.status === 'applied');
    const pendingMutableItems = mutableItems.filter(
      (i) => !i.status || i.status === 'pending'
    );

    if (isReportOnly && (selection.approveAll || selection.approvedItemIds.length > 0)) {
      throw new ProposalItemValidationError(
        `Cannot approve items on report-only proposal '${proposalId}'; use action='acknowledge' instead.`
      );
    }

    let approvedSet: Set<string>;
    if (selection.approveAll) {
      if (pendingMutableItems.length === 0) {
        throw new ProposalItemValidationError(
          `Proposal '${proposalId}' has no pending actionable changes to apply.`
        );
      }
      approvedSet = new Set(pendingMutableItems.map((i) => i.id));
    } else {
      approvedSet = new Set(selection.approvedItemIds);
    }

    const approvedItems = pendingMutableItems.filter((i) => approvedSet.has(i.id));

    // MCP approvals are bound to a complete, explicitly reviewed snapshot.
    if (options.requirePendingApplication && (
      proposal.status !== 'pending' || proposal.application_status !== 'pending' ||
      typeof proposal.version !== 'number' || parsedExpectedVersion === undefined ||
      selection.approveAll || !approvedSet.size || approvedSet.size !== selection.approvedItemIds.length ||
      approvedItems.length !== approvedSet.size || approvedItems.length !== mutableItems.length ||
      mutableItems.some(item => item.status !== 'pending')
    )) {
      throw new ProposalVersionConflictError('Reviewed proposal or item selection is no longer pending.');
    }

    // 3. Revalidate geodata immutability, ownership, pricing, motorcycle categories, motorcycle conditions, and before-state freshness across all approved items
    const hasApprovedBikeCategories = approvedItems.some(
      (i) =>
        i.entity_type === 'motorcycle' &&
        (i.action === 'add' ||
          (i.action === 'update' && hasExplicitCategoryField(i.proposed_data)))
    );
    const categoryCatalog: CategoryCatalog = hasApprovedBikeCategories
      ? await loadCategoryCatalog(supabase, approvedItems)
      : { byId: new Map(), loadedFromDb: false };
    const validatedCategoryByItemId = new Map<string, string>();

    const hasApprovedBikeConditions = approvedItems.some(
      (i) =>
        i.entity_type === 'motorcycle' &&
        ((i.proposed_data as any)?.conditions !== undefined ||
          (isReconciliationProposal && Array.isArray((i.original_data as any)?.conditions)))
    );
    const conditionCatalog: ConditionTypeCatalog = hasApprovedBikeConditions
      ? await loadConditionTypeCatalog(supabase, approvedItems)
      : { byId: new Map(), byName: new Map() };

    const validatedConditionsByItemId = new Map<
      string,
      MotorcycleConditionProposalEntry[] | undefined
    >();
    const validatedOffersByItemId = new Map<string, NormalizedRentalOffer[]>();
    const priceOnRequestItemIds = new Set<string>();
    const liveBikeSnapshotByItemId = new Map<
      string,
      {
        liveBike: any;
        liveOffers: NormalizedRentalOffer[];
        canonicalLiveOffers: NormalizedRentalOffer[];
        hasCanonicalLiveOffers: boolean;
      }
    >();
    const liveConditionSnapshotByItemId = new Map<
      string,
      Array<{ motorcycle_id: string; condition_type_id: string; notes: string | null }>
    >();

    for (const item of approvedItems) {
      validateGeodataImmutability(item.proposed_data as any);
      if (
        item.entity_type === 'rental_shop' &&
        item.entity_id &&
        item.entity_id !== proposal.shop_id
      ) {
        throw new ProposalItemValidationError(
          `Item '${item.id}' (${item.entity_id}): cross-shop rental_shop entity_id does not match proposal shop '${proposal.shop_id}'.`
        );
      }
      if (item.entity_type === 'tour') {
        const itemLabel = `'${item.id}'${item.entity_id ? ` (${item.entity_id})` : ''}`;
        if ((item.action === 'update' || item.action === 'delist') && !item.entity_id) {
          throw new ProposalItemValidationError(
            `Item ${itemLabel}: action '${item.action}' requires a target tour entity_id.`
          );
        }
        const normalizedTour = normalizeTourProposalPayload(
          (item.proposed_data as Record<string, any>) || {},
          item.action as ProposalAction,
          itemLabel,
          proposal.shop_id
        );
        await validateTourItemsForShop(supabase, proposal.shop_id, [
          {
            action: item.action as ProposalAction,
            entity_id: item.entity_id ?? null,
            proposed_data: normalizedTour,
          },
        ]);
      }
      if (item.entity_type === 'motorcycle') {
        const itemLabel = `'${item.id}'${item.entity_id ? ` (${item.entity_id})` : ''}`;
        const rawProposed = (item.proposed_data as Record<string, any>) || {};

        if ((item.action === 'update' || item.action === 'delist') && !item.entity_id) {
          throw new ProposalItemValidationError(
            `Item ${itemLabel}: action '${item.action}' requires a target motorcycle entity_id.`
          );
        }

        // Positive pricing, offer & tier syntax revalidation on add / update (plus verified price_on_request on add)
        if (item.action === 'add' || item.action === 'update') {
          if (
            isReconciliationProposal ||
            rawProposed.offers !== undefined ||
            rawProposed.pricingMode !== undefined ||
            rawProposed.pricing_mode !== undefined ||
            rawProposed.priceOnRequest !== undefined ||
            rawProposed.price_on_request !== undefined
          ) {
            const normalizedPricing = validateAndNormalizeProposalMotorcyclePricing(rawProposed, {
              itemLabel,
              required: item.action === 'add',
              allowPriceOnRequest:
                isReconciliationProposal && (item.action === 'add' || item.action === 'update'),
              action: item.action,
              validationErrorCtor: ProposalItemValidationError,
            });
            if (isPriceOnRequestProposalData(normalizedPricing)) {
              priceOnRequestItemIds.add(item.id);
            } else if (Array.isArray(normalizedPricing.offers)) {
              validatedOffersByItemId.set(item.id, normalizedPricing.offers);
            }
          } else if (Array.isArray(rawProposed.rates)) {
            for (let tIdx = 0; tIdx < rawProposed.rates.length; tIdx++) {
              const r = rawProposed.rates[tIdx];
              const rawRate = r?.ratePerDay ?? r?.dailyRate ?? r?.rate_per_day ?? r?.daily_rate;
              const rateNum = Number(rawRate);
              if (!Number.isFinite(rateNum) || rateNum <= 0) {
                throw new ProposalItemValidationError(
                  `Item ${itemLabel}: rate tier[${tIdx}].ratePerDay must be a positive number (> 0).`
                );
              }
            }
          }
        }

        // Live shop_id ownership & before-state concurrency revalidation on update / delist
        let liveBike: any = null;
        let liveOffers: NormalizedRentalOffer[] = [];
        if ((item.action === 'update' || item.action === 'delist') && item.entity_id) {
          const mrTable = supabase.from('motorcycle_rentals') as any;
          const mrChain = mrTable
            ?.select?.(
              'id, shop_id, brand_id, category_id, model, year, year_to, engine_capacity_cc, availability_status, rental_rate_per_day, rental_rate_currency, source_url, specifications_details, brands ( name ), rental_offers ( * ), rental_rate_tiers ( min_days, max_days, rate_per_day, currency )'
            )
            ?.eq?.('id', item.entity_id);

          if (typeof mrChain?.maybeSingle === 'function') {
            const liveRentalRes = (await mrChain.maybeSingle()) || { data: null, error: null };
            if (liveRentalRes?.error) {
              throw new Error(
                `Failed to read existing motorcycle '${item.entity_id}': ${liveRentalRes.error.message}`
              );
            }
            liveBike = liveRentalRes?.data ?? null;
            if (!liveBike) {
              if (isReconciliationProposal) {
                throw new ProposalItemValidationError(
                  `Item ${itemLabel}: motorcycle '${item.entity_id}' does not exist.`
                );
              }
            } else if (
              liveBike.shop_id !== undefined &&
              liveBike.shop_id !== null &&
              liveBike.shop_id !== proposal.shop_id
            ) {
              throw new ProposalItemValidationError(
                `Item ${itemLabel}: cross-shop motorcycle '${item.entity_id}' does not belong to shop '${proposal.shop_id}'.`
              );
            } else {
              liveOffers = hydrateBaselineOffersAndRates(liveBike).offers;
              const canonicalLiveOffers = hydrateRentalOffersFromRows(liveBike.rental_offers);
              const hasCanonicalLiveOffers =
                Array.isArray(liveBike.rental_offers) && liveBike.rental_offers.length > 0;
              liveBikeSnapshotByItemId.set(item.id, {
                liveBike: structuredClone(liveBike),
                liveOffers: structuredClone(liveOffers),
                canonicalLiveOffers: structuredClone(canonicalLiveOffers),
                hasCanonicalLiveOffers,
              });
            }
          }
        }

        if (
          item.action === 'update' &&
          liveBike &&
          rawProposed.offers === undefined &&
          Array.isArray(rawProposed.rates) &&
          hasStrictNonDailyOrExtensionOffers(liveOffers)
        ) {
          throw new RentalOfferConflictError(
            `Cannot apply legacy rates-only update to motorcycle '${item.entity_id}' because it currently holds non-daily, calendar-restricted, or extension rental offers.`
          );
        }

        if (
          item.action === 'add' ||
          (item.action === 'update' && hasExplicitCategoryField(item.proposed_data))
        ) {
          const extractedProposedCategory = extractAndValidateCategorySyntax(item.proposed_data, {
            itemLabel,
            fieldName: 'categoryId',
            required: item.action === 'add',
            allowNull: false,
          });

          if (extractedProposedCategory.provided && extractedProposedCategory.normalizedId) {
            const matchedCat = categoryCatalog.byId.get(
              extractedProposedCategory.normalizedId.toLowerCase()
            );
            if (!matchedCat) {
              throw new ProposalItemValidationError(
                `Item ${itemLabel} (field 'categoryId'): unknown categoryId '${extractedProposedCategory.normalizedId}' (not found in categories catalog).`
              );
            }
            validatedCategoryByItemId.set(item.id, matchedCat.id);
          }

          if (
            item.action === 'update' &&
            item.entity_id &&
            extractedProposedCategory.provided &&
            extractedProposedCategory.normalizedId
          ) {
            const origBike = (item.original_data as Record<string, any>) || {};
            if (hasExplicitCategoryField(origBike) && liveBike && 'category_id' in liveBike) {
              assertFreshMotorcycleCategory(origBike, liveBike, itemLabel, item.entity_id);
            }
          }
        } else if (
          isReconciliationProposal &&
          item.action === 'update' &&
          item.entity_id &&
          liveBike &&
          'category_id' in liveBike &&
          hasExplicitCategoryField(item.original_data)
        ) {
          assertFreshMotorcycleCategory(
            item.original_data as Record<string, any>,
            liveBike,
            itemLabel,
            item.entity_id
          );
        }

        // Scalar spec & rate-tier concurrency check against live DB state on update
        if (
          item.action === 'update' &&
          item.entity_id &&
          liveBike &&
          item.original_data &&
          typeof item.original_data === 'object' &&
          !Array.isArray(item.original_data)
        ) {
          const origBike = item.original_data as Record<string, any>;
          const hasOrigYear =
            Object.prototype.hasOwnProperty.call(origBike, 'year') && origBike.year !== undefined;
          const origYearToRaw =
            origBike.year_to !== undefined ? origBike.year_to : origBike.yearTo;
          const hasOrigYearTo = origYearToRaw !== undefined;
          if (hasOrigYear || hasOrigYearTo) {
            const normalizedOrigYears = normalizeMotorcycleYearRange(origBike);
            if (hasOrigYear && liveBike.year !== undefined) {
              const expectedYear = normalizedOrigYears.year ?? null;
              const liveYear = liveBike.year ?? null;
              if (expectedYear !== liveYear) {
                throw new StaleMotorcycleStateError(
                  `Stale motorcycle state for '${item.entity_id}': live year (${String(
                    liveYear
                  )}) diverged from original_data.year (${String(expectedYear)}).`
                );
              }
            }

            if (hasOrigYearTo && liveBike.year_to !== undefined) {
              const expectedYearTo = normalizedOrigYears.year_to ?? null;
              const liveYearTo = liveBike.year_to ?? null;
              if (expectedYearTo !== liveYearTo) {
                throw new StaleMotorcycleStateError(
                  `Stale motorcycle state for '${item.entity_id}': live year_to (${String(
                    liveYearTo
                  )}) diverged from original_data.year_to (${String(expectedYearTo)}).`
                );
              }
            }
          }

          const origCc =
            origBike.engineCapacityCc !== undefined
              ? origBike.engineCapacityCc
              : origBike.engine_capacity_cc;
          if (origCc !== undefined && liveBike.engine_capacity_cc !== undefined) {
            const expectedCc = origCc ?? null;
            const liveCc = liveBike.engine_capacity_cc ?? null;
            if (expectedCc !== liveCc) {
              throw new StaleMotorcycleStateError(
                `Stale motorcycle state for '${item.entity_id}': live engine_capacity_cc (${String(
                  liveCc
                )}) diverged from original_data.engineCapacityCc (${String(expectedCc)}).`
              );
            }
          }

          const origModel =
            origBike.model ?? origBike.modelName ?? origBike.model_name;
          if (origModel !== undefined && liveBike.model !== undefined) {
            if (String(origModel ?? '').trim() !== String(liveBike.model ?? '').trim()) {
              throw new StaleMotorcycleStateError(
                `Stale motorcycle state for '${item.entity_id}': live model ('${String(
                  liveBike.model
                )}') diverged from original_data.model ('${String(origModel)}').`
              );
            }
          }

          const origBrand =
            origBike.brand ?? origBike.brandName ?? origBike.brand_name;
          if (origBrand !== undefined && 'brands' in liveBike) {
            const liveBrandName = liveBike.brands?.name ?? null;
            if (
              String(origBrand ?? '').trim().toLowerCase() !==
              String(liveBrandName ?? '').trim().toLowerCase()
            ) {
              throw new StaleMotorcycleStateError(
                `Stale motorcycle state for '${item.entity_id}': live brand ('${String(
                  liveBrandName
                )}') diverged from original_data.brand ('${String(origBrand)}').`
              );
            }
          }

          if (
            item.action === 'update' &&
            priceOnRequestItemIds.has(item.id) &&
            !hasAnyLiveMotorcyclePricing(liveBike, liveOffers)
          ) {
            throw new StaleMotorcycleStateError(
              `Stale motorcycle pricing for '${item.entity_id}': listing already has no published offers, legacy tiers, or daily price to remove.`
            );
          }

          if (
            origBike.rental_rate_per_day !== undefined &&
            liveBike.rental_rate_per_day !== undefined
          ) {
            const expectedDaily =
              origBike.rental_rate_per_day === null ? null : Number(origBike.rental_rate_per_day);
            const liveDaily =
              liveBike.rental_rate_per_day === null ? null : Number(liveBike.rental_rate_per_day);
            if (expectedDaily !== liveDaily) {
              throw new StaleMotorcycleStateError(
                `Stale motorcycle daily rate for '${item.entity_id}': live rental_rate_per_day (${String(
                  liveDaily
                )}) diverged from original_data.rental_rate_per_day (${String(expectedDaily)}).`
              );
            }
          }

          if (Array.isArray(origBike.offers)) {
            if (!areOfferStatesEqual(origBike.offers, liveOffers)) {
              throw new StaleMotorcycleStateError(
                `Stale motorcycle offers for '${item.entity_id}': live rental_offers diverged from original_data.offers.`
              );
            }
            if (
              rawProposed.offers === undefined &&
              Array.isArray(origBike.rates) &&
              Array.isArray(liveBike.rental_rate_tiers) &&
              !areRateTierStatesEqual(
                origBike.rates,
                liveBike.rental_rate_tiers,
                origBike.currency
              )
            ) {
              throw new StaleMotorcycleStateError(
                `Stale motorcycle rates for '${item.entity_id}': live rental_rate_tiers diverged from original_data.rates.`
              );
            }
          } else if (Array.isArray(origBike.rates)) {
            if (
              Array.isArray(liveBike.rental_rate_tiers) &&
              !areRateTierStatesEqual(
                origBike.rates,
                liveBike.rental_rate_tiers,
                origBike.currency
              )
            ) {
              throw new StaleMotorcycleStateError(
                `Stale motorcycle rates for '${item.entity_id}': live rental_rate_tiers diverged from original_data.rates.`
              );
            }
            if (hasStrictNonDailyOrExtensionOffers(liveOffers)) {
              throw new StaleMotorcycleStateError(
                `Stale motorcycle offers for '${item.entity_id}': concurrent non-daily, calendar-restricted, or extension rental_offers added since proposal staging.`
              );
            }
          }
        }

        const rawConditions = (item.proposed_data as any)?.conditions;
        if (rawConditions !== undefined) {
          const validated = normalizeAndValidateMotorcycleConditions(
            rawConditions,
            conditionCatalog,
            true
          );
          validatedConditionsByItemId.set(item.id, validated);

          if (item.action === 'update' && item.entity_id) {
            const origBike = (item.original_data as Record<string, any>) || {};
            const mcTable = supabase.from('motorcycle_conditions') as any;
            const condSelectRes = mcTable?.select
              ? await mcTable
                  .select('motorcycle_id, condition_type_id, notes')
                  .eq('motorcycle_id', item.entity_id)
              : { data: [], error: null };

            if (condSelectRes?.error) {
              throw new Error(
                `Failed to read existing motorcycle conditions: ${condSelectRes.error.message}`
              );
            }

            const snapshot = (condSelectRes?.data || []).map((r: any) => ({
              motorcycle_id: item.entity_id as string,
              condition_type_id: r.condition_type_id,
              notes: r.notes ?? null,
            }));
            liveConditionSnapshotByItemId.set(item.id, snapshot);

            if (
              Array.isArray(origBike.conditions) &&
              !areConditionStatesEqual(origBike.conditions, snapshot, conditionCatalog)
            ) {
              throw new StaleConditionStateError(
                `Stale motorcycle conditions for motorcycle '${item.entity_id}': live database state diverged from proposal original_data.conditions.`
              );
            }
          }
        } else if (
          isReconciliationProposal &&
          item.action === 'update' &&
          item.entity_id &&
          Array.isArray((item.original_data as any)?.conditions)
        ) {
          const origBike = item.original_data as Record<string, any>;
          const mcTable = supabase.from('motorcycle_conditions') as any;
          const condSelectRes =
            typeof mcTable?.select === 'function'
              ? await mcTable
                  .select('motorcycle_id, condition_type_id, notes')
                  .eq('motorcycle_id', item.entity_id)
              : { data: [], error: null };

          if (condSelectRes?.error) {
            throw new Error(
              `Failed to read existing motorcycle conditions: ${condSelectRes.error.message}`
            );
          }

          const snapshot = (condSelectRes?.data || []).map((r: any) => ({
            motorcycle_id: item.entity_id as string,
            condition_type_id: r.condition_type_id,
            notes: r.notes ?? null,
          }));

          if (!areConditionStatesEqual(origBike.conditions, snapshot, conditionCatalog)) {
            throw new StaleConditionStateError(
              `Stale motorcycle conditions for motorcycle '${item.entity_id}': live database state diverged from proposal original_data.conditions.`
            );
          }
        }
      }
    }

    // Atomically claim versioned proposals ('pending' -> 'reviewing') before mutating live inventory
    const usesVersionedCas = typeof proposal.version === 'number';
    if (usesVersionedCas) {
      const claim = (supabase
        .from('change_proposals') as any)
        .update({ status: 'reviewing' })
        .eq('id', proposalId)
        .eq('status', 'pending')
        .eq('version', currentVersion);
      // A competing failed apply may release the lock without incrementing version.
      if (options.requirePendingApplication) claim.eq('application_status', 'pending');
      const { data: claimedRows, error: claimErr } = await claim.select('id');
      if (claimErr) {
        throw new Error(`Failed to claim proposal '${proposalId}' for apply: ${claimErr.message}`);
      }
      if (!Array.isArray(claimedRows) || claimedRows.length === 0) {
        throw new ProposalVersionConflictError(
          `Concurrent modification or apply already in progress for proposal '${proposalId}'.`
        );
      }
    }

    let appliedCount = 0;
    const brandCache = new Map<string, Promise<string | null>>();
    const createdBikeIdByItemId = new Map<string, string>();
    const completedItemCompensations: Array<() => Promise<void>> = [];

    // 4. Apply each approved pending item in bounded concurrent batches
    const applySingleItem = async (item: (typeof approvedItems)[number]) => {
      const proposed = (item.proposed_data as Record<string, any>) || {};
      let itemCompensation: (() => Promise<void>) | null = null;

      if (item.entity_type === 'motorcycle') {
        const normalizedBike = normalizeProposedMotorcycle(proposed);
        const validatedCategoryId = validatedCategoryByItemId.get(item.id);
        const normalizedConditions = validatedConditionsByItemId.get(item.id);
        const isPriceOnRequest = priceOnRequestItemIds.has(item.id);
        const validatedOffers = isPriceOnRequest ? undefined : validatedOffersByItemId.get(item.id);
        const offersProjection = validatedOffers
          ? projectOffersToLegacyDaily(validatedOffers)
          : null;
        const primaryTier = isPriceOnRequest ? undefined : normalizedBike.rates?.[0];
        const primaryRate = isPriceOnRequest
          ? null
          : offersProjection
          ? offersProjection.summaryRatePerDay
          : primaryTier?.ratePerDay !== undefined && !isNaN(Number(primaryTier.ratePerDay))
          ? Number(primaryTier.ratePerDay)
          : null;
        const primaryCurrency = isPriceOnRequest
          ? null
          : offersProjection
          ? offersProjection.summaryCurrency
          : proposed?.currency || primaryTier?.currency;
        const hasOffersRpc = typeof (supabase as any).rpc === 'function';

        const cleanupInsertedBike = async (bikeId: string) => {
          try {
            await (supabase.from('motorcycle_conditions') as any)
              ?.delete?.()
              ?.eq?.('motorcycle_id', bikeId);
          } catch {
            // Best-effort cleanup
          }
          try {
            await (supabase.from('rental_offers') as any)?.delete?.()?.eq?.('motorcycle_id', bikeId);
          } catch {
            // Best-effort cleanup
          }
          try {
            await (supabase.from('rental_rate_tiers') as any)
              ?.delete?.()
              ?.eq?.('motorcycle_id', bikeId);
          } catch {
            // Best-effort cleanup
          }
          try {
            await (supabase.from('motorcycle_rentals') as any)?.delete?.()?.eq?.('id', bikeId);
          } catch {
            // Best-effort cleanup
          }
        };

        if (item.action === 'add') {
          const brandId = await resolveOrCreateBrandId(
            supabase,
            item.brand_name || normalizedBike.brand || 'Generic',
            brandCache
          );

          const { data: newBike, error: bikeError } = await (supabase
            .from('motorcycle_rentals') as any)
            .insert({
              shop_id: proposal.shop_id,
              brand_id: brandId,
              category_id: validatedCategoryId,
              model: item.model_name || normalizedBike.modelName || 'Motorcycle',
              year: normalizedBike.year ?? null,
              year_to: normalizedBike.year_to ?? null,
              engine_capacity_cc: normalizedBike.engineCapacityCc ?? null,
              availability_status: 'available',
              rental_rate_per_day: isPriceOnRequest ? null : primaryRate,
              rental_rate_currency: isPriceOnRequest ? null : primaryCurrency || 'THB',
              source_url: normalizedBike.sourceUrl || null,
            })
            .select('id')
            .single();

          if (bikeError) {
            console.error('Error inserting motorcycle:', bikeError);
            throw new Error(`Failed to insert motorcycle: ${bikeError.message}`);
          }

          if (newBike && !isPriceOnRequest) {
            await persistMotorcyclePricingOnApply({
              supabase,
              motorcycleId: newBike.id,
              validatedOffers,
              legacyRates: normalizedBike.rates,
              fallbackCurrency: proposed.currency || 'THB',
              hasOffersRpc,
              onFailureRollback: () => cleanupInsertedBike(newBike.id),
            });
          }

          if (newBike && normalizedConditions && normalizedConditions.length > 0) {
            const mcTable = supabase.from('motorcycle_conditions') as any;
            const addCondErr = await insertMotorcycleConditions(
              mcTable,
              newBike.id,
              normalizedConditions
            );
            if (addCondErr) {
              await cleanupInsertedBike(newBike.id);
              throw new Error(
                `Failed to persist motorcycle conditions: ${
                  addCondErr.message || String(addCondErr)
                }`
              );
            }
          }

          if (newBike?.id) {
            const createdId = newBike.id;
            createdBikeIdByItemId.set(item.id, createdId);
            itemCompensation = async () => {
              await cleanupInsertedBike(createdId);
              createdBikeIdByItemId.delete(item.id);
              await (supabase.from('change_proposal_items') as any)
                ?.update?.({ status: 'pending', entity_id: null })
                ?.eq?.('id', item.id);
            };
          }
          appliedCount++;
        } else if (item.action === 'update' && item.entity_id) {
          const origBike = (item.original_data as Record<string, any>) || {};
          const liveConditionSnapshot = liveConditionSnapshotByItemId.get(item.id) || [];
          const prevBikeSnapshot = liveBikeSnapshotByItemId.get(item.id);

          const rollbackUpdate = async (
            restoreOffersViaRpc: boolean,
            modifiedScalarColumns?: string[]
          ) => {
            if (!prevBikeSnapshot?.liveBike) return;
            const prev = prevBikeSnapshot.liveBike;
            if (restoreOffersViaRpc && hasOffersRpc) {
              try {
                const rpcRestorePayload = prevBikeSnapshot.hasCanonicalLiveOffers
                  ? serializeOffersForRpc(prevBikeSnapshot.canonicalLiveOffers)
                  : {
                      offers: [],
                      legacy_rate_tiers: [...(prev.rental_rate_tiers || [])]
                        .sort((a: any, b: any) => (a.min_days ?? 1) - (b.min_days ?? 1))
                        .map((t: any) => ({
                          min_days: Number(t.min_days ?? 1),
                          max_days: t.max_days ?? null,
                          rate_per_day: Number(t.rate_per_day),
                          currency: t.currency || prev.rental_rate_currency || 'THB',
                        })),
                      summary_rate_per_day: prev.rental_rate_per_day ?? null,
                      summary_currency: prev.rental_rate_currency ?? null,
                    };
                const rollbackRpcRes = await (supabase as any).rpc(
                  'replace_motorcycle_rental_offers',
                  {
                    p_motorcycle_id: item.entity_id,
                    p_payload: rpcRestorePayload,
                  }
                );
                if (rollbackRpcRes?.error) {
                  console.error(
                    `Failed to roll back rental_offers for motorcycle ${item.entity_id}:`,
                    rollbackRpcRes.error
                  );
                }
              } catch {
                // Best-effort offers rollback
              }
            } else if (!hasOffersRpc && Array.isArray(prev.rental_rate_tiers)) {
              try {
                await supabase
                  .from('rental_rate_tiers')
                  .delete()
                  .eq('motorcycle_id', item.entity_id as string);
                if (prev.rental_rate_tiers.length > 0) {
                  await insertRateTiers(
                    supabase,
                    item.entity_id as string,
                    prev.rental_rate_tiers.map((t: any) => ({
                      minDays: Number(t.min_days ?? 1),
                      maxDays: t.max_days ?? null,
                      ratePerDay: Number(t.rate_per_day),
                      currency: t.currency,
                    })),
                    prev.rental_rate_currency
                  );
                }
              } catch {
                // Best-effort legacy tier rollback
              }
            }
            const columnsToRestore = modifiedScalarColumns ?? [
              'brand_id',
              'category_id',
              'model',
              'year',
              'year_to',
              'engine_capacity_cc',
              'rental_rate_per_day',
              'rental_rate_currency',
              'source_url',
              'specifications_details',
            ];
            const restoreScalarPayload: Record<string, any> = {};
            for (const col of columnsToRestore) {
              if (col in prev) {
                restoreScalarPayload[col] = prev[col];
              }
            }
            if (Object.keys(restoreScalarPayload).length > 0) {
              try {
                await (supabase.from('motorcycle_rentals') as any)
                  .update(restoreScalarPayload)
                  .eq('id', item.entity_id);
              } catch {
                // Best-effort scalar rollback
              }
            }
          };

          if (isPriceOnRequest) {
            // Distinct pricing-only clear (#268): remove only rental_offers, extensions, legacy tiers, and daily rate.
            // Preserve ID, shop_id, URL, visibility, photos, description, specs, features, conditions, and all other fields.
            let clearedOffersViaRpc = false;
            if (hasOffersRpc) {
              const rpcRes = await (supabase as any).rpc('replace_motorcycle_rental_offers', {
                p_motorcycle_id: item.entity_id,
                p_payload: {
                  offers: [],
                  legacy_rate_tiers: [],
                  summary_rate_per_day: null,
                  summary_currency: null,
                },
              });
              if (rpcRes?.error) {
                throw new Error(
                  `Failed to clear motorcycle pricing to Price on request: ${rpcRes.error.message}`
                );
              }
              clearedOffersViaRpc = true;
            } else {
              const delOffersRes = await (supabase.from('rental_offers') as any)
                ?.delete?.()
                ?.eq?.('motorcycle_id', item.entity_id);
              if (delOffersRes?.error) {
                throw new Error(
                  `Failed to clear motorcycle rental offers: ${delOffersRes.error.message}`
                );
              }
              const delTiersRes = await (supabase.from('rental_rate_tiers') as any)
                ?.delete?.()
                ?.eq?.('motorcycle_id', item.entity_id);
              if (delTiersRes?.error) {
                await rollbackUpdate(false, ['rental_rate_per_day', 'rental_rate_currency']);
                throw new Error(
                  `Failed to clear motorcycle legacy rate tiers: ${delTiersRes.error.message}`
                );
              }
              const clearScalarRes = await (supabase.from('motorcycle_rentals') as any)
                .update({
                  rental_rate_per_day: null,
                  rental_rate_currency: null,
                })
                .eq('id', item.entity_id);
              if (clearScalarRes?.error) {
                await rollbackUpdate(false, ['rental_rate_per_day', 'rental_rate_currency']);
                throw new Error(
                  `Failed to clear motorcycle daily rate: ${clearScalarRes.error.message}`
                );
              }
            }

            itemCompensation = async () => {
              // Restore ONLY pricing state without touching any concurrent non-pricing edits
              await rollbackUpdate(
                clearedOffersViaRpc,
                clearedOffersViaRpc ? [] : ['rental_rate_per_day', 'rental_rate_currency']
              );
              await (supabase.from('change_proposal_items') as any)
                ?.update?.({ status: 'pending' })
                ?.eq?.('id', item.id);
            };

            appliedCount++;
          } else {
          // Update specifications directly from proposed_data / item metadata while preserving motorcycle ID
          const updatePayload: Record<string, any> = {};
          const itemDiffSummary = (item.diff_summary as Record<string, any>) || {};

          const origBrand = origBike.brand ?? origBike.brandName ?? origBike.brand_name;
          const origModel = origBike.model ?? origBike.modelName ?? origBike.model_name;

          const targetBrandName =
            itemDiffSummary.brand?.new || normalizedBike.brand || item.brand_name;
          if (
            itemDiffSummary.brand ||
            (normalizedBike.brand && (!origBrand || normalizedBike.brand !== origBrand)) ||
            (item.brand_name && origBrand && item.brand_name !== origBrand)
          ) {
            const brandId = await resolveOrCreateBrandId(supabase, targetBrandName, brandCache);
            if (brandId) {
              updatePayload.brand_id = brandId;
            }
          }

          const targetModelName =
            itemDiffSummary.model?.new || normalizedBike.modelName || item.model_name;
          if (
            itemDiffSummary.model ||
            (normalizedBike.modelName && (!origModel || normalizedBike.modelName !== origModel)) ||
            (item.model_name && origModel && item.model_name !== origModel)
          ) {
            if (targetModelName) {
              updatePayload.model = targetModelName;
            }
          }

          if (validatedCategoryId !== undefined) {
            updatePayload.category_id = validatedCategoryId;
          }

          if (normalizedBike.year !== undefined && normalizedBike.year !== null) {
            updatePayload.year = normalizedBike.year;
            updatePayload.year_to = normalizedBike.year_to ?? null;
          }
          if (
            normalizedBike.engineCapacityCc !== undefined &&
            normalizedBike.engineCapacityCc !== null
          ) {
            updatePayload.engine_capacity_cc = normalizedBike.engineCapacityCc;
          }
          if (!validatedOffers && primaryRate !== null) {
            updatePayload.rental_rate_per_day = primaryRate;
            if (primaryCurrency) {
              updatePayload.rental_rate_currency = primaryCurrency;
            }
          }

          const proposedSourceUrl = normalizedBike.sourceUrl;
          if (proposedSourceUrl) {
            const { data: currentRental } =
              (await (supabase.from('motorcycle_rentals') as any)
                .select?.('id, source_url, specifications_details')
                ?.eq?.('id', item.entity_id)
                ?.maybeSingle?.()) || { data: null };

            const existingSpecs =
              currentRental?.specifications_details &&
              typeof currentRental.specifications_details === 'object'
                ? { ...currentRental.specifications_details }
                : {};
            const aliasSet = new Set<string>(
              Array.isArray(existingSpecs.source_url_aliases)
                ? existingSpecs.source_url_aliases
                : []
            );

            updatePayload.source_url = proposedSourceUrl;
            const prevSourceUrl =
              currentRental?.source_url || (item.original_data as any)?.source_url;
            if (prevSourceUrl && prevSourceUrl !== proposedSourceUrl) {
              aliasSet.add(prevSourceUrl);
            }

            if (aliasSet.size > 0) {
              updatePayload.specifications_details = {
                ...existingSpecs,
                source_url_aliases: Array.from(aliasSet),
              };
            }
          }

          if (Object.keys(updatePayload).length > 0) {
            const updRes = await (supabase
              .from('motorcycle_rentals') as any)
              .update(updatePayload)
              .eq('id', item.entity_id);
            if (updRes?.error) {
              throw new Error(`Failed to update motorcycle: ${updRes.error.message}`);
            }
          }

          const modifiedScalarCols = Object.keys(updatePayload);
          const { replacedOffersViaRpc } = await persistMotorcyclePricingOnApply({
            supabase,
            motorcycleId: item.entity_id,
            validatedOffers,
            legacyRates: normalizedBike.rates,
            fallbackCurrency:
              proposed.currency || prevBikeSnapshot?.liveBike?.rental_rate_currency || 'THB',
            hasOffersRpc,
            clearExistingLegacyTiers: true,
            onFailureRollback: () => rollbackUpdate(false, modifiedScalarCols),
          });

          // Synchronize motorcycle_conditions atomically when proposedData.conditions is provided
          if (normalizedConditions !== undefined) {
            const mcTable = supabase.from('motorcycle_conditions') as any;
            const delRes = await mcTable.delete().eq('motorcycle_id', item.entity_id);
            if (delRes?.error) {
              await rollbackUpdate(replacedOffersViaRpc, modifiedScalarCols);
              throw new Error(
                `Failed to clear existing motorcycle conditions: ${delRes.error.message}`
              );
            }

            if (normalizedConditions.length > 0) {
              const insertErr = await insertMotorcycleConditions(
                mcTable,
                item.entity_id,
                normalizedConditions
              );

              if (insertErr) {
                if (liveConditionSnapshot.length > 0) {
                  await mcTable.insert(liveConditionSnapshot);
                }
                await rollbackUpdate(replacedOffersViaRpc, modifiedScalarCols);
                throw new Error(
                  `Failed to persist motorcycle conditions: ${
                    insertErr.message || String(insertErr)
                  }`
                );
              }
            }
          }

          itemCompensation = async () => {
            if (normalizedConditions !== undefined) {
              try {
                const mcTable = supabase.from('motorcycle_conditions') as any;
                await mcTable?.delete?.()?.eq?.('motorcycle_id', item.entity_id);
                if (liveConditionSnapshot.length > 0) {
                  await mcTable?.insert?.(liveConditionSnapshot);
                }
              } catch {
                // Best-effort conditions rollback
              }
            }
            await rollbackUpdate(replacedOffersViaRpc, modifiedScalarCols);
            await (supabase.from('change_proposal_items') as any)
              ?.update?.({ status: 'pending' })
              ?.eq?.('id', item.id);
          };

          appliedCount++;
          }
        } else if (item.action === 'delist' && item.entity_id) {
          const prevAvailability =
            liveBikeSnapshotByItemId.get(item.id)?.liveBike?.availability_status ?? 'available';
          // Soft-deactivate missing inventory
          await (supabase
            .from('motorcycle_rentals') as any)
            .update({ availability_status: 'unavailable' })
            .eq('id', item.entity_id);

          itemCompensation = async () => {
            try {
              await (supabase.from('motorcycle_rentals') as any)
                ?.update?.({ availability_status: prevAvailability })
                ?.eq?.('id', item.entity_id);
            } catch {
              // Best-effort delist rollback
            }
            await (supabase.from('change_proposal_items') as any)
              ?.update?.({ status: 'pending' })
              ?.eq?.('id', item.id);
          };

          appliedCount++;
        }
      } else if (item.entity_type === 'rental_shop') {
        const normalizedShop = normalizeProposedShopProfile(proposed) || ({} as Record<string, any>);
        const originalShop = (item.original_data as Record<string, any>) || {};
        const allowedUpdates: Record<string, any> = {};
        if (normalizedShop.business_description !== undefined) {
          allowedUpdates.business_description = normalizedShop.business_description;
        }
        if (normalizedShop.phone !== undefined) {
          allowedUpdates.phone = normalizedShop.phone;
        }
        if (normalizedShop.website !== undefined) {
          allowedUpdates.website = normalizedShop.website;
        }

        if (Object.keys(allowedUpdates).length > 0) {
          await (supabase
            .from('rental_shops') as any)
            .update(allowedUpdates)
            .eq('id', proposal.shop_id);
        }

        const diffSummary = item.diff_summary as Record<string, any> | null;
        const origInclusions: string[] = Array.isArray(originalShop.inclusions)
          ? originalShop.inclusions
          : [];
        const inclusionsDiff =
          diffSummary?.inclusions ||
          (Array.isArray(normalizedShop.inclusions)
            ? {
                added: normalizedShop.inclusions.filter((x: string) => !origInclusions.includes(x)),
                removed: origInclusions.filter((x: string) => !normalizedShop.inclusions.includes(x)),
              }
            : null);

        if (inclusionsDiff?.added && Array.isArray(inclusionsDiff.added) && inclusionsDiff.added.length > 0) {
          const inserts = inclusionsDiff.added.map((text: string) => ({
            shop_id: proposal.shop_id,
            inclusion_text: text,
          }));
          await (supabase.from('rental_shop_inclusions') as any).insert(inserts);
        }
        if (inclusionsDiff?.removed && Array.isArray(inclusionsDiff.removed) && inclusionsDiff.removed.length > 0) {
          await (supabase.from('rental_shop_inclusions') as any)
            .delete()
            .eq('shop_id', proposal.shop_id)
            .in('inclusion_text', inclusionsDiff.removed);
        }

        const origConditions: string[] = (Array.isArray(originalShop.conditions)
          ? originalShop.conditions
          : []
        )
          .map((entry: unknown) => normalizeShopConditionEntry(entry)?.value || '')
          .filter((value: string) => value.length > 0);
        const proposedConditionEntries = Array.isArray(normalizedShop.conditions)
          ? normalizedShop.conditions
              .map((entry: unknown) => normalizeShopConditionEntry(entry))
              .filter(
                (entry): entry is { value: string; conditionTypeId: string | null } => entry !== null
              )
          : null;
        const proposedConditionValueByEntry = new Map(
          (proposedConditionEntries || []).map((entry) => [entry.value, entry])
        );
        const proposedConditionValues = (proposedConditionEntries || []).map((entry) => entry.value);
        const rawConditionsDiff = diffSummary?.conditions;
        const hasExplicitConditionsDiff =
          rawConditionsDiff &&
          (Array.isArray(rawConditionsDiff.added) || Array.isArray(rawConditionsDiff.removed));

        // Structured shop condition entries ({ condition_type_id, name, notes }) carry an
        // explicit condition_type_id; legacy entries are plain strings resolved by text.
        const conditionAdditions: Array<{ value: string; conditionTypeId: string | null }> =
          hasExplicitConditionsDiff
            ? (Array.isArray(rawConditionsDiff.added) ? rawConditionsDiff.added : [])
                .map((entry: unknown) => normalizeShopConditionEntry(entry))
                .filter(
                  (
                    entry: { value: string; conditionTypeId: string | null } | null
                  ): entry is { value: string; conditionTypeId: string | null } =>
                    entry !== null
                )
                .map((entry: { value: string; conditionTypeId: string | null }) => ({
                  value: entry.value,
                  conditionTypeId:
                    entry.conditionTypeId ||
                    proposedConditionValueByEntry.get(entry.value)?.conditionTypeId ||
                    null,
                }))
            : (proposedConditionEntries || []).filter(
                (entry) => !origConditions.includes(entry.value)
              );
        const conditionRemovals: string[] = hasExplicitConditionsDiff
          ? (Array.isArray(rawConditionsDiff.removed) ? rawConditionsDiff.removed : [])
              .map((entry: unknown) => normalizeShopConditionEntry(entry)?.value)
              .filter((value: string | undefined): value is string => Boolean(value))
          : proposedConditionEntries
          ? origConditions.filter((value) => !proposedConditionValues.includes(value))
          : [];

        // Delete first so a condition whose value changed can reuse its condition_type_id
        // without tripping the unique (shop_id, condition_type_id) constraint on insert.
        const removedConditionValues = Array.from(new Set(conditionRemovals));
        if (removedConditionValues.length > 0) {
          await (supabase.from('rental_shop_conditions') as any)
            .delete()
            .eq('shop_id', proposal.shop_id)
            .in('condition_value', removedConditionValues);
        }

        if (conditionAdditions.length > 0) {
          const assignedTypeIds = new Set<string>();
          const inserts = [];
          const seenTypeIds = new Set<string>();
          for (const addition of conditionAdditions) {
            const conditionTypeId =
              addition.conditionTypeId ||
              (await resolveConditionTypeId(
                supabase,
                proposal.shop_id,
                addition.value,
                assignedTypeIds
              ));
            if (conditionTypeId && !seenTypeIds.has(conditionTypeId)) {
              seenTypeIds.add(conditionTypeId);
              assignedTypeIds.add(conditionTypeId);
              inserts.push({
                shop_id: proposal.shop_id,
                condition_type_id: conditionTypeId,
                condition_value: addition.value,
              });
            }
          }
          if (inserts.length > 0) {
            await (supabase.from('rental_shop_conditions') as any).insert(inserts);
          }
        }

        appliedCount++;
      } else if (item.entity_type === 'tour') {
        const itemLabel = `'${item.id}'${item.entity_id ? ` (${item.entity_id})` : ''}`;
        let shopRow: any = (proposal as any).rental_shops ?? null;
        if (!shopRow) {
          const shopLookup = (supabase.from('rental_shops') as any)
            ?.select?.('id, slug, cities ( name, provinces ( countries ( name ) ) )')
            ?.eq?.('id', proposal.shop_id);
          const shopRes =
            typeof shopLookup?.maybeSingle === 'function'
              ? await shopLookup.maybeSingle()
              : null;
          shopRow = shopRes?.data ?? null;
        }
        const shopUrl = resolveProposalShopUrl(shopRow);

        if (item.action === 'delist') {
          if (!item.entity_id) {
            throw new ProposalItemValidationError(
              `Item ${itemLabel}: delist requires a target tour entity_id.`
            );
          }
          const { data: liveTour, error: liveTourErr } = await (supabase.from('tours') as any)
            .select('id, shop_id, status')
            .eq('id', item.entity_id)
            .maybeSingle();

          if (liveTourErr) {
            throw new Error(
              `Failed to verify tour ownership for '${item.entity_id}': ${liveTourErr.message}`
            );
          }

          if (!liveTour || liveTour.shop_id !== proposal.shop_id) {
            throw new ProposalItemValidationError(
              `Tour entityId '${item.entity_id}' does not belong to shop '${proposal.shop_id}'.`
            );
          }

          const prevStatus = liveTour.status;
          const delistUpdateQuery = (supabase.from('tours') as any)
            .update({ status: 'unavailable' })
            .eq('id', item.entity_id);
          const { error: delistErr } =
            typeof delistUpdateQuery?.eq === 'function'
              ? await delistUpdateQuery.eq('shop_id', proposal.shop_id)
              : await delistUpdateQuery;
          if (delistErr) {
            throw new Error(`Failed to soft-delist tour '${item.entity_id}': ${delistErr.message}`);
          }

          itemCompensation = async () => {
            try {
              const compQuery = (supabase.from('tours') as any)
                ?.update?.({ status: prevStatus })
                ?.eq?.('id', item.entity_id);
              if (typeof compQuery?.eq === 'function') {
                await compQuery.eq('shop_id', proposal.shop_id);
              } else {
                await compQuery;
              }
            } catch {
              // Best-effort rollback
            }
            await (supabase.from('change_proposal_items') as any)
              ?.update?.({ status: 'pending' })
              ?.eq?.('id', item.id);
          };

          revalidateTourCaches({ shopId: proposal.shop_id, shopUrl });
          appliedCount++;
        } else if (item.action === 'add' || item.action === 'update') {
          const normalizedTour = normalizeTourProposalPayload(
            proposed,
            item.action as ProposalAction,
            itemLabel,
            proposal.shop_id
          );

          await validateTourItemsForShop(supabase, proposal.shop_id, [
            {
              action: item.action as ProposalAction,
              entity_id: item.entity_id ?? null,
              proposed_data: normalizedTour,
            },
          ]);

          const { prices, extras, ...tourFields } = normalizedTour;

          if (prices !== undefined) {
            const parsedPrices = tourPricesArraySchema.safeParse(prices);
            if (!parsedPrices.success) {
              throw new ProposalItemValidationError(
                `Tour item ${itemLabel}: ${parsedPrices.error.issues[0]?.message || 'invalid prices'}`
              );
            }
          }
          if (extras !== undefined) {
            const parsedExtras = tourExtrasArraySchema.safeParse(extras);
            if (!parsedExtras.success) {
              throw new ProposalItemValidationError(
                `Tour item ${itemLabel}: ${parsedExtras.error.issues[0]?.message || 'invalid extras'}`
              );
            }
          }

          const shopSlug =
            shopRow?.slug || `shop-${proposal.shop_id.slice(0, 8)}`;
          const resolvedSlug =
            typeof tourFields.slug === 'string' && tourFields.slug.trim().length > 0
              ? tourFields.slug.trim().toLowerCase()
              : item.action === 'add'
                ? slugifyTourSlug(`${shopSlug}-${tourFields.name || 'tour'}`) ||
                  `tour-${Date.now()}`
                : undefined;

          const rpcTourPayload = {
            ...(item.action === 'update' && item.entity_id ? { id: item.entity_id } : {}),
            ...tourFields,
            shop_id: proposal.shop_id,
            ...(resolvedSlug ? { slug: resolvedSlug } : {}),
          };

          const { data: savedTour, error: rpcErr } = await (supabase as any).rpc(
            'save_tour_with_pricing',
            {
              p_tour: rpcTourPayload,
              p_prices: prices !== undefined ? prices : null,
              p_extras: extras !== undefined ? extras : null,
            }
          );

          if (rpcErr) {
            throw new Error(`Failed to apply tour item ${itemLabel}: ${rpcErr.message}`);
          }

          if (item.action === 'add' && savedTour?.id) {
            itemCompensation = async () => {
              try {
                await (supabase.from('tours') as any)?.delete?.()?.eq?.('id', savedTour.id);
              } catch {
                // Best-effort rollback
              }
              await (supabase.from('change_proposal_items') as any)
                ?.update?.({ status: 'pending' })
                ?.eq?.('id', item.id);
            };
          }

          revalidateTourCaches({ shopId: proposal.shop_id, shopUrl });
          appliedCount++;
        }
      }

      // Mark item applied (persisting newly created motorcycle ID on reconciliation add items)
      const itemAppliedPayload =
        isReconciliationProposal && createdBikeIdByItemId.has(item.id)
          ? { status: 'applied', entity_id: createdBikeIdByItemId.get(item.id) }
          : { status: 'applied' };
      const itemUpdateRes = await (supabase
        .from('change_proposal_items') as any)
        .update(itemAppliedPayload)
        .eq('id', item.id);
      if (itemUpdateRes?.error) {
        if (itemCompensation) {
          await itemCompensation();
        }
        throw new Error(
          `Failed to mark proposal item '${item.id}' applied: ${itemUpdateRes.error.message}`
        );
      }

      if (itemCompensation) {
        completedItemCompensations.push(itemCompensation);
      }
    };

    try {
      for (let i = 0; i < approvedItems.length; i += APPLY_CONCURRENCY) {
        const batch = approvedItems.slice(i, i + APPLY_CONCURRENCY);
        const settled = await Promise.allSettled(batch.map((item) => applySingleItem(item)));
        const firstRejected = settled.find(
          (res): res is PromiseRejectedResult => res.status === 'rejected'
        );
        if (firstRejected) {
          throw firstRejected.reason;
        }
      }
    } catch (applyErr: any) {
      for (let cIdx = completedItemCompensations.length - 1; cIdx >= 0; cIdx--) {
        try {
          await completedItemCompensations[cIdx]();
        } catch (compErr) {
          console.error('Error compensating applied proposal item:', compErr);
        }
      }

      // Mark proposal application_status = 'failed' (and release 'reviewing' lock back to 'pending') and revert any unapplied ready_for_proposal candidates back to 'open'
      try {
        await (supabase.from('change_proposals') as any)
          ?.update?.({
            ...(usesVersionedCas ? { status: 'pending' } : {}),
            application_status: 'failed',
          })
          ?.eq?.('id', proposalId);

        const candTable = supabase.from('unresolved_candidates') as any;
        const candEventsTable = supabase.from('unresolved_candidate_events') as any;
        if (typeof candTable?.select === 'function' && typeof candTable?.update === 'function') {
          const pendingItemIds = new Set(pendingMutableItems.map((i) => i.id));
          const candRes =
            (await candTable.select('*')?.eq?.('shop_id', proposal.shop_id)) || {
              data: [],
              error: null,
            };
          for (const cand of candRes?.data || []) {
            if (cand.state !== 'ready_for_proposal') continue;
            const linkedItemId = cand.linked_proposal_item_id;
            if (linkedItemId && createdBikeIdByItemId.has(linkedItemId)) {
              await candTable
                .update({
                  state: 'resolved_applied',
                  flagged_for_review: false,
                  resolved_motorcycle_id: createdBikeIdByItemId.get(linkedItemId),
                  version: (cand.version ?? 1) + 1,
                })
                .eq('id', cand.id);
              await candEventsTable?.insert?.({
                candidate_id: cand.id,
                shop_id: proposal.shop_id,
                event_type: 'resolved_applied',
                actor_type: 'admin',
                actor_id: actorId,
                agent_run_id: proposal.agent_run_id ?? null,
                proposal_id: proposalId,
                previous_state: 'ready_for_proposal',
                new_state: 'resolved_applied',
                reason: 'Resolved before subsequent item error',
                issues_snapshot: cand.current_issues ?? null,
                evidence_snapshot: cand.latest_evidence ?? null,
              });
            } else if (
              (linkedItemId && pendingItemIds.has(linkedItemId)) ||
              cand.latest_proposal_id === proposalId
            ) {
              await candTable
                .update({
                  state: 'open',
                  linked_proposal_item_id: null,
                  version: (cand.version ?? 1) + 1,
                })
                .eq('id', cand.id);
              await candEventsTable?.insert?.({
                candidate_id: cand.id,
                shop_id: proposal.shop_id,
                event_type: 'application_failed',
                actor_type: 'system',
                actor_id: actorId,
                agent_run_id: proposal.agent_run_id ?? null,
                proposal_id: proposalId,
                previous_state: 'ready_for_proposal',
                new_state: 'open',
                reason:
                  applyErr instanceof Error
                    ? applyErr.message.slice(0, 1000)
                    : 'Proposal application failed',
                issues_snapshot: cand.current_issues ?? null,
                evidence_snapshot: cand.latest_evidence ?? null,
              });
            }
          }
        }
      } catch (revertErr) {
        console.error('Error recording apply failure state:', revertErr);
      }
      throw applyErr;
    }

    // 5. Mark non-approved pending mutable items as rejected (leave unchanged & already-applied items as applied)
    const unapprovedItems = pendingMutableItems.filter((i) => !approvedSet.has(i.id));
    if (unapprovedItems.length > 0) {
      await (supabase
        .from('change_proposal_items') as any)
        .update({ status: 'rejected' })
        .in('id', unapprovedItems.map((i) => i.id));
    }

    // 6. Update proposal status based on total applied mutable items (including prior partial runs)
    const totalAppliedMutableCount = previouslyAppliedItems.length + appliedCount;
    let finalStatus: 'applied' | 'partially_applied' | 'rejected';
    let nextApplicationStatus: ApplicationStatus;

    if (isReportOnly) {
      finalStatus = 'rejected';
      nextApplicationStatus = 'not_applicable';
    } else if (mutableItems.length === 0) {
      finalStatus = approvedSet.size === 0 ? 'rejected' : 'applied';
      nextApplicationStatus = finalStatus === 'rejected' ? 'rejected' : 'not_applicable';
    } else if (totalAppliedMutableCount === mutableItems.length) {
      finalStatus = 'applied';
      nextApplicationStatus = 'applied';
    } else if (totalAppliedMutableCount === 0) {
      finalStatus = 'rejected';
      nextApplicationStatus = 'rejected';
    } else {
      finalStatus = 'partially_applied';
      nextApplicationStatus = 'partially_applied';
    }

    // 7. Transition linked unresolved candidates (resolved_applied on applied additions; revert ready_for_proposal -> open on rejection)
    const candTable = supabase.from('unresolved_candidates') as any;
    const candEventsTable = supabase.from('unresolved_candidate_events') as any;
    if (typeof candTable?.select === 'function' && typeof candTable?.update === 'function') {
      const appliedAddItemIds = new Set<string>([
        ...approvedItems
          .filter((i) => i.entity_type === 'motorcycle' && i.action === 'add')
          .map((i) => i.id),
        ...previouslyAppliedItems
          .filter((i) => i.entity_type === 'motorcycle' && i.action === 'add')
          .map((i) => i.id),
      ]);
      const appliedPricingRestoreItemById = new Map<string, string>();
      for (const i of [...approvedItems, ...previouslyAppliedItems]) {
        if (
          i.entity_type === 'motorcycle' &&
          i.action === 'update' &&
          i.entity_id &&
          !isPriceOnRequestProposalData(i.proposed_data as any) &&
          ((Array.isArray((i.proposed_data as any)?.offers) &&
            (i.proposed_data as any).offers.length > 0) ||
            (Array.isArray((i.proposed_data as any)?.rates) &&
              (i.proposed_data as any).rates.length > 0))
        ) {
          appliedPricingRestoreItemById.set(i.id, i.entity_id);
        }
      }
      const rejectedItemIds = new Set<string>(unapprovedItems.map((i) => i.id));

      // Build fallback (candidate_id -> proposal_item_id) map from report entry links in case a prior mid-apply revert occurred
      const fallbackItemIdByCandidateId =
        isReconciliationProposal &&
        (appliedAddItemIds.size > 0 ||
          appliedPricingRestoreItemById.size > 0 ||
          rejectedItemIds.size > 0)
          ? await loadFallbackCandidateItemMap(supabase, proposalId)
          : new Map<string, string>();

      const candRes =
        (await candTable.select('*')?.eq?.('shop_id', proposal.shop_id)) || {
          data: [],
          error: null,
        };
      if (candRes?.error) {
        throw new Error(`Failed to load unresolved candidates: ${candRes.error.message}`);
      }

      for (const cand of candRes?.data || []) {
        const effectiveLinkedItemId =
          cand.linked_proposal_item_id ?? fallbackItemIdByCandidateId.get(cand.id) ?? null;
        const resolvedByAdd =
          Boolean(effectiveLinkedItemId && appliedAddItemIds.has(effectiveLinkedItemId));
        const resolvedByPricingRestore =
          Boolean(
            effectiveLinkedItemId &&
              appliedPricingRestoreItemById.has(effectiveLinkedItemId) &&
              isPricingOnlyCandidate(cand)
          );
        if (
          effectiveLinkedItemId &&
          (resolvedByAdd || resolvedByPricingRestore) &&
          cand.state !== 'resolved_applied' &&
          cand.state !== 'dismissed'
        ) {
          const resolvedBikeId = resolvedByAdd
            ? createdBikeIdByItemId.get(effectiveLinkedItemId) ??
              cand.resolved_motorcycle_id ??
              null
            : appliedPricingRestoreItemById.get(effectiveLinkedItemId) ??
              cand.resolved_motorcycle_id ??
              null;
          const updCandRes = await candTable
            .update({
              state: 'resolved_applied',
              flagged_for_review: false,
              linked_proposal_item_id: effectiveLinkedItemId,
              resolved_motorcycle_id: resolvedBikeId,
              version: (cand.version ?? 1) + 1,
            })
            .eq('id', cand.id);
          if (updCandRes?.error) {
            throw new Error(`Failed to resolve candidate '${cand.id}': ${updCandRes.error.message}`);
          }
          if (typeof candEventsTable?.insert === 'function') {
            const evRes = await candEventsTable.insert({
              candidate_id: cand.id,
              shop_id: proposal.shop_id,
              event_type: 'resolved_applied',
              actor_type: 'admin',
              actor_id: actorId,
              agent_run_id: proposal.agent_run_id ?? null,
              proposal_id: proposalId,
              previous_state: cand.state,
              new_state: 'resolved_applied',
              reason:
                options.notes ??
                (resolvedByPricingRestore
                  ? 'Resolved pricing flag by applying verified rate restoration update'
                  : 'Resolved by applying verified addition proposal item'),
              issues_snapshot: cand.current_issues ?? null,
              evidence_snapshot: cand.latest_evidence ?? null,
            });
            if (evRes?.error) {
              throw new Error(`Failed to record candidate event: ${evRes.error.message}`);
            }
          }
        } else if (
          cand.state === 'ready_for_proposal' &&
          ((effectiveLinkedItemId && rejectedItemIds.has(effectiveLinkedItemId)) ||
            (finalStatus === 'rejected' && cand.latest_proposal_id === proposalId))
        ) {
          await revertReadyCandidateOnRejection({
            supabase,
            candidate: cand,
            proposal: {
              id: proposalId,
              shopId: proposal.shop_id,
              agentRunId: proposal.agent_run_id ?? null,
            },
            actor: {
              type: 'admin',
              id: actorId,
            },
            reason: options.notes ?? null,
          });
        }
      }
    }

    const nextReconciliationStatus: ReconciliationStatus | undefined = isReconciliationProposal
      ? await computeShopProposalReconciliationStatus(supabase, proposal, {
          hasRejectedMutableItems: unapprovedItems.length > 0,
          newlyCreatedBikeIds: new Set(createdBikeIdByItemId.values()),
        })
      : undefined;

    const nowIso = new Date().toISOString();
    const nextVersion = currentVersion + 1;
    const finalUpdatePayload = {
      status: finalStatus,
      application_status: nextApplicationStatus,
      ...(nextReconciliationStatus !== undefined
        ? { reconciliation_status: nextReconciliationStatus }
        : {}),
      ...(finalStatus !== 'rejected' ? { applied_at: nowIso } : {}),
      reviewed_at: nowIso,
      ...(options.actorId !== undefined ? { reviewed_by: actorId } : {}),
      ...(options.notes !== undefined ? { notes: options.notes } : {}),
      version: nextVersion,
    };

    if (usesVersionedCas) {
      const propUpdateRes = await (supabase.from('change_proposals') as any)
        .update(finalUpdatePayload)
        .eq('id', proposalId)
        .eq('status', 'reviewing')
        .eq('version', currentVersion)
        .select('id');
      if (propUpdateRes?.error) {
        throw new Error(`Failed to update proposal status: ${propUpdateRes.error.message}`);
      }
      if (!Array.isArray(propUpdateRes?.data) || propUpdateRes.data.length === 0) {
        throw new ProposalVersionConflictError(
          `Concurrent modification detected while finalizing proposal '${proposalId}'.`
        );
      }
    } else {
      const propUpdateRes = await supabase
        .from('change_proposals')
        .update(finalUpdatePayload)
        .eq('id', proposalId);
      if (propUpdateRes?.error) {
        throw new Error(`Failed to update proposal status: ${propUpdateRes.error.message}`);
      }
    }

    const decisionValue: 'apply' | 'partially_apply' | 'reject' =
      finalStatus === 'rejected'
        ? 'reject'
        : finalStatus === 'partially_applied'
        ? 'partially_apply'
        : 'apply';
    const decTable = supabase.from('proposal_decision_events') as any;
    if (typeof decTable?.insert === 'function') {
      const decRes = await decTable.insert({
        proposal_id: proposalId,
        shop_id: proposal.shop_id,
        decision: decisionValue,
        actor_id: actorId,
        proposal_version: nextVersion,
        notes: options.notes ?? null,
        metadata: { appliedCount },
      });
      if (decRes?.error) {
        throw new Error(`Failed to record proposal decision event: ${decRes.error.message}`);
      }
    }

    return {
      success: true,
      appliedCount,
      status: finalStatus,
      applicationStatus: nextApplicationStatus,
      version: nextVersion,
      ...(nextReconciliationStatus !== undefined
        ? { reconciliationStatus: nextReconciliationStatus }
        : {}),
    };
  }

  /**
   * Records an audited Admin decision ('dismiss' | 'exclude' | 'reopen') on a persistent
   * Unresolved Candidate with optimistic locking (`expectedVersion`) and mandatory reason
   * on dismiss/exclude. Also recomputes the shop's latest non-superseded proposal
   * `reconciliation_status` when coverage was complete.
   */
  static async decideUnresolvedCandidate(
    candidateId: string,
    input: {
      action: 'dismiss' | 'exclude' | 'reopen';
      reason?: string | null;
      expectedVersion?: number;
      actorId?: string | null;
    }
  ) {
    validateRequiredUuid(candidateId, 'candidateId', ProposalItemValidationError);
    const parsedExpectedVersion = validateExpectedVersion(input?.expectedVersion, {
      required: true,
    });
    const actorId = sanitizeOptionalUuid(input?.actorId);

    const action = input?.action;
    if (action !== 'dismiss' && action !== 'exclude' && action !== 'reopen') {
      throw new ProposalItemValidationError(
        `Invalid candidate action '${String(action)}'; expected 'dismiss', 'exclude', or 'reopen'.`
      );
    }

    let normalizedReason: string | null = null;
    if (action === 'dismiss' || action === 'exclude') {
      if (typeof input.reason !== 'string' || input.reason.trim().length === 0) {
        throw new ProposalItemValidationError(
          `A non-empty reason is required when action is '${action}'.`
        );
      }
      normalizedReason = validateBoundedString(
        input.reason,
        'reason',
        MAX_TEXT_FIELD_LENGTH,
        ProposalItemValidationError,
        false
      );
    } else if (input.reason !== undefined && input.reason !== null) {
      const trimmedOpt = validateBoundedString(
        input.reason,
        'reason',
        MAX_TEXT_FIELD_LENGTH,
        ProposalItemValidationError,
        true
      );
      normalizedReason = trimmedOpt.length > 0 ? trimmedOpt : null;
    }

    const supabase = getSupabaseAdmin();
    const { data: existing, error: fetchErr } = await (supabase
      .from('unresolved_candidates') as any)
      .select('*')
      .eq('id', candidateId)
      .maybeSingle();

    if (fetchErr) {
      throw new Error(`Failed to load unresolved candidate: ${fetchErr.message}`);
    }
    if (!existing) {
      throw new CandidateNotFoundError(candidateId);
    }

    if (existing.state === 'resolved_applied') {
      throw new ProposalItemValidationError(
        `Cannot '${action}' candidate '${candidateId}' because it has already been resolved and applied.`
      );
    }

    if (existing.state === 'ready_for_proposal' && (action === 'dismiss' || action === 'exclude')) {
      throw new ProposalItemValidationError(
        `Cannot '${action}' candidate '${candidateId}' while it is linked to a pending proposal item (state='ready_for_proposal'). Reject or unselect the pending proposal item first.`
      );
    }

    const currentVersion = existing.version ?? 1;
    if (parsedExpectedVersion !== undefined && parsedExpectedVersion !== currentVersion) {
      throw new ProposalVersionConflictError(
        `Version conflict on candidate '${candidateId}': expected version ${parsedExpectedVersion}, found version ${currentVersion}.`
      );
    }

    const nextState: 'dismissed' | 'excluded' | 'open' =
      action === 'dismiss' ? 'dismissed' : action === 'exclude' ? 'excluded' : 'open';
    const eventType: 'admin_dismissed' | 'admin_excluded' | 'admin_reopened' =
      action === 'dismiss'
        ? 'admin_dismissed'
        : action === 'exclude'
        ? 'admin_excluded'
        : 'admin_reopened';
    const nextVersion = currentVersion + 1;

    const { data: updatedRows, error: updErr } = await (supabase
      .from('unresolved_candidates') as any)
      .update({
        state: nextState,
        flagged_for_review: false,
        resolution_reason: normalizedReason,
        ...(action !== 'reopen' ? { linked_proposal_item_id: null } : {}),
        version: nextVersion,
      })
      .eq('id', candidateId)
      .eq('version', currentVersion)
      .select('*');

    if (updErr) {
      throw new Error(`Failed to update unresolved candidate '${candidateId}': ${updErr.message}`);
    }
    if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
      throw new ProposalVersionConflictError(
        `Concurrent modification detected on candidate '${candidateId}'.`
      );
    }

    const updatedCandidate = updatedRows[0];

    const { error: eventErr } = await (supabase
      .from('unresolved_candidate_events') as any)
      .insert({
        candidate_id: candidateId,
        shop_id: existing.shop_id,
        event_type: eventType,
        actor_type: 'admin',
        actor_id: actorId,
        agent_run_id: existing.latest_run_id ?? null,
        proposal_id: existing.latest_proposal_id ?? null,
        previous_state: existing.state,
        new_state: nextState,
        reason: normalizedReason,
        issues_snapshot: existing.current_issues ?? null,
        evidence_snapshot: existing.latest_evidence ?? null,
      });

    if (eventErr) {
      throw new Error(`Failed to record candidate decision event: ${eventErr.message}`);
    }

    // Recompute reconciliation_status on the shop's latest non-superseded report proposal when applicable
    const propTable = supabase.from('change_proposals') as any;
    if (typeof propTable?.select === 'function') {
      const latestPropRes =
        (await propTable
          .select(
            'id, shop_id, status, coverage_status, reconciliation_status, application_status, version, created_at'
          )
          ?.eq?.('shop_id', existing.shop_id)
          ?.neq?.('status', 'superseded')
          ?.order?.('created_at', { ascending: false })
          ?.limit?.(1)) || { data: [], error: null };

      if (latestPropRes?.error) {
        throw new Error(
          `Failed to load latest proposal for shop '${existing.shop_id}': ${latestPropRes.error.message}`
        );
      }

      const latestProp = latestPropRes?.data?.[0];
      if (
        latestProp &&
        latestProp.reconciliation_status &&
        latestProp.reconciliation_status !== 'unknown'
      ) {
        const hasRejected =
          latestProp.status === 'rejected' || latestProp.status === 'partially_applied';
        const recomputed = await computeShopProposalReconciliationStatus(supabase, latestProp, {
          hasRejectedMutableItems: hasRejected,
        });
        if (recomputed !== latestProp.reconciliation_status) {
          const { error: propUpdErr } = await propTable
            .update({
              reconciliation_status: recomputed,
              version: (latestProp.version ?? 1) + 1,
            })
            .eq('id', latestProp.id);
          if (propUpdErr) {
            throw new Error(
              `Failed to update proposal reconciliation_status: ${propUpdErr.message}`
            );
          }
        }
      }
    }

    return updatedCandidate;
  }
}
