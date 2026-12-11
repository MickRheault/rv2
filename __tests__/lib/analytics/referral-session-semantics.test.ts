import { acceptAllCookies, declineAllCookies } from '@/lib/analytics/consent';
import { trackShopMapClick, trackShopReferralClick } from '@/lib/analytics/referrals';

interface CapturedGAEvent {
  sessionId: string;
  eventName: string;
  params: Record<string, string>;
}

/**
 * Mirrors GA4 Free-Form Exploration semantics for `shop_referral_click` vs `shop_map_click`:
 * - Raw event count: total matching events.
 * - Per-shop sessions: distinct `sessionId` count per `shop_id` (non-additive across shops).
 * - Sitewide sessions: distinct `sessionId` count across ALL shops (deduplicated).
 */
function summarizeGA4SessionMetrics(
  events: CapturedGAEvent[],
  targetEventName: 'shop_referral_click' | 'shop_map_click'
) {
  const matching = events.filter((e) => e.eventName === targetEventName);
  const perShopEvents: Record<string, number> = {};
  const perShopSessionSets: Record<string, Set<string>> = {};
  const sitewideSessionSet = new Set<string>();

  for (const ev of matching) {
    const shopId = ev.params.shop_id;
    perShopEvents[shopId] = (perShopEvents[shopId] ?? 0) + 1;
    if (!perShopSessionSets[shopId]) {
      perShopSessionSets[shopId] = new Set();
    }
    perShopSessionSets[shopId].add(ev.sessionId);
    sitewideSessionSet.add(ev.sessionId);
  }

  const perShopSessions: Record<string, number> = {};
  for (const [shopId, sessions] of Object.entries(perShopSessionSets)) {
    perShopSessions[shopId] = sessions.size;
  }

  return {
    rawEventCount: matching.length,
    perShopEvents,
    perShopSessions,
    sumOfPerShopSessions: Object.values(perShopSessions).reduce((a, b) => a + b, 0),
    sitewideSessions: sitewideSessionSet.size,
  };
}

describe('GA4 referral session-counting semantics fixture (#258)', () => {
  const ORIGINAL_GA_ID = process.env.NEXT_PUBLIC_GA4_TRACKING_ID;

  beforeEach(() => {
    localStorage.clear();
    process.env.NEXT_PUBLIC_GA4_TRACKING_ID = 'G-TESTSESSION258';
    delete (window as any)['ga-disable-G-TESTSESSION258'];
  });

  afterAll(() => {
    if (ORIGINAL_GA_ID === undefined) {
      delete process.env.NEXT_PUBLIC_GA4_TRACKING_ID;
    } else {
      process.env.NEXT_PUBLIC_GA4_TRACKING_ID = ORIGINAL_GA_ID;
    }
  });

  it('proves raw event counts, per-shop deduplicated sessions, non-additive sitewide sessions, and map separation', () => {
    const captured: CapturedGAEvent[] = [];
    let currentSessionId = 'session-1';

    (window as any).gtag = (command: string, eventName: string, params: Record<string, string>) => {
      if (command === 'event') {
        captured.push({ sessionId: currentSessionId, eventName, params });
      }
    };

    // Session 1 (consented): clicks Shop A website AND Shop A phone (2 raw events, 1 Shop A session, 1 sitewide session)
    currentSessionId = 'session-1';
    acceptAllCookies();
    trackShopReferralClick({
      shopId: 'shop-A',
      channel: 'website',
      surface: 'shop_detail',
      placement: 'header_cta',
    });
    trackShopReferralClick({
      shopId: 'shop-A',
      channel: 'phone',
      surface: 'shop_detail',
      placement: 'contact_card',
    });

    // Session 2 (consented): clicks Shop A from bike page, Shop B from search, and Google Maps on Shop A
    currentSessionId = 'session-2';
    trackShopReferralClick({
      shopId: 'shop-A',
      channel: 'messaging',
      surface: 'motorcycle_detail',
      placement: 'shop_card',
      motorcycleId: 'bike-1',
    });
    trackShopReferralClick({
      shopId: 'shop-B',
      channel: 'social',
      surface: 'search_results',
      placement: 'shop_card',
    });
    trackShopMapClick({
      shopId: 'shop-A',
      channel: 'map',
      surface: 'shop_detail',
      placement: 'location_map',
    });
    trackShopMapClick({
      shopId: 'shop-A',
      channel: 'directions',
      surface: 'shop_detail',
      placement: 'location_map',
    });

    // Session 3 (revoked consent): clicks Shop B while window.gtag still present -> 0 events, 0 sessions
    currentSessionId = 'session-3';
    declineAllCookies();
    trackShopReferralClick({
      shopId: 'shop-B',
      channel: 'website',
      surface: 'city_page',
      placement: 'shop_card',
    });

    const referrals = summarizeGA4SessionMetrics(captured, 'shop_referral_click');
    const maps = summarizeGA4SessionMetrics(captured, 'shop_map_click');

    // Referral semantics:
    // - Total raw shop_referral_click events = 4 (Shop A: 3, Shop B: 1)
    // - Per-shop referral sessions: Shop A = 2 (sessions 1 & 2), Shop B = 1 (session 2)
    // - Sum of per-shop referral sessions = 3, which EXCEEDS sitewide referral sessions = 2 (sessions 1 & 2)
    expect(referrals).toEqual({
      rawEventCount: 4,
      perShopEvents: { 'shop-A': 3, 'shop-B': 1 },
      perShopSessions: { 'shop-A': 2, 'shop-B': 1 },
      sumOfPerShopSessions: 3,
      sitewideSessions: 2,
    });
    expect(referrals.sumOfPerShopSessions).toBeGreaterThan(referrals.sitewideSessions);
    expect(referrals.rawEventCount).toBeGreaterThan(referrals.sumOfPerShopSessions);

    // Map/Directions events are strictly isolated from shop_referral_click:
    expect(maps).toEqual({
      rawEventCount: 2,
      perShopEvents: { 'shop-A': 2 },
      perShopSessions: { 'shop-A': 1 },
      sumOfPerShopSessions: 1,
      sitewideSessions: 1,
    });
  });
});
