import {
  acceptAllCookies,
  clearConsent,
  declineAllCookies,
  setConsentPreferences,
} from '@/lib/analytics/consent';
import { getGADisableKey, syncGAConsentState } from '@/lib/analytics/gtag';
import {
  SHOP_MAP_CLICK_EVENT,
  SHOP_REFERRAL_CLICK_EVENT,
  classifyOutboundDestination,
  normalizeOutboundUrl,
  normalizePhoneHref,
  resolveShopContactActions,
  trackClassifiedShopAction,
  trackShopMapClick,
  trackShopReferralClick,
} from '@/lib/analytics/referrals';
import { summarizeGa4ReferralMetrics } from '@/lib/analytics/referral-metrics';

describe('referral destination classification & normalization', () => {
  it('normalizes dialable phone numbers and rejects invalid/blank values', () => {
    expect(normalizePhoneHref('+66 81-234-5678')).toBe('tel:+66812345678');
    expect(normalizePhoneHref('081 (234) 5678')).toBe('tel:0812345678');
    expect(normalizePhoneHref('tel:+1 555-0100')).toBe('tel:+15550100');
    expect(normalizePhoneHref('')).toBeNull();
    expect(normalizePhoneHref('   ')).toBeNull();
    expect(normalizePhoneHref('N/A')).toBeNull();
    expect(normalizePhoneHref('--')).toBeNull();
  });

  it('normalizes safe external URLs and rejects unsafe schemes or non-URLs', () => {
    expect(normalizeOutboundUrl('chiangmaibikes.com/rent')).toBe('https://chiangmaibikes.com/rent');
    expect(normalizeOutboundUrl('https://shop.example.com/bikes')).toBe('https://shop.example.com/bikes');
    expect(normalizeOutboundUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeOutboundUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(normalizeOutboundUrl('vbscript:msgbox(1)')).toBeNull();
    expect(normalizeOutboundUrl('not-a-url')).toBeNull();
    expect(normalizeOutboundUrl('   ')).toBeNull();
  });

  it('classifies messaging destinations by actual destination URL', () => {
    expect(classifyOutboundDestination('https://wa.me/66812345678')).toMatchObject({
      kind: 'referral',
      channel: 'messaging',
      platform: 'whatsapp',
      actionLabel: 'Message on WhatsApp',
    });

    expect(
      classifyOutboundDestination('https://api.whatsapp.com/send?phone=66812345678&text=Hello')
    ).toMatchObject({
      kind: 'referral',
      channel: 'messaging',
      platform: 'whatsapp',
      actionLabel: 'Message on WhatsApp',
    });

    expect(classifyOutboundDestination('https://m.me/chiangmaimotorental')).toMatchObject({
      kind: 'referral',
      channel: 'messaging',
      platform: 'messenger',
      actionLabel: 'Message on Messenger',
    });

    expect(
      classifyOutboundDestination('https://www.facebook.com/messages/t/chiangmaimotorental')
    ).toMatchObject({
      kind: 'referral',
      channel: 'messaging',
      platform: 'messenger',
      actionLabel: 'Message on Messenger',
    });

    expect(classifyOutboundDestination('https://line.me/ti/p/@motorental')).toMatchObject({
      kind: 'referral',
      channel: 'messaging',
      platform: 'line',
      actionLabel: 'Message on LINE',
    });

    expect(classifyOutboundDestination('https://t.me/motorental')).toMatchObject({
      kind: 'referral',
      channel: 'messaging',
      platform: 'telegram',
      actionLabel: 'Message on Telegram',
    });

    expect(classifyOutboundDestination('https://zalo.me/0901234567')).toMatchObject({
      kind: 'referral',
      channel: 'messaging',
      platform: 'zalo',
      actionLabel: 'Message on Zalo',
    });
  });

  it('classifies recognizable social destinations separately from ordinary websites', () => {
    expect(classifyOutboundDestination('https://www.facebook.com/chiangmaibikes')).toMatchObject({
      kind: 'referral',
      channel: 'social',
      platform: 'facebook',
      actionLabel: 'Visit Facebook',
    });

    expect(classifyOutboundDestination('fb.com/chiangmaibikes')).toMatchObject({
      kind: 'referral',
      channel: 'social',
      platform: 'facebook',
      actionLabel: 'Visit Facebook',
    });

    expect(classifyOutboundDestination('https://www.instagram.com/chiangmaibikes')).toMatchObject({
      kind: 'referral',
      channel: 'social',
      platform: 'instagram',
      actionLabel: 'Visit Instagram',
    });

    expect(classifyOutboundDestination('https://www.tiktok.com/@chiangmaibikes')).toMatchObject({
      kind: 'referral',
      channel: 'social',
      platform: 'tiktok',
      actionLabel: 'Visit TikTok',
    });

    expect(classifyOutboundDestination('https://x.com/chiangmaibikes')).toMatchObject({
      kind: 'referral',
      channel: 'social',
      platform: 'x',
      actionLabel: 'Visit X',
    });
  });

  it('uses strict domain boundaries so lookalike domains classify as ordinary websites', () => {
    expect(classifyOutboundDestination('https://notfacebook.com/rentals')).toMatchObject({
      kind: 'referral',
      channel: 'website',
      platform: 'website',
      actionLabel: 'Visit Website',
    });

    expect(classifyOutboundDestination('https://mywa.me/rentals')).toMatchObject({
      kind: 'referral',
      channel: 'website',
      platform: 'website',
      actionLabel: 'Visit Website',
    });
  });

  it('classifies Maps and Directions destinations separately from Referral Clicks', () => {
    expect(classifyOutboundDestination('https://maps.app.goo.gl/abc123')).toMatchObject({
      kind: 'map',
      mapAction: 'open_map',
      platform: 'google_maps',
      actionLabel: 'View on Google Maps',
    });

    expect(
      classifyOutboundDestination('https://www.google.com/maps/dir/?api=1&destination=18.78,98.98')
    ).toMatchObject({
      kind: 'map',
      mapAction: 'directions',
      platform: 'google_maps',
      actionLabel: 'Get Directions',
    });

    expect(classifyOutboundDestination('https://maps.apple.com/?daddr=18.78,98.98')).toMatchObject({
      kind: 'map',
      mapAction: 'directions',
      platform: 'apple_maps',
      actionLabel: 'Get Directions',
    });
  });

  it('classifies tel: stored in website field as phone and excludes internal links', () => {
    expect(classifyOutboundDestination('tel:+66812345678')).toMatchObject({
      kind: 'referral',
      channel: 'phone',
      platform: 'phone',
      actionLabel: 'Call Shop',
    });

    expect(classifyOutboundDestination('/shop/thailand/chiang-mai/test-shop')).toEqual({
      kind: 'internal',
      href: '/shop/thailand/chiang-mai/test-shop',
    });

    expect(
      classifyOutboundDestination('https://globalmotorentals.com/shop/thailand/chiang-mai/test-shop')
    ).toEqual({
      kind: 'internal',
      href: 'https://globalmotorentals.com/shop/thailand/chiang-mai/test-shop',
    });
  });

  it('resolves only available contact actions and deduplicates identical tel destinations', () => {
    expect(resolveShopContactActions({ phone: null, website: '' })).toEqual([]);

    const deduped = resolveShopContactActions({
      phone: '+66 81-234-5678',
      website: 'tel:+66812345678',
    });
    expect(deduped).toHaveLength(1);
    expect(deduped[0].actionLabel).toBe('Call Shop');
  });
});

describe('consent-gated GA4 referral & map tracking', () => {
  const originalGaId = process.env.NEXT_PUBLIC_GA4_TRACKING_ID;
  let gtagMock: jest.Mock;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_GA4_TRACKING_ID = 'G-TESTREF123';
    gtagMock = jest.fn();
    (window as any).gtag = gtagMock;
    delete (window as any)[getGADisableKey('G-TESTREF123')];
    clearConsent();
  });

  afterAll(() => {
    process.env.NEXT_PUBLIC_GA4_TRACKING_ID = originalGaId;
  });

  it('does not emit events before consent or after decline', () => {
    const sentBeforeConsent = trackShopReferralClick({
      shopId: 'shop-a',
      channel: 'phone',
      platform: 'phone',
      surface: 'bike_listing',
      placement: 'shop_sidebar',
      listingId: 'bike-1',
    });
    expect(sentBeforeConsent).toBe(false);
    expect(gtagMock).not.toHaveBeenCalled();

    declineAllCookies();
    const sentAfterDecline = trackShopReferralClick({
      shopId: 'shop-a',
      channel: 'website',
      platform: 'website',
      surface: 'shop_page',
      placement: 'header',
    });
    expect(sentAfterDecline).toBe(false);
    expect(gtagMock).not.toHaveBeenCalled();
  });

  it('emits one curated shop_referral_click without raw contact details when opted in', () => {
    acceptAllCookies();
    syncGAConsentState(true);
    gtagMock.mockClear();

    const classification = classifyOutboundDestination(
      'https://api.whatsapp.com/send?phone=66812345678&text=I+want+a+Honda+CRF'
    );

    const sent = trackClassifiedShopAction(classification, {
      shopId: 'shop-branch-1',
      surface: 'bike_listing',
      placement: 'shop_sidebar',
      listingId: 'bike-99',
    });

    expect(sent).toBe(true);
    expect(gtagMock).toHaveBeenCalledTimes(1);
    expect(gtagMock).toHaveBeenCalledWith('event', SHOP_REFERRAL_CLICK_EVENT, {
      shop_id: 'shop-branch-1',
      referral_channel: 'messaging',
      destination_platform: 'whatsapp',
      surface: 'bike_listing',
      placement: 'shop_sidebar',
      listing_id: 'bike-99',
      transport_type: 'beacon',
    });

    const serializedPayload = JSON.stringify(gtagMock.mock.calls[0][2]);
    expect(serializedPayload).not.toContain('66812345678');
    expect(serializedPayload).not.toContain('api.whatsapp.com');
    expect(serializedPayload).not.toContain('Honda');
  });

  it('stops emitting immediately after mid-session revocation', () => {
    acceptAllCookies();
    syncGAConsentState(true);
    gtagMock.mockClear();

    expect(
      trackShopReferralClick({
        shopId: 'shop-a',
        channel: 'phone',
        platform: 'phone',
        surface: 'shop_page',
        placement: 'header',
      })
    ).toBe(true);
    expect(gtagMock).toHaveBeenCalledTimes(1);

    // Revoke analytics consent mid-session
    setConsentPreferences('partial', {
      analytics: false,
      marketing: true,
      functional: true,
    });
    syncGAConsentState(false);

    expect((window as any)[getGADisableKey('G-TESTREF123')]).toBe(true);
    expect(gtagMock).toHaveBeenCalledWith('consent', 'update', {
      analytics_storage: 'denied',
    });

    gtagMock.mockClear();

    expect(
      trackShopReferralClick({
        shopId: 'shop-a',
        channel: 'phone',
        platform: 'phone',
        surface: 'shop_page',
        placement: 'header',
      })
    ).toBe(false);
    expect(
      trackShopMapClick({
        shopId: 'shop-a',
        mapAction: 'directions',
        surface: 'shop_page',
        placement: 'map_card',
      })
    ).toBe(false);
    expect(gtagMock).not.toHaveBeenCalled();
  });

  it('fails safely without throwing if window.gtag throws or is blocked', () => {
    acceptAllCookies();
    syncGAConsentState(true);
    (window as any).gtag = jest.fn(() => {
      throw new Error('collector failure');
    });

    expect(() =>
      trackShopReferralClick({
        shopId: 'shop-a',
        channel: 'website',
        platform: 'website',
        surface: 'shop_card',
        placement: 'search_results',
      })
    ).not.toThrow();

    delete (window as any).gtag;
    expect(
      trackShopReferralClick({
        shopId: 'shop-a',
        channel: 'website',
        platform: 'website',
        surface: 'shop_card',
        placement: 'search_results',
      })
    ).toBe(false);
  });
});

