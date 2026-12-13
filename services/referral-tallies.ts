import { getSupabaseAdmin } from '@/lib/supabase/admin';
import {
  formatReportingDay,
  getReferralReportingTimeZone,
  type ReferralDailyTallyRecord,
  type ReferralTallyChannel,
  type ReferralTallyEventKind,
} from '@/lib/analytics/referral-tally';

export class ReferralTallyError extends Error {
  readonly status: number;

  constructor(message: string, status: number = 500) {
    super(message);
    this.name = 'ReferralTallyError';
    this.status = status;
  }
}

export interface RecordReferralTallyInput {
  shopId: string;
  eventKind: ReferralTallyEventKind;
  channel: ReferralTallyChannel;
  ga4Eligible: boolean;
  now?: Date;
  timeZone?: string;
}

export interface ListReferralTalliesInput {
  from: string;
  to: string;
  shopId?: string;
  includeMaps?: boolean;
}

interface RawTallyJoinRow {
  reporting_day: string;
  shop_id: string;
  event_kind: ReferralTallyEventKind;
  channel: ReferralTallyChannel;
  total_clicks: number;
  ga4_eligible_clicks: number;
  rental_shops?:
    | { provider_name: string | null }
    | Array<{ provider_name: string | null }>
    | null;
}

function extractShopName(
  joined: RawTallyJoinRow['rental_shops']
): string {
  if (!joined) return '';
  if (Array.isArray(joined)) {
    return joined[0]?.provider_name?.trim() ?? '';
  }
  return joined.provider_name?.trim() ?? '';
}

export const referralTallyService = {
  /**
   * Atomically increments the aggregate daily tally for a shop/channel.
   * Retains no rider IDs, session IDs, or per-click history.
   */
  async recordReferralTally(
    input: RecordReferralTallyInput
  ): Promise<{ reportingDay: string }> {
    const timeZone = input.timeZone ?? getReferralReportingTimeZone();
    const reportingDay = formatReportingDay(input.now ?? new Date(), timeZone);
    const supabase = getSupabaseAdmin();

    const { error } = await supabase.rpc('increment_referral_daily_tally', {
      p_reporting_day: reportingDay,
      p_shop_id: input.shopId,
      p_event_kind: input.eventKind,
      p_channel: input.channel,
      p_ga4_eligible: input.ga4Eligible,
    });

    if (error) {
      if (error.code === '23503' || error.code === '22023') {
        throw new ReferralTallyError('Invalid shop or referral channel', 400);
      }
      throw new ReferralTallyError(
        `Failed to record referral tally: ${error.message}`,
        500
      );
    }

    return { reportingDay };
  },

  /**
   * Lists daily aggregate referral and (optionally) map/directions tallies
   * for an inclusive reporting-day window.
   */
  async listDailyReferralTallies(
    filters: ListReferralTalliesInput
  ): Promise<ReferralDailyTallyRecord[]> {
    const supabase = getSupabaseAdmin();
    let query = supabase
      .from('referral_daily_tallies')
      .select(
        'reporting_day, shop_id, event_kind, channel, total_clicks, ga4_eligible_clicks, rental_shops(provider_name)'
      )
      .gte('reporting_day', filters.from)
      .lte('reporting_day', filters.to)
      .order('reporting_day', { ascending: true })
      .order('shop_id', { ascending: true })
      .order('event_kind', { ascending: false })
      .order('channel', { ascending: true });

    if (filters.shopId) {
      query = query.eq('shop_id', filters.shopId);
    }

    if (filters.includeMaps === false) {
      query = query.eq('event_kind', 'referral');
    }

    const { data, error } = await query;

    if (error) {
      throw new ReferralTallyError(
        `Failed to fetch referral tallies: ${error.message}`,
        500
      );
    }

    const rows = (data ?? []) as unknown as RawTallyJoinRow[];
    return rows.map((row) => ({
      reportingDay: row.reporting_day,
      shopId: row.shop_id,
      shopName: extractShopName(row.rental_shops),
      eventKind: row.event_kind,
      channel: row.channel,
      totalClicks: Number(row.total_clicks ?? 0),
      ga4EligibleClicks: Number(row.ga4_eligible_clicks ?? 0),
    }));
  },
};
