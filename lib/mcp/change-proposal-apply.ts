import { z } from 'zod';
import {
  ChangeProposalService,
  GeodataImmutabilityError,
  ProposalItemValidationError,
  ProposalVersionConflictError,
  StaleCategoryStateError,
  StaleConditionStateError,
  StaleMotorcycleStateError,
  isActionableProposalAction,
  normalizeProposalStatusDimensions,
} from '@/services/change-proposals';
import { RentalOfferConflictError } from '@/lib/rental-offers';
import { purgePublicCache } from '@/lib/cache/purgePublicCache';

export const DEFAULT_MCP_APPLY_NOTES = 'MCP admin approval';
export const MAX_MCP_BATCH_PROPOSALS = 15;
export const REPORT_ENTRIES_PAGE_SIZE = 500;
export const MAX_REPORT_ENTRY_PAGES = 100;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const applyChangeProposalInputShape = {
  proposalId: z
    .string()
    .trim()
    .regex(UUID_REGEX, 'proposalId must be a valid UUID')
    .describe('Reviewed Change Proposal UUID'),
  expectedVersion: z
    .number()
    .int('expectedVersion must be a positive integer')
    .min(1, 'expectedVersion must be a positive integer (>= 1)')
    .describe('Current optimistic-lock version of the reviewed Change Proposal'),
  approvedItemIds: z
    .array(z.string().trim().regex(UUID_REGEX, 'Each approvedItemId must be a valid UUID'))
    .min(1, 'approvedItemIds must be a non-empty array of all pending actionable item IDs')
    .describe(
      'Exact complete list of ALL pending actionable item UUIDs on the proposal (partial selections are rejected)'
    ),
  notes: z
    .string()
    .max(4000)
    .optional()
    .describe('Optional audit notes (defaults to "MCP admin approval")'),
};

export const applyChangeProposalSchema = z.object(applyChangeProposalInputShape).strict();

export const applyChangeProposalsBatchInputShape = {
  proposals: z
    .array(applyChangeProposalSchema)
    .min(1, 'proposals must contain at least one reviewed proposal')
    .max(
      MAX_MCP_BATCH_PROPOSALS,
      `proposals cannot exceed ${MAX_MCP_BATCH_PROPOSALS} proposals per batch`
    )
    .describe(
      'Ordered list of reviewed proposals to apply sequentially, each with explicit proposalId, expectedVersion, and complete approvedItemIds'
    ),
  notes: z
    .string()
    .max(4000)
    .optional()
    .describe('Optional batch-level audit notes fallback (defaults to "MCP admin approval")'),
};

export const applyChangeProposalsBatchSchema = z
  .object(applyChangeProposalsBatchInputShape)
  .strict();

export type ApplyChangeProposalInput = z.infer<typeof applyChangeProposalSchema>;
export type ApplyChangeProposalsBatchInput = z.infer<typeof applyChangeProposalsBatchSchema>;

export interface McpProposalActionCounts {
  totalActionableItems: number;
  add: number;
  update: number;
  delist: number;
  appliedItems: number;
  pendingItemsRemaining: number;
  rejectedItems: number;
  unchangedItems: number;
  reportEntriesScanned: number;
  reportPagesScanned: number;
  unresolvedReportEntries: number;
  excludedReportEntries: number;
}

export type McpProposalOutcome = 'applied' | 'skipped' | 'error';

export interface McpApplyProposalResult {
  proposalId: string;
  shopId: string | null;
  outcome: McpProposalOutcome;
  applied: boolean;
  verified: boolean;
  expectedVersion: number;
  previousVersion: number | null;
  newVersion: number | null;
  status: string | null;
  applicationStatus: string | null;
  coverageStatus: string | null;
  reconciliationStatus: string | null;
  counts: McpProposalActionCounts;
  code?: string;
  error?: string;
  details?: Record<string, unknown>;
}

export interface McpApplyProposalSingleResponse extends McpApplyProposalResult {
  success: boolean;
  cachePurged: boolean;
}

export interface McpProposalIssueSummary {
  proposalId: string;
  code: string;
  error: string;
  details?: Record<string, unknown>;
}