describe('GA4 Referral Clicks and Referring Sessions metric verification', () => {
  it('verifies sitewide vs per-shop counts for the multi-shop single-session fixture and excludes generic/map events', () => {
    // Spec #257 / Issue #258 fixture:
    // One measured session clicking Website and Call for Shop A and Website for Shop B,
    // plus noise from GA4 generic outbound `click` and separate `shop_map_click` events.
    const summary = summarizeGa4ReferralMetrics([
      {
        eventName: SHOP_REFERRAL_CLICK_EVENT,
        gaSessionId: 'ga-session-1',
        shopId: 'shop-a',
        referralChannel: 'website',
      },
      {
        eventName: SHOP_REFERRAL_CLICK_EVENT,
        gaSessionId: 'ga-session-1',
        shopId: 'shop-a',
        referralChannel: 'phone',
      },
      {
        eventName: SHOP_REFERRAL_CLICK_EVENT,
        gaSessionId: 'ga-session-1',
        shopId: 'shop-b',
        referralChannel: 'website',
      },
      // Generic GA4 automatic outbound click MUST NOT be mixed into curated referral counts
      {
        eventName: 'click',
        gaSessionId: 'ga-session-2',
        shopId: 'shop-a',
        referralChannel: 'website',
      },
      // Maps & Directions MUST remain separate from referral totals
      {
        eventName: SHOP_MAP_CLICK_EVENT,
        gaSessionId: 'ga-session-1',
        shopId: 'shop-a',
        mapAction: 'open_map',
      },
      {
        eventName: SHOP_MAP_CLICK_EVENT,
        gaSessionId: 'ga-session-3',
        shopId: 'shop-b',
        mapAction: 'directions',
      },
    ]);

    expect(summary.sitewide).toEqual({
      referralClicks: 3,
      referringSessions: 1,
    });

    expect(summary.byShop['shop-a']).toEqual({
      referralClicks: 2,
      referringSessions: 1,
    });

    expect(summary.byShop['shop-b']).toEqual({
      referralClicks: 1,
      referringSessions: 1,
    });

    // Critical invariant: sitewide referring sessions (1) is NOT the sum of per-shop sessions (1 + 1 = 2)
    const summedShopSessions = Object.values(summary.byShop).reduce(
      (sum, row) => sum + row.referringSessions,
      0
    );
    expect(summedShopSessions).toBe(2);
    expect(summary.sitewide.referringSessions).toBe(1);

    expect(summary.byChannel).toEqual({
      website: { referralClicks: 2, referringSessions: 1 },
      phone: { referralClicks: 1, referringSessions: 1 },
    });

    expect(summary.mapActions).toEqual({
      total: 2,
      openMap: 1,
      directions: 1,
    });
    expect(summary.ignoredEvents).toBe(1);
  });
});
