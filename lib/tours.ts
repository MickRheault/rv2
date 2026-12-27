import {
  normalizeOutboundUrl,
  resolveShopContactActions,
  type ShopContactAction,
} from '@/lib/analytics/referrals';

export const MAX_PUBLIC_TOURS_PER_SHOP = 50;

export const TOUR_STATUSES = ['draft', 'active', 'unavailable'] as const;
export type TourStatus = (typeof TOUR_STATUSES)[number];

export const TOUR_TYPES = ['guided', 'self_guided', 'rider_training'] as const;
export type TourType = (typeof TOUR_TYPES)[number];

export const TOUR_RIDING_TYPES = ['on_road', 'off_road', 'mixed'] as const;
export type TourRiding = (typeof TOUR_RIDING_TYPES)[number];

export const TOUR_STYLES = ['day_trip', 'multi_day', 'loop', 'enduro', 'scooter'] as const;
export type TourStyle = (typeof TOUR_STYLES)[number];

export const TOUR_BOOKING_MODES = ['request_form', 'outbound_link', 'contact_only'] as const;
export type TourBookingMode = (typeof TOUR_BOOKING_MODES)[number];

export const TOUR_PRICE_BASES = [
  'rental_included',
  'own_bike',
  'pillion',
  'support_vehicle',
  'extra',
  'unknown',
] as const;
export type TourPriceBasis = (typeof TOUR_PRICE_BASES)[number];

export const TOUR_PRICE_UNITS = ['per_person', 'per_rider', 'per_group', 'per_day'] as const;
export type TourPriceUnit = (typeof TOUR_PRICE_UNITS)[number];

export const TOUR_PRICE_ROOMS = ['single_shared', 'single_private', 'twin_shared', 'na'] as const;
export type TourPriceRoom = (typeof TOUR_PRICE_ROOMS)[number];

export const TOUR_EXTRA_UNITS = ['per_day', 'total', 'per_person'] as const;
export type TourExtraUnit = (typeof TOUR_EXTRA_UNITS)[number];

export const TOUR_LEAD_STATUSES = ['new', 'contacted', 'quoted', 'won', 'lost'] as const;
export type TourLeadStatus = (typeof TOUR_LEAD_STATUSES)[number];

export const TOUR_LEAD_NOTIFICATION_STATUSES = ['pending', 'sent', 'failed', 'skipped'] as const;
export type TourLeadNotificationStatus = (typeof TOUR_LEAD_NOTIFICATION_STATUSES)[number];

export type ShopType = 'rental_only' | 'tour_operator' | 'both';

export interface TourPriceRow {
  id?: string;
  tour_id?: string;
  label: string;
  amount: number;
  currency: string;
  basis: TourPriceBasis;
  unit: TourPriceUnit;
  is_from: boolean;
  bike_model?: string | null;
  riders_min?: number | null;
  riders_max?: number | null;
  room?: TourPriceRoom;
  supplier_label?: string | null;
  source_text?: string | null;
  sort_order?: number;
}

export interface TourExtraRow {
  id?: string;
  tour_id?: string;
  name: string;
  amount: number;
  currency: string;
  unit: TourExtraUnit;
  note?: string | null;
  sort_order?: number;
}

export interface PublicShopTour {
  id: string;
  shop_id: string;
  slug: string;
  name: string;
  summary: string | null;
  status: TourStatus;
  bike_included: boolean | null;
  tour_type: TourType | null;
  riding: TourRiding | null;
  style: TourStyle | null;
  duration_days: number | null;
  duration_nights: number | null;
  duration_hours: number | null;
  duration_text: string | null;
  distance_km: number | null;
  group_min: number | null;
  group_max: number | null;
  difficulty: number | null;
  booking_url: string | null;
  booking_mode: TourBookingMode;
  price_note: string | null;
  created_at?: string;
  tour_prices: TourPriceRow[];
}

export interface TourGateInput {
  shop_id?: string | null;
  name?: string | null;
  status?: string | null;
  duration_days?: number | null;
  duration_hours?: number | null;
  price_note?: string | null;
  booking_mode?: string | null;
  tour_prices?: Array<{
    amount?: number | null;
    currency?: string | null;
  }> | null;
}