export interface McpApplyProposalsBatchResponse {
  success: boolean;
  cachePurged: boolean;
  summary: {
    requestedProposals: number;
    appliedProposals: number;
    skippedProposals: number;
    erroredProposals: number;
    totalAppliedItems: number;
    countsByAction: {
      add: number;
      update: number;
      delist: number;
    };
  };
  results: McpApplyProposalResult[];
  skipped: McpProposalIssueSummary[];
  errors: McpProposalIssueSummary[];
}

function createEmptyCounts(): McpProposalActionCounts {
  return {
    totalActionableItems: 0,
    add: 0,
    update: 0,
    delist: 0,
    appliedItems: 0,
    pendingItemsRemaining: 0,
    rejectedItems: 0,
    unchangedItems: 0,
    reportEntriesScanned: 0,
    reportPagesScanned: 0,
    unresolvedReportEntries: 0,
    excludedReportEntries: 0,
  };
}

function resolveAuditNotes(itemNotes?: string, batchNotes?: string): string {
  const note = itemNotes?.trim() || batchNotes?.trim();
  if (note) return `${DEFAULT_MCP_APPLY_NOTES}: ${note}`;
  return DEFAULT_MCP_APPLY_NOTES;
}

function countActionableItemsByAction(items: any[]): {
  add: number;
  update: number;
  delist: number;
} {
  let add = 0;
  let update = 0;
  let delist = 0;
  for (const item of items) {
    if (item?.action === 'add') add += 1;
    else if (item?.action === 'update') update += 1;
    else if (item?.action === 'delist') delist += 1;
  }
  return { add, update, delist };
}

function classifyApplyError(err: unknown): { code: string; message: string } {
  const error = err as { name?: string; message?: string } | null;
  const message = error?.message || String(err || 'Failed to apply change proposal');
  const name = error?.name || '';

  if (
    err instanceof ProposalVersionConflictError ||
    name === 'ProposalVersionConflictError'
  ) {
    return { code: 'VERSION_CONFLICT', message };
  }
  if (
    err instanceof StaleMotorcycleStateError ||
    err instanceof StaleConditionStateError ||
    err instanceof StaleCategoryStateError ||
    name === 'StaleMotorcycleStateError' ||
    name === 'StaleConditionStateError' ||
    name === 'StaleCategoryStateError'
  ) {
    return { code: 'STALE_LIVE_STATE', message };
  }
  if (err instanceof RentalOfferConflictError || name === 'RentalOfferConflictError') {
    return { code: 'RENTAL_OFFER_CONFLICT', message };
  }
  if (
    err instanceof ProposalItemValidationError ||
    err instanceof GeodataImmutabilityError ||
    name === 'ProposalItemValidationError' ||
    name === 'GeodataImmutabilityError'
  ) {
    return { code: 'VALIDATION_ERROR', message };
  }
  return { code: 'APPLY_FAILED', message };
}

function isProposalNotFoundError(err: unknown): boolean {
  const error = err as { name?: string; message?: string } | null;
  if (error?.name === 'ProposalNotFoundError') return true;
  const msg = String(error?.message || '');
  return msg.startsWith('Proposal not found');
}

function findDuplicateIds(ids: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const id of ids) {
    const key = id.toLowerCase();
    if (seen.has(key)) {
      duplicates.add(id);
    } else {
      seen.add(key);
    }
  }
  return Array.from(duplicates);
}

interface InternalExecuteResult {
  result: McpApplyProposalResult;
  mutatedLiveInventory: boolean;
}

