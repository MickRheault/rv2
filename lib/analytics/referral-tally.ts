import { z } from 'zod';

export const REFERRAL_TALLY_ENDPOINT = '/api/referrals/tally' as const;
export const DEFAULT_REFERRAL_REPORTING_TIMEZONE = 'Asia/Bangkok' as const;

export const REFERRAL_TALLY_CHANNELS = [
  'phone',
  'website',
  'messaging',
  'social',
  'email',
] as const;

export const MAP_TALLY_CHANNELS = ['open_map', 'directions'] as const;

export type ReferralTallyEventKind = 'referral' | 'map';
export type ReferralTallyChannel =
  | (typeof REFERRAL_TALLY_CHANNELS)[number]
  | (typeof MAP_TALLY_CHANNELS)[number];

/**
 * Counting coverage mode for the independent GMR aggregate tally:
 * - `consent_only` (default): counts only clicks where analytics consent was granted.
 * - `all_traffic`: counts all qualifying clicks (including GA4-declined clicks, tracked with
 *   `ga4Eligible: false`), ONLY to be enabled after privacy/hosting-log review and notice alignment.
 *   Declined clicks are NEVER sent to GA4 in either mode.
 */
export type ReferralTallyMode = 'consent_only' | 'all_traffic';

export interface ReferralTallyBeaconPayload {
  shopId: string;
  eventKind: ReferralTallyEventKind;
  channel: ReferralTallyChannel;
  ga4Eligible: boolean;
}

export interface ReferralDailyTallyRecord {
  reportingDay: string;
  shopId: string;
  shopName: string;
  eventKind: ReferralTallyEventKind;
  channel: ReferralTallyChannel;
  totalClicks: number;
  ga4EligibleClicks: number;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const referralTallyRequestSchema = z
  .discriminatedUnion('eventKind', [
    z.object({
      shopId: z.string().trim().regex(UUID_REGEX, 'shopId must be a valid UUID'),
      eventKind: z.literal('referral'),
      channel: z.enum(REFERRAL_TALLY_CHANNELS),
      ga4Eligible: z.boolean(),
    }),
    z.object({
      shopId: z.string().trim().regex(UUID_REGEX, 'shopId must be a valid UUID'),
      eventKind: z.literal('map'),
      channel: z.enum(MAP_TALLY_CHANNELS),
      ga4Eligible: z.boolean(),
    }),
  ]);

function parseReferralTallyMode(rawValue: string | undefined): ReferralTallyMode {
  const normalized = rawValue?.trim().toLowerCase();
  if (normalized === 'all_traffic') {
    return 'all_traffic';
  }
  return 'consent_only';
}

export function getClientReferralTallyMode(): ReferralTallyMode {
  return parseReferralTallyMode(process.env.NEXT_PUBLIC_GMR_REFERRAL_TALLY_MODE);
}

export function getServerReferralTallyMode(): ReferralTallyMode {
  return parseReferralTallyMode(
    process.env.GMR_REFERRAL_TALLY_MODE ?? process.env.NEXT_PUBLIC_GMR_REFERRAL_TALLY_MODE
  );
}

export function getReferralTallyCoverageLabel(mode: ReferralTallyMode): string {
  if (mode === 'all_traffic') {
    return 'All qualifying traffic (includes GA4-declined clicks; GA4-eligible subset tracked separately)';
  }
  return 'Consent-only (analytics opted-in traffic only)';
}

export function shouldRecordReferralTally(
  mode: ReferralTallyMode,
  ga4Eligible: boolean
): boolean {
  return mode === 'all_traffic' || ga4Eligible;
}

export function getReferralReportingTimeZone(): string {
  const configured = process.env.GMR_REFERRAL_REPORTING_TIMEZONE?.trim();
  if (!configured) {
    return DEFAULT_REFERRAL_REPORTING_TIMEZONE;
  }

  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: configured }).format(new Date());
    return configured;
  } catch {
    return DEFAULT_REFERRAL_REPORTING_TIMEZONE;
  }
}