export type TourCardPriceDisplay =
  | {
      kind: 'priced';
      displayText: string;
      amount: number;
      currency: string;
      unit: TourPriceUnit;
      isFrom: boolean;
      chosen: TourPriceRow;
    }
  | {
      kind: 'on_request';
      displayText: 'Price on request';
      note: string | null;
    };

export type TourBookingAction =
  | { mode: 'outbound_link'; href: string }
  | { mode: 'contact_only'; actions: ShopContactAction[] }
  | { mode: 'request_form' };

const ISO_CURRENCY_REGEX = /^[A-Z]{3}$/;

export function isValidTourPriceRow(
  price: { amount?: number | null; currency?: string | null } | null | undefined
): boolean {
  if (!price) return false;
  const amount = Number(price.amount);
  if (!Number.isFinite(amount) || amount <= 0) return false;
  if (typeof price.currency !== 'string') return false;
  return ISO_CURRENCY_REGEX.test(price.currency.trim());
}

/**
 * Display Gate: returns true iff a Tour is complete enough to render publicly.
 */
export function isTourPubliclyEligible(tour: TourGateInput | null | undefined): boolean {
  if (!tour) return false;
  if (tour.status !== 'active') return false;
  if (typeof tour.name !== 'string' || tour.name.trim().length === 0) return false;
  if (!tour.shop_id || typeof tour.shop_id !== 'string' || tour.shop_id.trim().length === 0) {
    return false;
  }

  const hasDays = typeof tour.duration_days === 'number' && Number.isFinite(tour.duration_days) && tour.duration_days > 0;
  const hasHours = typeof tour.duration_hours === 'number' && Number.isFinite(tour.duration_hours) && tour.duration_hours > 0;
  if (!hasDays && !hasHours) return false;

  const hasValidPrice =
    Array.isArray(tour.tour_prices) && tour.tour_prices.some((p) => isValidTourPriceRow(p));
  const hasPriceNote = typeof tour.price_note === 'string' && tour.price_note.trim().length > 0;
  const isContactOnly = tour.booking_mode === 'contact_only';

  return hasValidPrice || hasPriceNote || isContactOnly;
}

/**
 * Derives Shop Type strictly on read from active fleet count and active eligible tour count.
 */
export function deriveShopType(fleetCount: number, activeTourCount: number): ShopType {
  const safeFleet = Number.isFinite(fleetCount) && fleetCount > 0 ? fleetCount : 0;
  const safeTours = Number.isFinite(activeTourCount) && activeTourCount > 0 ? activeTourCount : 0;

  if (safeFleet > 0 && safeTours > 0) return 'both';
  if (safeFleet === 0 && safeTours > 0) return 'tour_operator';
  return 'rental_only';
}

export function formatTourPriceUnit(unit: TourPriceUnit): string {
  switch (unit) {
    case 'per_person':
      return 'per person';
    case 'per_rider':
      return 'per rider';
    case 'per_group':
      return 'per group';
    case 'per_day':
      return 'per day';
  }
}

export function formatTourPriceAmount(amount: number, currency: string): string {
  const normalizedCurrency = currency.trim().toUpperCase();
  const fractionDigits = Number.isInteger(amount) ? 0 : 2;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: normalizedCurrency,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(amount);
  } catch {
    const formattedNumber = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(amount);
    return `${normalizedCurrency} ${formattedNumber}`;
  }
}

/**
 * Selects the headline Tour Price for a Tour Card without currency conversion or daily division.
 */
