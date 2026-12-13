import {
  acceptAllCookies,
  clearConsent,
  declineAllCookies,
} from '@/lib/analytics/consent';
import { getGADisableKey, syncGAConsentState } from '@/lib/analytics/gtag';
import {
  REFERRAL_TALLY_ENDPOINT,
  escapeCsvCell,
  formatReferralTallyCsv,
  formatReportingDay,
  getPreviousReportingDay,
  isValidReportingDay,
} from '@/lib/analytics/referral-tally';
import {
  trackShopMapClick,
  trackShopReferralClick,
} from '@/lib/analytics/referrals';

const SHOP_A = '11111111-1111-4111-8111-111111111111';

describe('referral tally reporting day boundaries & CSV formatting (#259)', () => {
  it('assigns clicks immediately before and after midnight Asia/Bangkok to the exact calendar day', () => {
    // 2026-12-12 23:59:59.999 ICT == 2026-12-12T16:59:59.999Z
    const justBeforeMidnightBkk = new Date('2026-12-12T16:59:59.999Z');
    // 2026-12-13 00:00:00.000 ICT == 2026-12-12T17:00:00.000Z
    const justAfterMidnightBkk = new Date('2026-12-12T17:00:00.000Z');

    expect(formatReportingDay(justBeforeMidnightBkk, 'Asia/Bangkok')).toBe('2026-12-12');
    expect(formatReportingDay(justAfterMidnightBkk, 'Asia/Bangkok')).toBe('2026-12-13');

    // At 10:00 Asia/Bangkok (03:00 UTC) on Dec 13, previous Bangkok calendar day is Dec 12
    expect(
      getPreviousReportingDay(new Date('2026-12-13T03:00:00.000Z'), 'Asia/Bangkok')
    ).toBe('2026-12-12');
  });

  it('validates YYYY-MM-DD calendar dates strictly', () => {
    expect(isValidReportingDay('2026-12-12')).toBe(true);
    expect(isValidReportingDay('2024-02-29')).toBe(true);
    expect(isValidReportingDay('2026-02-29')).toBe(false);
    expect(isValidReportingDay('2026-02-30')).toBe(false);
    expect(isValidReportingDay('12-12-2026')).toBe(false);
  });

  it('serializes private admin CSV with coverage mode, timezone, exact counts, and formula neutralization', () => {
    expect(escapeCsvCell('=HYPERLINK("http://evil")')).toBe('"\'=HYPERLINK(""http://evil"")"');
    expect(escapeCsvCell('+66812345678')).toBe("'+66812345678");

    const csv = formatReferralTallyCsv({
      coverageMode: 'consent_only',
      reportingTimeZone: 'Asia/Bangkok',
      rows: [
        {
          reportingDay: '2026-12-12',
          shopId: SHOP_A,
          shopName: 'Chiang Mai Bikes, Ltd.',
          eventKind: 'referral',
          channel: 'website',
          totalClicks: 7,
          ga4EligibleClicks: 7,
        },
        {
          reportingDay: '2026-12-12',
          shopId: SHOP_A,
          shopName: '=Malicious Shop',
          eventKind: 'map',
          channel: 'directions',
          totalClicks: 3,
          ga4EligibleClicks: 3,
        },
      ],
    });

    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe(
      'reporting_day,reporting_timezone,coverage_mode,shop_id,shop_name,event_kind,channel,total_clicks,ga4_eligible_clicks'
    );
    expect(lines[1]).toBe(
      `2026-12-12,Asia/Bangkok,consent_only,${SHOP_A},"Chiang Mai Bikes, Ltd.",referral,website,7,7`
    );
    expect(lines[2]).toBe(
      `2026-12-12,Asia/Bangkok,consent_only,${SHOP_A},'=Malicious Shop,map,directions,3,3`
    );
  });
});

describe('independent GMR tally client emission modes & GA4 independence (#259)', () => {
  const originalGaId = process.env.NEXT_PUBLIC_GA4_TRACKING_ID;
  const originalClientMode = process.env.NEXT_PUBLIC_GMR_REFERRAL_TALLY_MODE;
  let gtagMock: jest.Mock;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_GA4_TRACKING_ID = 'G-TALLYTEST1';
    delete process.env.NEXT_PUBLIC_GMR_REFERRAL_TALLY_MODE;
    gtagMock = jest.fn();
    fetchMock = jest.fn().mockResolvedValue({ ok: true });
    (window as any).gtag = gtagMock;
    global.fetch = fetchMock;
    Object.defineProperty(navigator, 'sendBeacon', {
      configurable: true,
      writable: true,
      value: undefined,
    });
    delete (window as any)[getGADisableKey('G-TALLYTEST1')];
    clearConsent();
  });

  afterAll(() => {
    process.env.NEXT_PUBLIC_GA4_TRACKING_ID = originalGaId;
    if (originalClientMode === undefined) {
      delete process.env.NEXT_PUBLIC_GMR_REFERRAL_TALLY_MODE;
    } else {
      process.env.NEXT_PUBLIC_GMR_REFERRAL_TALLY_MODE = originalClientMode;
    }
  });

  it('defaults to consent_only: skips declined clicks in both GA4 and GMR tally, and records opted-in clicks in both', () => {
    declineAllCookies();
    trackShopReferralClick({
      shopId: SHOP_A,
      channel: 'website',
      platform: 'website',
      surface: 'bike_listing',
    });
    expect(gtagMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    acceptAllCookies();
    syncGAConsentState(true);
    gtagMock.mockClear();

    trackShopReferralClick({
      shopId: SHOP_A,
      channel: 'messaging',
      platform: 'whatsapp',
      surface: 'bike_listing',
      listingId: 'bike-1',
    });

    expect(gtagMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      REFERRAL_TALLY_ENDPOINT,
      expect.objectContaining({
        method: 'POST',
        keepalive: true,
        credentials: 'omit',
      })
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toEqual({
      shopId: SHOP_A,
      eventKind: 'referral',
      channel: 'messaging',
      ga4Eligible: true,
    });
  });

  it('in cleared all_traffic mode, records declined clicks ONLY in GMR tally with ga4Eligible=false and NEVER sends to GA4', () => {
    process.env.NEXT_PUBLIC_GMR_REFERRAL_TALLY_MODE = 'all_traffic';
    declineAllCookies();
    syncGAConsentState(false);
    gtagMock.mockClear();

    trackShopReferralClick({
      shopId: SHOP_A,
      channel: 'phone',
      platform: 'phone',
      surface: 'shop_page',
    });

    expect(gtagMock).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      shopId: SHOP_A,
      eventKind: 'referral',
      channel: 'phone',
      ga4Eligible: false,
    });
  });

  it('still increments GMR tally with ga4Eligible=true when Google collection is blocked or throws', () => {
    acceptAllCookies();
    syncGAConsentState(true);

    // Case 1: GA4 script blocked (window.gtag missing)
    delete (window as any).gtag;
    trackShopReferralClick({
      shopId: SHOP_A,
      channel: 'social',
      platform: 'facebook',
      surface: 'shop_card',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      shopId: SHOP_A,
      eventKind: 'referral',
      channel: 'social',
      ga4Eligible: true,
    });

    // Case 2: GA4 throws an error
    (window as any).gtag = jest.fn(() => {
      throw new Error('GA4 crashed');
    });
    trackShopMapClick({
      shopId: SHOP_A,
      mapAction: 'directions',
      surface: 'shop_page',
      placement: 'map_card',
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      shopId: SHOP_A,
      eventKind: 'map',
      channel: 'directions',
      ga4Eligible: true,
    });
  });
});