/**
 * Formats an instant into `YYYY-MM-DD` in the target reporting time zone (default: Asia/Bangkok).
 */
export function formatReportingDay(
  date: Date = new Date(),
  timeZone: string = getReferralReportingTimeZone()
): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;

  if (!year || !month || !day) {
    throw new Error(`Failed to format reporting day for timezone ${timeZone}`);
  }
  return `${year}-${month}-${day}`;
}

/**
 * Shifts a `YYYY-MM-DD` calendar date by `deltaDays` safely in UTC calendar arithmetic (DST-proof).
 */
export function shiftReportingDay(reportingDay: string, deltaDays: number): string {
  const [year, month, day] = reportingDay.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns the previous calendar day (`YYYY-MM-DD`) in the target reporting time zone.
 */
export function getPreviousReportingDay(
  now: Date = new Date(),
  timeZone: string = getReferralReportingTimeZone()
): string {
  const today = formatReportingDay(now, timeZone);
  return shiftReportingDay(today, -1);
}

/**
 * Strict calendar validation for `YYYY-MM-DD` date strings (rejects e.g. `2026-02-30`).
 */
export function isValidReportingDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

const CSV_FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;

/**
 * Escape a CSV cell according to RFC-4180 and neutralize spreadsheet formula injection.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value);

  if (typeof value === 'string' && CSV_FORMULA_PREFIX_REGEX.test(text)) {
    text = `'${text}`;
  }

  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export const REFERRAL_TALLY_CSV_HEADERS = [
  'reporting_day',
  'reporting_timezone',
  'coverage_mode',
  'shop_id',
  'shop_name',
  'event_kind',
  'channel',
  'total_clicks',
  'ga4_eligible_clicks',
] as const;

/**
 * Serialize daily aggregate referral tallies into a private admin CSV.
 * Contains explicit coverage mode and reporting timezone on every row, and zero rider/session data.
 */
export function formatReferralTallyCsv(params: {
  rows: readonly ReferralDailyTallyRecord[];
  coverageMode: ReferralTallyMode;
  reportingTimeZone: string;
}): string {
  const lines: string[] = [REFERRAL_TALLY_CSV_HEADERS.join(',')];

  for (const row of params.rows) {
    lines.push(
      [
        escapeCsvCell(row.reportingDay),
        escapeCsvCell(params.reportingTimeZone),
        escapeCsvCell(params.coverageMode),
        escapeCsvCell(row.shopId),
        escapeCsvCell(row.shopName),
        escapeCsvCell(row.eventKind),
        escapeCsvCell(row.channel),
        escapeCsvCell(row.totalClicks),
        escapeCsvCell(row.ga4EligibleClicks),
      ].join(',')
    );
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Fire-and-forget client tally sender. Never blocks navigation and never depends on GA4 availability.
 */
export function sendReferralTallyBeacon(payload: ReferralTallyBeaconPayload): boolean {
  if (typeof window === 'undefined') return false;

  const mode = getClientReferralTallyMode();
  if (!shouldRecordReferralTally(mode, payload.ga4Eligible)) {
    return false;
  }

  const body = JSON.stringify({
    shopId: payload.shopId,
    eventKind: payload.eventKind,
    channel: payload.channel,
    ga4Eligible: payload.ga4Eligible,
  });

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      const queued = navigator.sendBeacon(REFERRAL_TALLY_ENDPOINT, blob);
      if (queued) {
        return true;
      }
    }
  } catch {
    // Fall through to keepalive fetch fallback
  }

  try {
    if (typeof fetch === 'function') {
      void fetch(REFERRAL_TALLY_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
        credentials: 'omit',
      }).catch(() => {
        // Never surface tally network errors to the rider
      });
      return true;
    }
  } catch {
    // Never throw during link activation
  }

  return false;
}
