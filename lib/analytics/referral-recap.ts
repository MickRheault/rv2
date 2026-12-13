import {
  getReferralTallyCoverageLabel,
  type ReferralDailyTallyRecord,
  type ReferralTallyMode,
} from './referral-tally';

export const DISCORD_RECAP_TIMEZONE = 'Asia/Bangkok' as const;

export type ReferralRecapSource =
  | {
      status: 'ok';
      rows: readonly ReferralDailyTallyRecord[];
    }
  | {
      status: 'unavailable';
      reason?: string;
    };

export interface ReferralRecapTotals {
  referralClicks: number;
  ga4EligibleClicks: number;
  byChannel: Record<'phone' | 'website' | 'messaging' | 'social' | 'email', number>;
  mapActions: {
    total: number;
    openMap: number;
    directions: number;
  };
}

export interface BuiltReferralRecap {
  reportingDay: string;
  timeZone: typeof DISCORD_RECAP_TIMEZONE;
  coverageMode: ReferralTallyMode;
  coverageLabel: string;
  sourceStatus: 'ok' | 'unavailable';
  isGenuineZero: boolean;
  totals: ReferralRecapTotals | null;
  message: string;
}

const CHANNEL_DISPLAY_ORDER: Array<{
  key: keyof ReferralRecapTotals['byChannel'];
  label: string;
}> = [
  { key: 'website', label: 'Website' },
  { key: 'phone', label: 'Phone' },
  { key: 'messaging', label: 'Messaging' },
  { key: 'social', label: 'Social' },
  { key: 'email', label: 'Email' },
];

/**
 * Build the short daily Discord referral recap for a previous Asia/Bangkok calendar day.
 * - Keeps Maps & Directions strictly separate from Referral Clicks.
 * - Labels coverage mode explicitly (e.g. consent-only).
 * - Clearly distinguishes an unavailable data source from a genuine zero.
 * - Excludes next-morning GA4 actuals (GA4 settles in 24–48h).
 */
export function buildDailyReferralRecap(input: {
  reportingDay: string;
  coverageMode: ReferralTallyMode;
  source: ReferralRecapSource;
}): BuiltReferralRecap {
  const coverageLabel = getReferralTallyCoverageLabel(input.coverageMode);

  if (input.source.status === 'unavailable') {
    const lines = [
      `**GMR Daily Referral Recap — ${input.reportingDay}** (\`00:00–23:59 ${DISCORD_RECAP_TIMEZONE}\`)`,
      `Coverage: ${coverageLabel}`,
      '',
      '⚠️ **GMR tally data unavailable** — counts could not be retrieved for this day. Do not treat this as a genuine zero.',
      '',
      '_Next-morning GA4 actuals are excluded (GA4 settles in 24–48h; reconcile manually against `ga4_eligible_clicks` once available)._',
    ];

    return {
      reportingDay: input.reportingDay,
      timeZone: DISCORD_RECAP_TIMEZONE,
      coverageMode: input.coverageMode,
      coverageLabel,
      sourceStatus: 'unavailable',
      isGenuineZero: false,
      totals: null,
      message: lines.join('\n'),
    };
  }

  const totals: ReferralRecapTotals = {
    referralClicks: 0,
    ga4EligibleClicks: 0,
    byChannel: {
      phone: 0,
      website: 0,
      messaging: 0,
      social: 0,
      email: 0,
    },
    mapActions: {
      total: 0,
      openMap: 0,
      directions: 0,
    },
  };

  for (const row of input.source.rows) {
    if (row.reportingDay !== input.reportingDay) {
      continue;
    }

    if (row.eventKind === 'referral') {
      totals.referralClicks += row.totalClicks;
      totals.ga4EligibleClicks += row.ga4EligibleClicks;
      if (row.channel in totals.byChannel) {
        const channelKey = row.channel as keyof ReferralRecapTotals['byChannel'];
        totals.byChannel[channelKey] += row.totalClicks;
      }
    } else if (row.eventKind === 'map') {
      totals.mapActions.total += row.totalClicks;
      if (row.channel === 'directions') {
        totals.mapActions.directions += row.totalClicks;
      } else {
        totals.mapActions.openMap += row.totalClicks;
      }
    }
  }

  const isGenuineZero = totals.referralClicks === 0;
  const nonZeroChannelParts = CHANNEL_DISPLAY_ORDER.filter(
    ({ key }) => totals.byChannel[key] > 0
  ).map(({ key, label }) => `${label} ${totals.byChannel[key]}`);

  const referralSummaryLine = isGenuineZero
    ? '• **Referral Clicks:** 0 (GA4-eligible: 0) — genuine zero recorded'
    : `• **Referral Clicks:** ${totals.referralClicks} (GA4-eligible: ${totals.ga4EligibleClicks})`;

  const channelBreakdownLine =
    nonZeroChannelParts.length > 0
      ? `• **By channel:** ${nonZeroChannelParts.join(' · ')}`
      : '• **By channel:** None (0 referral clicks)';

  const mapsLine = `• **Maps & Directions (separate):** ${totals.mapActions.total} total (Maps ${totals.mapActions.openMap} · Directions ${totals.mapActions.directions})`;

  const lines = [
    `**GMR Daily Referral Recap — ${input.reportingDay}** (\`00:00–23:59 ${DISCORD_RECAP_TIMEZONE}\`)`,
    `Coverage: ${coverageLabel}`,
    '',
    referralSummaryLine,
    channelBreakdownLine,
    mapsLine,
    '',
    '_Next-morning GA4 actuals are excluded (GA4 settles in 24–48h; reconcile manually against `ga4_eligible_clicks`)._',
  ];

  return {
    reportingDay: input.reportingDay,
    timeZone: DISCORD_RECAP_TIMEZONE,
    coverageMode: input.coverageMode,
    coverageLabel,
    sourceStatus: 'ok',
    isGenuineZero,
    totals,
    message: lines.join('\n'),
  };
}
