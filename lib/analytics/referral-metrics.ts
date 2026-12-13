import {
  SHOP_MAP_CLICK_EVENT,
  SHOP_REFERRAL_CLICK_EVENT,
  type MapAction,
  type ReferralChannel,
} from './referrals';

export interface Ga4ReferralEventRow {
  eventName: string;
  gaSessionId: string;
  shopId?: string | null;
  referralChannel?: ReferralChannel | string | null;
  mapAction?: MapAction | string | null;
}

export interface ReferralCountSummary {
  referralClicks: number;
  referringSessions: number;
}

export interface Ga4ReferralMetricsSummary {
  sitewide: ReferralCountSummary;
  byShop: Record<string, ReferralCountSummary>;
  byChannel: Record<string, ReferralCountSummary>;
  mapActions: {
    total: number;
    openMap: number;
    directions: number;
  };
  ignoredEvents: number;
}

/**
 * Summarize curated GA4 referral metrics from GA4-derived event rows.
 *
 * Rules enforced:
 * - Only curated `shop_referral_click` events count toward Referral Clicks and Referring Sessions.
 * - Generic GA4 outbound `click` events are excluded and never mixed into curated totals.
 * - `shop_map_click` events are reported separately under `mapActions`.
 * - Referring Sessions are deduplicated by GA4 session ID independently at sitewide, per-shop,
 *   and per-channel scopes — per-shop session totals are never summed into the sitewide total.
 */
export function summarizeGa4ReferralMetrics(
  events: readonly Ga4ReferralEventRow[]
): Ga4ReferralMetricsSummary {
  let sitewideClicks = 0;
  const sitewideSessions = new Set<string>();

  const shopClicks = new Map<string, number>();
  const shopSessions = new Map<string, Set<string>>();

  const channelClicks = new Map<string, number>();
  const channelSessions = new Map<string, Set<string>>();

  let mapOpen = 0;
  let mapDirections = 0;
  let ignoredEvents = 0;

  for (const row of events) {
    if (row.eventName === SHOP_REFERRAL_CLICK_EVENT) {
      const shopId = row.shopId?.trim();
      const sessionId = row.gaSessionId?.trim();
      if (!shopId || !sessionId) {
        ignoredEvents += 1;
        continue;
      }

      sitewideClicks += 1;
      sitewideSessions.add(sessionId);

      shopClicks.set(shopId, (shopClicks.get(shopId) ?? 0) + 1);
      if (!shopSessions.has(shopId)) {
        shopSessions.set(shopId, new Set());
      }
      shopSessions.get(shopId)!.add(sessionId);

      const channel = row.referralChannel?.trim() || 'unknown';
      channelClicks.set(channel, (channelClicks.get(channel) ?? 0) + 1);
      if (!channelSessions.has(channel)) {
        channelSessions.set(channel, new Set());
      }
      channelSessions.get(channel)!.add(sessionId);
    } else if (row.eventName === SHOP_MAP_CLICK_EVENT) {
      if (row.mapAction === 'directions') {
        mapDirections += 1;
      } else {
        mapOpen += 1;
      }
    } else {
      ignoredEvents += 1;
    }
  }

  const byShop: Record<string, ReferralCountSummary> = {};
  for (const [shopId, clicks] of shopClicks.entries()) {
    byShop[shopId] = {
      referralClicks: clicks,
      referringSessions: shopSessions.get(shopId)?.size ?? 0,
    };
  }

  const byChannel: Record<string, ReferralCountSummary> = {};
  for (const [channel, clicks] of channelClicks.entries()) {
    byChannel[channel] = {
      referralClicks: clicks,
      referringSessions: channelSessions.get(channel)?.size ?? 0,
    };
  }

  return {
    sitewide: {
      referralClicks: sitewideClicks,
      referringSessions: sitewideSessions.size,
    },
    byShop,
    byChannel,
    mapActions: {
      total: mapOpen + mapDirections,
      openMap: mapOpen,
      directions: mapDirections,
    },
    ignoredEvents,
  };
}