export function selectCardDisplayPrice(
  prices: TourPriceRow[] | null | undefined,
  priceNote: string | null | undefined
): TourCardPriceDisplay {
  const validPrices = (prices ?? [])
    .filter((p) => isValidTourPriceRow(p))
    .map((p) => ({
      ...p,
      amount: Number(p.amount),
      currency: p.currency.trim().toUpperCase(),
    }));

  if (validPrices.length === 0) {
    return {
      kind: 'on_request',
      displayText: 'Price on request',
      note: priceNote?.trim() || null,
    };
  }

  const rentalIncludedPool = validPrices.filter((p) => p.basis === 'rental_included');
  const fallbackPrimaryPool = validPrices.filter(
    (p) => p.basis === 'own_bike' || p.basis === 'unknown'
  );
  const pool =
    rentalIncludedPool.length > 0
      ? rentalIncludedPool
      : fallbackPrimaryPool.length > 0
        ? fallbackPrimaryPool
        : validPrices;

  const sorted = [...pool].sort((a, b) => {
    if (a.amount !== b.amount) return a.amount - b.amount;
    const sortA = a.sort_order ?? 0;
    const sortB = b.sort_order ?? 0;
    if (sortA !== sortB) return sortA - sortB;
    if (a.is_from !== b.is_from) return a.is_from ? -1 : 1;
    return 0;
  });

  const chosen = sorted[0];
  const isFrom = chosen.is_from === true || validPrices.length > 1;
  const formattedAmount = formatTourPriceAmount(chosen.amount, chosen.currency);
  const unitPhrase = formatTourPriceUnit(chosen.unit);
  const displayText = `${isFrom ? 'From ' : ''}${formattedAmount} ${unitPhrase}`;

  return {
    kind: 'priced',
    displayText,
    amount: chosen.amount,
    currency: chosen.currency,
    unit: chosen.unit,
    isFrom,
    chosen,
  };
}

/**
 * Formats Tour duration strictly from stored structured fields without inventing nights or hours.
 */
export function formatTourDuration(tour: {
  duration_days?: number | null;
  duration_nights?: number | null;
  duration_hours?: number | null;
}): string {
  const days =
    typeof tour.duration_days === 'number' && Number.isFinite(tour.duration_days) && tour.duration_days > 0
      ? tour.duration_days
      : null;
  const nights =
    typeof tour.duration_nights === 'number' && Number.isFinite(tour.duration_nights) && tour.duration_nights >= 0
      ? tour.duration_nights
      : null;
  const hours =
    typeof tour.duration_hours === 'number' && Number.isFinite(tour.duration_hours) && tour.duration_hours > 0
      ? tour.duration_hours
      : null;

  if (days !== null && nights !== null && nights > 0) {
    const dayLabel = days === 1 ? '1 day' : `${days} days`;
    const nightLabel = nights === 1 ? '1 night' : `${nights} nights`;
    return `${dayLabel} · ${nightLabel}`;
  }
  if (days !== null) {
    return days === 1 ? '1 day' : `${days} days`;
  }
  if (hours !== null) {
    return hours === 1 ? '1 hour' : `${hours} hours`;
  }
  return '';
}

/**
 * Resolves the Tour Booking Mode action for a Tour + Shop.
 */
export function resolveTourBookingAction(
  tour: {
    booking_mode?: TourBookingMode | string | null;
    booking_url?: string | null;
  },
  shop: {
    phone?: string | null;
    website?: string | null;
  }
): TourBookingAction {
  if (tour.booking_mode === 'outbound_link') {
    const normalized = normalizeOutboundUrl(tour.booking_url);
    if (normalized && /^https?:\/\//i.test(normalized)) {
      return { mode: 'outbound_link', href: normalized };
    }
    return { mode: 'request_form' };
  }

  if (tour.booking_mode === 'contact_only') {
    return {
      mode: 'contact_only',
      actions: resolveShopContactActions({
        phone: shop.phone,
        website: shop.website,
      }),
    };
  }

  return { mode: 'request_form' };
}

export function formatTourTypeLabel(tourType: TourType | null | undefined): string | null {
  switch (tourType) {
    case 'guided':
      return 'Guided';
    case 'self_guided':
      return 'Self-guided';
    case 'rider_training':
      return 'Rider training';
    default:
      return null;
  }
}

export function formatTourRidingLabel(riding: TourRiding | null | undefined): string | null {
  switch (riding) {
    case 'on_road':
      return 'On-road';
    case 'off_road':
      return 'Off-road';
    case 'mixed':
      return 'Mixed';
    default:
      return null;
  }
}

