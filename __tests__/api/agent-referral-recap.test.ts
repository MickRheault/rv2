/** @jest-environment node */

import { NextRequest } from 'next/server';
import { GET as getAgentReferralRecap } from '@/app/api/agent/referrals/recap/route';
import {
  DISCORD_RECAP_TIMEZONE,
  buildDailyReferralRecap,
} from '@/lib/analytics/referral-recap';
import { getPreviousReportingDay } from '@/lib/analytics/referral-tally';
import { referralTallyService } from '@/services/referral-tallies';

jest.mock('@/services/referral-tallies', () => ({
  referralTallyService: {
    listDailyReferralTallies: jest.fn(),
  },
}));

const SHOP_A = '11111111-1111-4111-8111-111111111111';
const SHOP_B = '22222222-2222-4222-8222-222222222222';

describe('buildDailyReferralRecap formatting & semantics (#260)', () => {
  it('formats a known dataset with referral total, GA4-eligible subset, channel breakdown, separate Maps/Directions, consent-only coverage, and no next-morning GA4 actuals', () => {
    const recap = buildDailyReferralRecap({
      reportingDay: '2026-12-12',
      coverageMode: 'consent_only',
      source: {
        status: 'ok',
        rows: [
          {
            reportingDay: '2026-12-12',
            shopId: SHOP_A,
            shopName: 'Shop A',
            eventKind: 'referral',
            channel: 'website',
            totalClicks: 4,
            ga4EligibleClicks: 4,
          },
          {
            reportingDay: '2026-12-12',
            shopId: SHOP_B,
            shopName: 'Shop B',
            eventKind: 'referral',
            channel: 'website',
            totalClicks: 2,
            ga4EligibleClicks: 2,
          },
          {
            reportingDay: '2026-12-12',
            shopId: SHOP_A,
            shopName: 'Shop A',
            eventKind: 'referral',
            channel: 'phone',
            totalClicks: 3,
            ga4EligibleClicks: 3,
          },
          {
            reportingDay: '2026-12-12',
            shopId: SHOP_B,
            shopName: 'Shop B',
            eventKind: 'referral',
            channel: 'messaging',
            totalClicks: 2,
            ga4EligibleClicks: 2,
          },
          {
            reportingDay: '2026-12-12',
            shopId: SHOP_A,
            shopName: 'Shop A',
            eventKind: 'referral',
            channel: 'social',
            totalClicks: 1,
            ga4EligibleClicks: 1,
          },
          // Maps & Directions MUST remain separate from Referral Clicks total
          {
            reportingDay: '2026-12-12',
            shopId: SHOP_A,
            shopName: 'Shop A',
            eventKind: 'map',
            channel: 'open_map',
            totalClicks: 5,
            ga4EligibleClicks: 5,
          },
          {
            reportingDay: '2026-12-12',
            shopId: SHOP_B,
            shopName: 'Shop B',
            eventKind: 'map',
            channel: 'directions',
            totalClicks: 2,
            ga4EligibleClicks: 2,
          },
          // Different day row MUST be ignored
          {
            reportingDay: '2026-12-11',
            shopId: SHOP_A,
            shopName: 'Shop A',
            eventKind: 'referral',
            channel: 'phone',
            totalClicks: 99,
            ga4EligibleClicks: 99,
          },
        ],
      },
    });

    expect(recap.sourceStatus).toBe('ok');
    expect(recap.isGenuineZero).toBe(false);
    expect(recap.totals).toEqual({
      referralClicks: 12,
      ga4EligibleClicks: 12,
      byChannel: {
        website: 6,
        phone: 3,
        messaging: 2,
        social: 1,
        email: 0,
      },
      mapActions: {
        total: 7,
        openMap: 5,
        directions: 2,
      },
    });

    expect(recap.message).toContain('2026-12-12');
    expect(recap.message).toContain('00:00–23:59 Asia/Bangkok');
    expect(recap.message).toContain('Consent-only');
    expect(recap.message).toContain('**Referral Clicks:** 12 (GA4-eligible: 12)');
    expect(recap.message).toContain('Website 6 · Phone 3 · Messaging 2 · Social 1');
    expect(recap.message).toContain('**Maps & Directions (separate):** 7 total (Maps 5 · Directions 2)');
    expect(recap.message).toContain('Next-morning GA4 actuals are excluded');
    expect(recap.message.toLowerCase()).not.toMatch(/\b(leads|bookings|revenue)\b/);
  });

  it('distinguishes a genuine zero from an unavailable source', () => {
    const genuineZero = buildDailyReferralRecap({
      reportingDay: '2026-12-12',
      coverageMode: 'consent_only',
      source: { status: 'ok', rows: [] },
    });

    expect(genuineZero.sourceStatus).toBe('ok');
    expect(genuineZero.isGenuineZero).toBe(true);
    expect(genuineZero.message).toContain('0 (GA4-eligible: 0) — genuine zero recorded');
    expect(genuineZero.message).not.toContain('unavailable');

    const unavailable = buildDailyReferralRecap({
      reportingDay: '2026-12-12',
      coverageMode: 'consent_only',
      source: { status: 'unavailable', reason: 'Database unreachable' },
    });

    expect(unavailable.sourceStatus).toBe('unavailable');
    expect(unavailable.isGenuineZero).toBe(false);
    expect(unavailable.totals).toBeNull();
    expect(unavailable.message).toContain('GMR tally data unavailable');
    expect(unavailable.message).toContain('Do not treat this as a genuine zero');
    expect(unavailable.message).toContain('Consent-only');
    expect(unavailable.message).not.toContain('**Referral Clicks:** 0');
  });
});