async function executeReviewedProposalApply(
  rawInput: ApplyChangeProposalInput,
  batchNotes?: string
): Promise<InternalExecuteResult> {
  const parsed = applyChangeProposalSchema.safeParse(rawInput);
  const rawProposalId =
    rawInput && typeof rawInput === 'object' && typeof (rawInput as any).proposalId === 'string'
      ? (rawInput as any).proposalId
      : '';
  const rawExpectedVersion =
    rawInput &&
    typeof rawInput === 'object' &&
    typeof (rawInput as any).expectedVersion === 'number'
      ? (rawInput as any).expectedVersion
      : 0;

  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return {
      mutatedLiveInventory: false,
      result: {
        proposalId: rawProposalId,
        shopId: null,
        outcome: 'error',
        applied: false,
        verified: false,
        expectedVersion: rawExpectedVersion,
        previousVersion: null,
        newVersion: null,
        status: null,
        applicationStatus: null,
        coverageStatus: null,
        reconciliationStatus: null,
        counts: createEmptyCounts(),
        code: 'INVALID_INPUT',
        error: firstIssue?.message || 'Invalid proposal apply input',
        details: { issues: parsed.error.issues },
      },
    };
  }

  const { proposalId, expectedVersion, approvedItemIds, notes: itemNotes } = parsed.data;
  const duplicateItemIds = findDuplicateIds(approvedItemIds);
  if (duplicateItemIds.length > 0) {
    return {
      mutatedLiveInventory: false,
      result: {
        proposalId,
        shopId: null,
        outcome: 'error',
        applied: false,
        verified: false,
        expectedVersion,
        previousVersion: null,
        newVersion: null,
        status: null,
        applicationStatus: null,
        coverageStatus: null,
        reconciliationStatus: null,
        counts: createEmptyCounts(),
        code: 'INVALID_INPUT',
        error: `Duplicate approvedItemIds are not allowed: ${duplicateItemIds.join(', ')}`,
        details: { duplicateItemIds },
      },
    };
  }

  const resolvedNotes = resolveAuditNotes(itemNotes, batchNotes);

  // 1. Load proposal, items, and first page of current reconciliation report entries
  let firstPage: Awaited<ReturnType<typeof ChangeProposalService.getProposalById>>;
  try {
    firstPage = await ChangeProposalService.getProposalById(proposalId, {
      entriesLimit: REPORT_ENTRIES_PAGE_SIZE,
      entriesOffset: 0,
      skipItemPayloadEnrichment: true,
    });
  } catch (err) {
    const notFound = isProposalNotFoundError(err);
    const msg = err instanceof Error ? err.message : String(err);
    return {
      mutatedLiveInventory: false,
      result: {
        proposalId,
        shopId: null,
        outcome: 'error',
        applied: false,
        verified: false,
        expectedVersion,
        previousVersion: null,
        newVersion: null,
        status: null,
        applicationStatus: null,
        coverageStatus: null,
        reconciliationStatus: null,
        counts: createEmptyCounts(),
        code: notFound ? 'PROPOSAL_NOT_FOUND' : 'PROPOSAL_LOAD_FAILED',
        error: msg,
      },
    };
  }

  const proposal = firstPage.proposal as Record<string, any>;
  const dims = normalizeProposalStatusDimensions(proposal);
  const allItems = Array.isArray(firstPage.items) ? firstPage.items : [];
  const actionableItems = allItems.filter((item: any) => isActionableProposalAction(item?.action));
  const unchangedItems = allItems.filter((item: any) => !isActionableProposalAction(item?.action));
  const actionBreakdown = countActionableItemsByAction(actionableItems);
  const report = (firstPage as any).report ?? null;

  const firstPageEntries: any[] = Array.isArray((firstPage as any).entries)
    ? [...(firstPage as any).entries]
    : [];

  const counts: McpProposalActionCounts = {
    totalActionableItems: actionableItems.length,
    add: actionBreakdown.add,
    update: actionBreakdown.update,
    delist: actionBreakdown.delist,
    appliedItems: 0,
    pendingItemsRemaining: actionableItems.filter(
      (i: any) => !i?.status || i.status === 'pending'
    ).length,
    rejectedItems: actionableItems.filter((i: any) => i?.status === 'rejected').length,
    unchangedItems: unchangedItems.length,
    reportEntriesScanned: firstPageEntries.length,
    reportPagesScanned: report ? 1 : 0,
    unresolvedReportEntries: firstPageEntries.filter((e) => e?.disposition === 'unresolved').length,
    excludedReportEntries: firstPageEntries.filter((e) => e?.disposition === 'excluded').length,
  };

  const buildBaseResult = (
    outcome: McpProposalOutcome,
    extra: Partial<McpApplyProposalResult>
  ): McpApplyProposalResult => ({
    proposalId,
    shopId: typeof proposal?.shop_id === 'string' ? proposal.shop_id : null,
    outcome,
    applied: false,
    verified: false,
    expectedVersion,
    previousVersion: dims.version,
    newVersion: null,
    status: proposal?.status ? String(proposal.status) : null,
    applicationStatus: dims.applicationStatus,
    coverageStatus: dims.coverageStatus,
    reconciliationStatus: dims.reconciliationStatus,
    counts: { ...counts },
    ...extra,
  });

  // 2. Require proposal status === 'pending' (explicit no-replay & no partial/closed proposals)
  if (proposal?.status !== 'pending') {
    const statusStr = String(proposal?.status ?? 'unknown');
    if (statusStr === 'applied') {
      return {
        mutatedLiveInventory: false,
        result: buildBaseResult('skipped', {
          code: 'ALREADY_APPLIED',
          error: `Proposal '${proposalId}' is already applied (version ${dims.version}); replay is not permitted.`,
        }),
      };
    }
    if (statusStr === 'partially_applied') {
      return {
        mutatedLiveInventory: false,
        result: buildBaseResult('skipped', {
          code: 'PARTIAL_PROPOSAL_REJECTED',
          error: `Proposal '${proposalId}' has status 'partially_applied'; partial proposals cannot be applied via MCP.`,
        }),
      };
    }
    if (statusStr === 'reviewing') {
      return {
        mutatedLiveInventory: false,
        result: buildBaseResult('skipped', {
          code: 'PROPOSAL_IN_PROGRESS',
          error: `Proposal '${proposalId}' is currently being reviewed/applied (status='reviewing').`,
        }),
      };
    }
    return {
      mutatedLiveInventory: false,
      result: buildBaseResult('skipped', {
        code: 'INVALID_PROPOSAL_STATUS',
        error: `Proposal '${proposalId}' has status '${statusStr}' (expected 'pending').`,
      }),
    };
  }

  // 3. Require application_status === 'pending' (explicitly reject failed, partial, applied, rejected, not_applicable)
  if (dims.applicationStatus !== 'pending') {
    if (dims.applicationStatus === 'failed') {
      return {
        mutatedLiveInventory: false,
        result: buildBaseResult('skipped', {
          code: 'APPLICATION_FAILED',
          error: `Proposal '${proposalId}' has application_status='failed'; failed proposals cannot be applied via MCP.`,
        }),
      };
    }
    if (dims.applicationStatus === 'partially_applied') {
      return {
        mutatedLiveInventory: false,
        result: buildBaseResult('skipped', {
          code: 'APPLICATION_PARTIAL',
          error: `Proposal '${proposalId}' has application_status='partially_applied'; partial proposals cannot be applied via MCP.`,
        }),
      };
    }
    if (dims.applicationStatus === 'applied') {
      return {
        mutatedLiveInventory: false,
        result: buildBaseResult('skipped', {
          code: 'ALREADY_APPLIED',
          error: `Proposal '${proposalId}' has application_status='applied'; replay is not permitted.`,
        }),
      };
    }
    return {
      mutatedLiveInventory: false,
      result: buildBaseResult('skipped', {
        code: 'APPLICATION_NOT_PENDING',
        error: `Proposal '${proposalId}' has application_status='${dims.applicationStatus}' (expected 'pending').`,
      }),
    };
  }

  // 4. Failed coverage is not eligible. Partial coverage is not a partial application.
  const effectiveCoverageStatus =
    typeof report?.coverage?.status === 'string' ? report.coverage.status : dims.coverageStatus;
  if (dims.coverageStatus === 'failed' || effectiveCoverageStatus === 'failed') {
    return {
      mutatedLiveInventory: false,
      result: buildBaseResult('skipped', {
        code: 'COVERAGE_FAILED',
        error: `Proposal '${proposalId}' has failed coverage status; failed crawls cannot be applied via MCP.`,
      }),
    };
  }
  // 5. Optimistic lock expectedVersion pre-check
  if (expectedVersion !== dims.version) {
    return {
      mutatedLiveInventory: false,
      result: buildBaseResult('skipped', {
        code: 'VERSION_CONFLICT',
        error: `Stale expectedVersion for proposal '${proposalId}': expected ${expectedVersion}, current version is ${dims.version}.`,
        details: { expectedVersion, currentVersion: dims.version },
      }),
    };
  }

  // 6. Paginate through ALL pages of current reconciliation report entries (not historic shop flags)
  const allEntries: any[] = [...firstPageEntries];
  let pagination = (firstPage as any).entriesPagination ?? null;
  let pagesFetched = report || firstPageEntries.length > 0 ? 1 : 0;
  let lastOffset = 0;

  while (pagination?.hasMore) {
    if (pagesFetched >= MAX_REPORT_ENTRY_PAGES) {
      counts.reportEntriesScanned = allEntries.length;
      counts.reportPagesScanned = pagesFetched;
      return {
        mutatedLiveInventory: false,
        result: buildBaseResult('error', {
          code: 'REPORT_PAGINATION_LIMIT_EXCEEDED',
          error: `Proposal '${proposalId}' exceeded maximum reconciliation report page scan limit (${MAX_REPORT_ENTRY_PAGES}).`,
        }),
      };
    }

    const pageLimit =
      typeof pagination.limit === 'number' && pagination.limit > 0
        ? pagination.limit
        : REPORT_ENTRIES_PAGE_SIZE;
    const nextOffset =
      typeof pagination.nextOffset === 'number' ? pagination.nextOffset : lastOffset + pageLimit;
    if (nextOffset <= lastOffset || nextOffset !== allEntries.length) {
      counts.reportEntriesScanned = allEntries.length;
      counts.reportPagesScanned = pagesFetched;
      return {
        mutatedLiveInventory: false,
        result: buildBaseResult('error', {
          code: 'REPORT_PAGINATION_STALLED',
          error: `Pagination stalled while scanning reconciliation report entries for proposal '${proposalId}'.`,
        }),
      };
    }

    let nextPage: Awaited<ReturnType<typeof ChangeProposalService.getProposalById>>;
    try {
      nextPage = await ChangeProposalService.getProposalById(proposalId, {
        entriesLimit: pageLimit,
        entriesOffset: nextOffset,
        skipItemPayloadEnrichment: true,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        mutatedLiveInventory: false,
        result: buildBaseResult('error', {
          code: 'PROPOSAL_LOAD_FAILED',
          error: `Failed loading reconciliation report page at offset ${nextOffset}: ${msg}`,
        }),
      };
    }

    const pageEntries = Array.isArray((nextPage as any).entries) ? (nextPage as any).entries : [];
    allEntries.push(...pageEntries);
    pagination = (nextPage as any).entriesPagination ?? null;
    lastOffset = nextOffset;
    pagesFetched += 1;
  }

  if (!report || !pagination || pagination.total !== allEntries.length ||
      firstPage.entriesPagination?.total !== allEntries.length) {
    return {
      mutatedLiveInventory: false,
      result: buildBaseResult('skipped', {
        code: 'INCOMPLETE_REPORT', error: 'Could not verify every current report entry.',
      }),
    };
  }
  const unresolvedEntries = allEntries.filter((e) => e?.disposition === 'unresolved');
  const excludedEntries = allEntries.filter((e) => e?.disposition === 'excluded');
  counts.reportEntriesScanned = allEntries.length;
  counts.reportPagesScanned = pagesFetched;
  counts.unresolvedReportEntries = unresolvedEntries.length;
  counts.excludedReportEntries = excludedEntries.length;

  const fallbackServerUnresolvedCount =
    allEntries.length === 0 ? Number(report?.serverCounts?.unresolvedModels ?? 0) : 0;

  if (unresolvedEntries.length > 0 || fallbackServerUnresolvedCount > 0) {
    const unresolvedCount =
      unresolvedEntries.length > 0 ? unresolvedEntries.length : fallbackServerUnresolvedCount;
    counts.unresolvedReportEntries = unresolvedCount;
    const unresolvedEntryKeys = unresolvedEntries
      .map((e) => e?.entryKey || e?.id || `${e?.brand ?? ''} ${e?.model ?? ''}`.trim())
      .filter(Boolean);

    return {
      mutatedLiveInventory: false,
      result: buildBaseResult('skipped', {
        code: 'UNRESOLVED_REPORT_ENTRIES',
        error: `Proposal '${proposalId}' has ${unresolvedCount} current unresolved reconciliation report entr${
          unresolvedCount === 1 ? 'y' : 'ies'
        } across ${pagesFetched} scanned page(s); resolve before applying via MCP.`,
        details: {
          unresolvedCount,
          reportPagesScanned: pagesFetched,
          unresolvedEntryKeys,
        },
      }),
    };
  }

  // 7. Require non-empty actionable items, all pending, and exact complete approvedItemIds match
  if (actionableItems.length === 0) {
    return {
      mutatedLiveInventory: false,
      result: buildBaseResult('skipped', {
        code: 'NO_ACTIONABLE_ITEMS',
        error: `Proposal '${proposalId}' has no actionable items to apply.`,
      }),
    };
  }

  const nonPendingActionableItems = actionableItems.filter(
    (item: any) => item?.status !== 'pending'
  );
  if (nonPendingActionableItems.length > 0) {
    return {
      mutatedLiveInventory: false,
      result: buildBaseResult('skipped', {
        code: 'NON_PENDING_ITEMS',
        error: `Proposal '${proposalId}' has ${nonPendingActionableItems.length} non-pending actionable item(s); all actionable items must be pending.`,
        details: {
          nonPendingItems: nonPendingActionableItems.map((i: any) => ({
            id: i.id,
            status: i.status,
          })),
        },
      }),
    };
  }

  const pendingIdMap = new Map<string, string>();
  for (const item of actionableItems) {
    const id = String(item.id);
    pendingIdMap.set(id.toLowerCase(), id);
  }
  const providedIdMap = new Map<string, string>();
  for (const id of approvedItemIds) {
    providedIdMap.set(id.toLowerCase(), id);
  }

  const missingItemIds: string[] = [];
  for (const [normId, originalId] of pendingIdMap.entries()) {
    if (!providedIdMap.has(normId)) {
      missingItemIds.push(originalId);
    }
  }
  const unexpectedItemIds: string[] = [];
  for (const [normId, originalId] of providedIdMap.entries()) {
    if (!pendingIdMap.has(normId)) {
      unexpectedItemIds.push(originalId);
    }
  }

  if (missingItemIds.length > 0 || unexpectedItemIds.length > 0) {
    const parts: string[] = [];
    if (missingItemIds.length > 0) {
      parts.push(`missing ${missingItemIds.length} pending item(s)`);
    }
    if (unexpectedItemIds.length > 0) {
      parts.push(`${unexpectedItemIds.length} unexpected/non-pending item(s)`);
    }
    return {
      mutatedLiveInventory: false,
      result: buildBaseResult('skipped', {
        code: 'APPROVED_ITEM_IDS_MISMATCH',
        error: `approvedItemIds must exactly match all pending actionable items on proposal '${proposalId}' (${parts.join(
          ', '
        )}).`,
        details: {
          expectedPendingCount: actionableItems.length,
          providedCount: approvedItemIds.length,
          ...(missingItemIds.length > 0 ? { missingItemIds } : {}),
          ...(unexpectedItemIds.length > 0 ? { unexpectedItemIds } : {}),
        },
      }),
    };
  }

  // 8. Delegate to ChangeProposalService.apply (preserving existing audit, stale checks, CAS, and candidate transitions)
  let applyResult: Awaited<ReturnType<typeof ChangeProposalService.apply>>;
  try {
    applyResult = await ChangeProposalService.apply(proposalId, approvedItemIds, {
      expectedVersion,
      requirePendingApplication: true,
      notes: resolvedNotes,
    });
  } catch (err) {
    const classified = classifyApplyError(err);
    return {
      mutatedLiveInventory: false,
      result: buildBaseResult('error', {
        code: classified.code,
        error: classified.message,
      }),
    };
  }

  const mutatedLiveInventory = Number(applyResult?.appliedCount ?? 0) > 0;

  // 9. Post-apply verification: confirm persisted proposal & item states in DB
  let verifiedDetail: Awaited<ReturnType<typeof ChangeProposalService.getProposalById>>;
  try {
    verifiedDetail = await ChangeProposalService.getProposalById(proposalId, {
      entriesLimit: 1,
      entriesOffset: 0,
      skipItemPayloadEnrichment: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      mutatedLiveInventory,
      result: buildBaseResult('error', {
        applied: mutatedLiveInventory,
        verified: false,
        newVersion: applyResult?.version ?? null,
        status: applyResult?.status ?? null,
        applicationStatus: applyResult?.applicationStatus ?? null,
        counts: {
          ...counts,
          appliedItems: Number(applyResult?.appliedCount ?? 0),
        },
        code: 'POST_APPLY_VERIFICATION_FAILED',
        error: `Proposal applied but post-apply verification read failed: ${msg}`,
      }),
    };
  }

  const verifiedProposal = verifiedDetail.proposal as Record<string, any>;
  const verifiedDims = normalizeProposalStatusDimensions(verifiedProposal);
  const verifiedItems = Array.isArray(verifiedDetail.items) ? verifiedDetail.items : [];
  const verifiedActionableItems = verifiedItems.filter((i: any) =>
    isActionableProposalAction(i?.action)
  );
  const verifiedAppliedCount = verifiedActionableItems.filter(
    (i: any) => i?.status === 'applied'
  ).length;
  const verifiedPendingCount = verifiedActionableItems.filter(
    (i: any) => !i?.status || i.status === 'pending'
  ).length;
  const verifiedRejectedCount = verifiedActionableItems.filter(
    (i: any) => i?.status === 'rejected'
  ).length;

  const verifiedCounts: McpProposalActionCounts = {
    ...counts,
    appliedItems: verifiedAppliedCount,
    pendingItemsRemaining: verifiedPendingCount,
    rejectedItems: verifiedRejectedCount,
  };

  const verificationFailures: string[] = [];
  const appliedIds = new Set(verifiedActionableItems.map(item => item.id));
  if (verifiedProposal.id !== proposalId || appliedIds.size !== approvedItemIds.length ||
      approvedItemIds.some(id => !appliedIds.has(id))) {
    verificationFailures.push('Persisted item IDs do not match the reviewed proposal');
  }
  if (applyResult?.success !== true) {
    verificationFailures.push('applyResult.success was not true');
  }
  if (applyResult?.status !== 'applied') {
    verificationFailures.push(`applyResult.status was '${String(applyResult?.status)}'`);
  }
  if (applyResult?.applicationStatus !== 'applied') {
    verificationFailures.push(
      `applyResult.applicationStatus was '${String(applyResult?.applicationStatus)}'`
    );
  }
  if (applyResult?.appliedCount !== actionableItems.length) {
    verificationFailures.push(
      `applyResult.appliedCount (${String(applyResult?.appliedCount)}) !== expected (${actionableItems.length})`
    );
  }
  if (verifiedProposal?.status !== 'applied') {
    verificationFailures.push(
      `persisted proposal.status was '${String(verifiedProposal?.status)}'`
    );
  }
  if (verifiedDims.applicationStatus !== 'applied') {
    verificationFailures.push(
      `persisted application_status was '${verifiedDims.applicationStatus}'`
    );
  }
  if (
    typeof verifiedDims.version !== 'number' ||
    verifiedDims.version <= expectedVersion ||
    (typeof applyResult?.version === 'number' && verifiedDims.version !== applyResult.version)
  ) {
    verificationFailures.push(
      `persisted version (${String(verifiedDims.version)}) did not advance cleanly from ${expectedVersion}`
    );
  }
  if (verifiedAppliedCount !== actionableItems.length || verifiedPendingCount > 0 || verifiedRejectedCount > 0) {
    verificationFailures.push(
      `persisted actionable item statuses inconsistent (applied=${verifiedAppliedCount}, pending=${verifiedPendingCount}, rejected=${verifiedRejectedCount}, expected=${actionableItems.length})`
    );
  }

  if (verificationFailures.length > 0) {
    return {
      mutatedLiveInventory,
      result: {
        proposalId,
        shopId: typeof verifiedProposal?.shop_id === 'string' ? verifiedProposal.shop_id : null,
        outcome: 'error',
        applied: mutatedLiveInventory,
        verified: false,
        expectedVersion,
        previousVersion: dims.version,
        newVersion: verifiedDims.version,
        status: verifiedProposal?.status ? String(verifiedProposal.status) : null,
        applicationStatus: verifiedDims.applicationStatus,
        coverageStatus: verifiedDims.coverageStatus,
        reconciliationStatus: verifiedDims.reconciliationStatus,
        counts: verifiedCounts,
        code: 'POST_APPLY_VERIFICATION_FAILED',
        error: `Post-apply verification failed for proposal '${proposalId}': ${verificationFailures.join(
          '; '
        )}`,
        details: { verificationFailures },
      },
    };
  }

  return {
    mutatedLiveInventory: true,
    result: {
      proposalId,
      shopId: typeof verifiedProposal?.shop_id === 'string' ? verifiedProposal.shop_id : null,
      outcome: 'applied',
      applied: true,
      verified: true,
      expectedVersion,
      previousVersion: dims.version,
      newVersion: verifiedDims.version,
      status: String(verifiedProposal.status),
      applicationStatus: verifiedDims.applicationStatus,
      coverageStatus: verifiedDims.coverageStatus,
      reconciliationStatus: verifiedDims.reconciliationStatus,
      counts: verifiedCounts,
    },
  };
}

/**
 * Applies a single explicitly reviewed Change Proposal via admin MCP.
 * Purges public cache whenever live inventory is mutated.
 */
export async function applyChangeProposalViaMcp(
  input: ApplyChangeProposalInput
): Promise<McpApplyProposalSingleResponse> {
  const { result, mutatedLiveInventory } = await executeReviewedProposalApply(input);

  let cachePurged = false;
  if (mutatedLiveInventory) {
    purgePublicCache();
    cachePurged = true;
  }

  return {
    success: result.outcome === 'applied' && result.verified,
    cachePurged,
    ...result,
  };
}

/**
 * Sequentially applies a batch of explicitly reviewed Change Proposals via admin MCP.
 * Rejects intra-batch duplicate proposalIds (no replay), verifies each applied proposal,
 * collects per-proposal counts, skips, and errors, and purges public cache once if any
 * proposal mutated live inventory.
 */
export async function applyChangeProposalsBatchViaMcp(
  input: ApplyChangeProposalsBatchInput
): Promise<McpApplyProposalsBatchResponse> {
  const parsed = applyChangeProposalsBatchSchema.safeParse(input);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    throw new ProposalItemValidationError(
      firstIssue?.message || 'Invalid batch change proposal apply payload.'
    );
  }

  const { proposals, notes: batchNotes } = parsed.data;
  const seenProposalIds = new Set<string>();
  const results: McpApplyProposalResult[] = [];
  const skipped: McpProposalIssueSummary[] = [];
  const errors: McpProposalIssueSummary[] = [];

  let anyLiveMutation = false;
  let appliedProposals = 0;
  let totalAppliedItems = 0;
  const countsByAction = { add: 0, update: 0, delist: 0 };

  for (const proposalInput of proposals) {
    const normalizedId = proposalInput.proposalId.toLowerCase();
    if (seenProposalIds.has(normalizedId)) {
      const dupResult: McpApplyProposalResult = {
        proposalId: proposalInput.proposalId,
        shopId: null,
        outcome: 'skipped',
        applied: false,
        verified: false,
        expectedVersion: proposalInput.expectedVersion,
        previousVersion: null,
        newVersion: null,
        status: null,
        applicationStatus: null,
        coverageStatus: null,
        reconciliationStatus: null,
        counts: createEmptyCounts(),
        code: 'DUPLICATE_PROPOSAL_IN_BATCH',
        error: `Duplicate proposalId '${proposalInput.proposalId}' in batch; replay within the same batch is forbidden.`,
      };
      results.push(dupResult);
      skipped.push({
        proposalId: dupResult.proposalId,
        code: dupResult.code!,
        error: dupResult.error!,
      });
      continue;
    }
    seenProposalIds.add(normalizedId);

    const { result, mutatedLiveInventory } = await executeReviewedProposalApply(
      proposalInput,
      batchNotes
    );
    results.push(result);

    if (mutatedLiveInventory) {
      anyLiveMutation = true;
    }

    if (result.outcome === 'applied' && result.verified) {
      appliedProposals += 1;
      totalAppliedItems += result.counts.appliedItems;
      countsByAction.add += result.counts.add;
      countsByAction.update += result.counts.update;
      countsByAction.delist += result.counts.delist;
    } else if (result.outcome === 'skipped') {
      skipped.push({
        proposalId: result.proposalId,
        code: result.code || 'SKIPPED',
        error: result.error || 'Proposal skipped',
        ...(result.details ? { details: result.details } : {}),
      });
    } else {
      errors.push({
        proposalId: result.proposalId,
        code: result.code || 'APPLY_FAILED',
        error: result.error || 'Proposal failed to apply',
        ...(result.details ? { details: result.details } : {}),
      });
    }
  }

  let cachePurged = false;
  if (anyLiveMutation) {
    purgePublicCache();
    cachePurged = true;
  }

  return {
    success: skipped.length === 0 && errors.length === 0 && appliedProposals === proposals.length,
    cachePurged,
    summary: {
      requestedProposals: proposals.length,
      appliedProposals,
      skippedProposals: skipped.length,
      erroredProposals: errors.length,
      totalAppliedItems,
      countsByAction,
    },
    results,
    skipped,
    errors,
  };
}