export function formatTourGroupSize(
  groupMin: number | null | undefined,
  groupMax: number | null | undefined
): string | null {
  const min = typeof groupMin === 'number' && groupMin > 0 ? groupMin : null;
  const max = typeof groupMax === 'number' && groupMax > 0 ? groupMax : null;
  if (min !== null && max !== null) {
    return min === max ? `${min} ${min === 1 ? 'rider' : 'riders'}` : `${min}–${max} riders`;
  }
  if (min !== null) {
    return `Min ${min} ${min === 1 ? 'rider' : 'riders'}`;
  }
  if (max !== null) {
    return `Up to ${max} ${max === 1 ? 'rider' : 'riders'}`;
  }
  return null;
}

export function normalizeTourNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function slugifyTourSlug(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

// ============================================================================
// Migration Parsing Utilities (parity with 20261227010000_migrate_rental_shop_tours.sql)
// ============================================================================

const CURRENCY_SYMBOL_MAP: Record<string, string> = {
  '€': 'EUR',
  '$': 'USD',
  'US$': 'USD',
  '฿': 'THB',
  '£': 'GBP',
  '₫': 'VND',
};

export function normalizeTourCurrency(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return null;
  if (CURRENCY_SYMBOL_MAP[trimmed]) {
    return CURRENCY_SYMBOL_MAP[trimmed];
  }
  if (ISO_CURRENCY_REGEX.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export interface ParsedLegacyTourDuration {
  duration_days: number | null;
  duration_nights: number | null;
  duration_hours: number | null;
  duration_text: string | null;
}

export function parseLegacyTourDuration(
  rawDurationText: string | null | undefined
): ParsedLegacyTourDuration {
  const durationText = typeof rawDurationText === 'string' ? rawDurationText.trim() || null : null;
  if (!durationText) {
    return {
      duration_days: null,
      duration_nights: null,
      duration_hours: null,
      duration_text: null,
    };
  }

  // Reject fractional durations ("1.5 days", "2,5 hrs"), numeric ranges ("3-5 days",
  // "3–5 days", "3 to 5 days", "3 or 5 days", "1/2 day"), open-ended ("3+ days"),
  // and multi-option unit phrases ("3 days or 5 days").
  const isAmbiguous =
    /\d+[.,]\d+/.test(durationText) ||
    /\d+\s*(?:[-–—/]|\bto\b|\bor\b)\s*\d+/i.test(durationText) ||
    /\d+\s*\+/.test(durationText) ||
    /\b(?:days?|nights?|hours?|hrs?)\b.*\b(?:to|or)\b.*\b(?:days?|nights?|hours?|hrs?)\b/i.test(
      durationText
    );

  if (isAmbiguous) {
    return {
      duration_days: null,
      duration_nights: null,
      duration_hours: null,
      duration_text: durationText,
    };
  }

  const daysMatches = Array.from(durationText.matchAll(/\b(\d+)\s*days?\b/gi));
  const nightsMatches = Array.from(durationText.matchAll(/\b(\d+)\s*nights?\b/gi));
  const hoursMatches = Array.from(durationText.matchAll(/\b(\d+)\s*(?:hours?|hrs?)\b/gi));

  if (daysMatches.length > 1 || nightsMatches.length > 1 || hoursMatches.length > 1) {
    return {
      duration_days: null,
      duration_nights: null,
      duration_hours: null,
      duration_text: durationText,
    };
  }

  let duration_days: number | null = null;
  let duration_nights: number | null = null;
  let duration_hours: number | null = null;

  if (daysMatches.length === 1) {
    const parsed = Number.parseInt(daysMatches[0][1], 10);
    if (parsed > 0) duration_days = parsed;
  } else if (/(?:^|[^a-z])full\s+day(?:[^a-z]|$)/i.test(durationText)) {
    duration_days = 1;
  }

  if (nightsMatches.length === 1) {
    const parsed = Number.parseInt(nightsMatches[0][1], 10);
    if (parsed >= 0) duration_nights = parsed;
  }

  if (hoursMatches.length === 1) {
    const parsed = Number.parseInt(hoursMatches[0][1], 10);
    if (parsed > 0) duration_hours = parsed;
  }

  return {
    duration_days,
    duration_nights,
    duration_hours,
    duration_text: durationText,
  };
}

export interface ParsedLegacyTourPrice {
  label: string;
  amount: number;
  currency: string;
  basis: 'unknown';
  unit: TourPriceUnit;
  is_from: boolean;
  source_text: string;
}

const CURRENCY_TOKEN_REGEX =
  /(US\$|[$€£฿₫]|\b(?:USD|EUR|GBP|THB|VND|AUD|CAD|JPY|NZD|CHF|IDR|MYR|PHP|INR|MXN|MAD|ZAR|TRY|NPR)\b)/gi;

const UNAMBIGUOUS_PRICE_NUMBER_REGEX = /^(?:\d+(?:\.\d{1,2})?|\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?)$/;

export function parseLegacyTourPrice(
  rawPriceText: string | null | undefined,
  rawCurrency?: string | null
): { price: ParsedLegacyTourPrice | null; price_note: string | null } {
  const priceText = typeof rawPriceText === 'string' ? rawPriceText.trim() || null : null;
  if (!priceText) {
    return { price: null, price_note: null };
  }

  const columnCurrency = normalizeTourCurrency(rawCurrency);
  const currencyTokens = Array.from(priceText.matchAll(CURRENCY_TOKEN_REGEX), (m) => m[1]);
  const textCurrency =
    currencyTokens.length === 1 ? normalizeTourCurrency(currencyTokens[0]) : null;

  let currency: string | null = columnCurrency;
  if (
    currencyTokens.length > 1 ||
    (columnCurrency !== null && textCurrency !== null && columnCurrency !== textCurrency)
  ) {
    currency = null;
  } else if (currency === null) {
    currency = textCurrency;
  }

  let unit: TourPriceUnit | null = null;
  let unitMatchCount = 0;
  if (/(?:per\s+person|\/\s*person\b|\bpp\b)/i.test(priceText)) {
    unit = 'per_person';
    unitMatchCount += 1;
  }
  if (/(?:per\s+rider|\/\s*rider\b)/i.test(priceText)) {
    unit = 'per_rider';
    unitMatchCount += 1;
  }
  if (/(?:per\s+group|\/\s*group\b)/i.test(priceText)) {
    unit = 'per_group';
    unitMatchCount += 1;
  }
  if (/(?:per\s+day|\/\s*day\b)/i.test(priceText)) {
    unit = 'per_day';
    unitMatchCount += 1;
  }
  if (unitMatchCount !== 1) {
    unit = null;
  }

  const numberMatches = priceText.match(/\d+(?:[.,]\d+)*/g) ?? [];
  const looksLikeRange = /(?:\bto\b|[–—-])\s*(?:US\$|[$€£฿₫])?\s*\d/i.test(priceText);

  if (numberMatches.length === 1 && currency && unit && !looksLikeRange) {
    const rawNumber = numberMatches[0];
    // Reject European decimal commas (e.g. "12,50") and ambiguous grouping (e.g. "1.250")
    if (UNAMBIGUOUS_PRICE_NUMBER_REGEX.test(rawNumber)) {
      const cleaned = rawNumber.replace(/,/g, '');
      const amount = Number.parseFloat(cleaned);
      if (Number.isFinite(amount) && amount > 0) {
        const is_from = /^\s*(?:starting\s+from|starting\s+at|from|desde)\b/i.test(priceText);
        return {
          price: {
            label: priceText,
            amount,
            currency,
            basis: 'unknown',
            unit,
            is_from,
            source_text: rawPriceText ?? priceText,
          },
          price_note: null,
        };
      }
    }
  }

  return {
    price: null,
    price_note: priceText,
  };
}

/**
 * Escapes a single CSV cell value and neutralizes spreadsheet formula injection
 * (leading =, +, -, @, tab, or carriage return).
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