describe('GET /api/agent/referrals/recap (#260)', () => {
  const originalAgentKey = process.env.AGENT_API_KEY;
  const originalTallyMode = process.env.GMR_REFERRAL_TALLY_MODE;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.AGENT_API_KEY = 'test-hermes-agent-key';
    delete process.env.GMR_REFERRAL_TALLY_MODE;
  });

  afterAll(() => {
    if (originalAgentKey === undefined) delete process.env.AGENT_API_KEY;
    else process.env.AGENT_API_KEY = originalAgentKey;
    if (originalTallyMode === undefined) delete process.env.GMR_REFERRAL_TALLY_MODE;
    else process.env.GMR_REFERRAL_TALLY_MODE = originalTallyMode;
  });

  it('rejects missing or invalid Bearer AGENT_API_KEY with 401', async () => {
    const unauthReq = new NextRequest('http://localhost:3000/api/agent/referrals/recap');
    expect((await getAgentReferralRecap(unauthReq)).status).toBe(401);

    const wrongKeyReq = new NextRequest('http://localhost:3000/api/agent/referrals/recap', {
      headers: { Authorization: 'Bearer wrong-key' },
    });
    expect((await getAgentReferralRecap(wrongKeyReq)).status).toBe(401);
    expect(referralTallyService.listDailyReferralTallies).not.toHaveBeenCalled();
  });

  it('rejects invalid day query parameter with 400', async () => {
    const badReq = new NextRequest(
      'http://localhost:3000/api/agent/referrals/recap?day=2026-02-30',
      {
        headers: { Authorization: 'Bearer test-hermes-agent-key' },
      }
    );
    expect((await getAgentReferralRecap(badReq)).status).toBe(400);
    expect(referralTallyService.listDailyReferralTallies).not.toHaveBeenCalled();
  });

  it('defaults to previous Asia/Bangkok calendar day and returns structured recap + Discord message', async () => {
    const expectedDay = getPreviousReportingDay(new Date(), DISCORD_RECAP_TIMEZONE);
    (referralTallyService.listDailyReferralTallies as jest.Mock).mockResolvedValue([
      {
        reportingDay: expectedDay,
        shopId: SHOP_A,
        shopName: 'Chiang Mai Bikes',
        eventKind: 'referral',
        channel: 'phone',
        totalClicks: 3,
        ga4EligibleClicks: 3,
      },
      {
        reportingDay: expectedDay,
        shopId: SHOP_A,
        shopName: 'Chiang Mai Bikes',
        eventKind: 'map',
        channel: 'directions',
        totalClicks: 2,
        ga4EligibleClicks: 2,
      },
    ]);

    const req = new NextRequest('http://localhost:3000/api/agent/referrals/recap', {
      headers: { Authorization: 'Bearer test-hermes-agent-key' },
    });
    const res = await getAgentReferralRecap(req);

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store, max-age=0');

    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.recap.reportingDay).toBe(expectedDay);
    expect(json.recap.timeZone).toBe('Asia/Bangkok');
    expect(json.recap.coverageMode).toBe('consent_only');
    expect(json.recap.totals.referralClicks).toBe(3);
    expect(json.recap.totals.ga4EligibleClicks).toBe(3);
    expect(json.recap.totals.mapActions).toEqual({
      total: 2,
      openMap: 0,
      directions: 2,
    });
    expect(json.recap.message).toContain(`**GMR Daily Referral Recap — ${expectedDay}**`);

    expect(referralTallyService.listDailyReferralTallies).toHaveBeenCalledWith({
      from: expectedDay,
      to: expectedDay,
      includeMaps: true,
    });
  });

  it('returns 503 with an explicit unavailable-source recap (never zero) when tally query fails', async () => {
    (referralTallyService.listDailyReferralTallies as jest.Mock).mockRejectedValue(
      new Error('Supabase connection failed')
    );

    const req = new NextRequest(
      'http://localhost:3000/api/agent/referrals/recap?day=2026-12-12',
      {
        headers: { Authorization: 'Bearer test-hermes-agent-key' },
      }
    );
    const res = await getAgentReferralRecap(req);

    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.recap.sourceStatus).toBe('unavailable');
    expect(json.recap.isGenuineZero).toBe(false);
    expect(json.recap.totals).toBeNull();
    expect(json.recap.message).toContain('GMR tally data unavailable');
  });
});
