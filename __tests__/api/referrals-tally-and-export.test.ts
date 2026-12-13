/** @jest-environment node */

import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { POST as postTally } from '@/app/api/referrals/tally/route';
import { GET as getExportCsv } from '@/app/api/admin/referrals/export/route';
import { getBearerAdminCaller, isAuthorizedAdmin } from '@/lib/auth/admin-auth';
import {
  ReferralTallyError,
  referralTallyService,
} from '@/services/referral-tallies';

jest.mock('@/lib/auth/admin-auth', () => ({
  isAuthorizedAdmin: jest.fn(),
  getBearerAdminCaller: jest.fn(),
}));

jest.mock('@/services/referral-tallies', () => {
  const actual = jest.requireActual('@/services/referral-tallies');
  return {
    ...actual,
    referralTallyService: {
      recordReferralTally: jest.fn(),
      listDailyReferralTallies: jest.fn(),
    },
  };
});

const SHOP_A = '11111111-1111-4111-8111-111111111111';
const SHOP_B = '22222222-2222-4222-8222-222222222222';

describe('POST /api/referrals/tally (#259)', () => {
  const originalServerMode = process.env.GMR_REFERRAL_TALLY_MODE;
  const originalClientMode = process.env.NEXT_PUBLIC_GMR_REFERRAL_TALLY_MODE;

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.GMR_REFERRAL_TALLY_MODE;
    delete process.env.NEXT_PUBLIC_GMR_REFERRAL_TALLY_MODE;
    (referralTallyService.recordReferralTally as jest.Mock).mockResolvedValue({
      reportingDay: '2026-12-12',
    });
  });

  afterAll(() => {
    if (originalServerMode === undefined) delete process.env.GMR_REFERRAL_TALLY_MODE;
    else process.env.GMR_REFERRAL_TALLY_MODE = originalServerMode;
    if (originalClientMode === undefined) delete process.env.NEXT_PUBLIC_GMR_REFERRAL_TALLY_MODE;
    else process.env.NEXT_PUBLIC_GMR_REFERRAL_TALLY_MODE = originalClientMode;
  });

  it('rejects malformed payloads and invalid eventKind/channel pairings with 400', async () => {
    const badJson = new NextRequest('http://localhost:3000/api/referrals/tally', {
      method: 'POST',
      body: 'not-json',
    });
    expect((await postTally(badJson)).status).toBe(400);

    const badPairing = new NextRequest('http://localhost:3000/api/referrals/tally', {
      method: 'POST',
      body: JSON.stringify({
        shopId: SHOP_A,
        eventKind: 'referral',
        channel: 'directions',
        ga4Eligible: true,
      }),
    });
    expect((await postTally(badPairing)).status).toBe(400);
    expect(referralTallyService.recordReferralTally).not.toHaveBeenCalled();
  });

  it('enforces consent_only mode by default: records opted-in clicks and ignores declined clicks', async () => {
    const declinedReq = new NextRequest('http://localhost:3000/api/referrals/tally', {
      method: 'POST',
      body: JSON.stringify({
        shopId: SHOP_A,
        eventKind: 'referral',
        channel: 'phone',
        ga4Eligible: false,
      }),
    });
    const declinedRes = await postTally(declinedReq);
    expect(declinedRes.status).toBe(202);
    expect(await declinedRes.json()).toEqual({
      accepted: false,
      mode: 'consent_only',
      reason: 'consent_only_mode',
    });
    expect(referralTallyService.recordReferralTally).not.toHaveBeenCalled();

    const optedInReq = new NextRequest('http://localhost:3000/api/referrals/tally', {
      method: 'POST',
      body: JSON.stringify({
        shopId: SHOP_A,
        eventKind: 'referral',
        channel: 'website',
        ga4Eligible: true,
      }),
    });
    const optedInRes = await postTally(optedInReq);
    expect(optedInRes.status).toBe(202);
    expect(await optedInRes.json()).toEqual({
      accepted: true,
      reportingDay: '2026-12-12',
      mode: 'consent_only',
    });
    expect(referralTallyService.recordReferralTally).toHaveBeenCalledWith({
      shopId: SHOP_A,
      eventKind: 'referral',
      channel: 'website',
      ga4Eligible: true,
    });
  });

  it('records declined clicks with ga4Eligible=false when all_traffic mode is explicitly cleared', async () => {
    process.env.GMR_REFERRAL_TALLY_MODE = 'all_traffic';

    const req = new NextRequest('http://localhost:3000/api/referrals/tally', {
      method: 'POST',
      body: JSON.stringify({
        shopId: SHOP_B,
        eventKind: 'map',
        channel: 'open_map',
        ga4Eligible: false,
      }),
    });
    const res = await postTally(req);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({
      accepted: true,
      reportingDay: '2026-12-12',
      mode: 'all_traffic',
    });
    expect(referralTallyService.recordReferralTally).toHaveBeenCalledWith({
      shopId: SHOP_B,
      eventKind: 'map',
      channel: 'open_map',
      ga4Eligible: false,
    });
  });

  it('returns 400 when shopId does not exist', async () => {
    (referralTallyService.recordReferralTally as jest.Mock).mockRejectedValue(
      new ReferralTallyError('Invalid shop or referral channel', 400)
    );

    const req = new NextRequest('http://localhost:3000/api/referrals/tally', {
      method: 'POST',
      body: JSON.stringify({
        shopId: SHOP_A,
        eventKind: 'referral',
        channel: 'phone',
        ga4Eligible: true,
      }),
    });
    const res = await postTally(req);
    expect(res.status).toBe(400);
  });
});

describe('GET /api/admin/referrals/export (#259)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.GMR_REFERRAL_TALLY_MODE;
    delete process.env.GMR_REFERRAL_REPORTING_TIMEZONE;
    (isAuthorizedAdmin as jest.Mock).mockResolvedValue(false);
    (getBearerAdminCaller as jest.Mock).mockResolvedValue({
      authorized: false,
      user: null,
    });
  });

  it('rejects unauthenticated and non-admin callers with 401', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/admin/referrals/export?from=2026-12-01&to=2026-12-12'
    );
    const res = await getExportCsv(req);
    expect(res.status).toBe(401);
    expect(referralTallyService.listDailyReferralTallies).not.toHaveBeenCalled();
  });

  it('validates date ranges and filter parameters', async () => {
    (isAuthorizedAdmin as jest.Mock).mockResolvedValue(true);

    const badDate = new NextRequest(
      'http://localhost:3000/api/admin/referrals/export?from=2026-02-30&to=2026-12-12'
    );
    expect((await getExportCsv(badDate)).status).toBe(400);

    const reversedRange = new NextRequest(
      'http://localhost:3000/api/admin/referrals/export?from=2026-12-12&to=2026-12-01'
    );
    expect((await getExportCsv(reversedRange)).status).toBe(400);

    const badShop = new NextRequest(
      'http://localhost:3000/api/admin/referrals/export?from=2026-12-01&to=2026-12-12&shopId=not-a-uuid'
    );
    expect((await getExportCsv(badShop)).status).toBe(400);
  });

  it('returns private CSV with explicit coverage headers and exact counts for authorized admins', async () => {
    (getBearerAdminCaller as jest.Mock).mockResolvedValue({
      authorized: true,
      user: { id: 'admin-1' },
    });
    (referralTallyService.listDailyReferralTallies as jest.Mock).mockResolvedValue([
      {
        reportingDay: '2026-12-11',
        shopId: SHOP_A,
        shopName: 'Chiang Mai Bikes',
        eventKind: 'referral',
        channel: 'phone',
        totalClicks: 4,
        ga4EligibleClicks: 4,
      },
      {
        reportingDay: '2026-12-11',
        shopId: SHOP_A,
        shopName: 'Chiang Mai Bikes',
        eventKind: 'map',
        channel: 'open_map',
        totalClicks: 2,
        ga4EligibleClicks: 2,
      },
    ]);

    const req = new NextRequest(
      'http://localhost:3000/api/admin/referrals/export?from=2026-12-10&to=2026-12-12'
    );
    const res = await getExportCsv(req);

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('Content-Disposition')).toBe(
      'attachment; filename="gmr-referrals-2026-12-10-to-2026-12-12.csv"'
    );
    expect(res.headers.get('Cache-Control')).toBe('private, no-store, max-age=0');
    expect(res.headers.get('X-GMR-Referral-Coverage-Mode')).toBe('consent_only');
    expect(res.headers.get('X-GMR-Reporting-Timezone')).toBe('Asia/Bangkok');

    const body = await res.text();
    const lines = body.trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe(
      `2026-12-11,Asia/Bangkok,consent_only,${SHOP_A},Chiang Mai Bikes,referral,phone,4,4`
    );
    expect(lines[2]).toBe(
      `2026-12-11,Asia/Bangkok,consent_only,${SHOP_A},Chiang Mai Bikes,map,open_map,2,2`
    );
    expect(referralTallyService.listDailyReferralTallies).toHaveBeenCalledWith({
      from: '2026-12-10',
      to: '2026-12-12',
      shopId: undefined,
      includeMaps: true,
    });
  });
});

describe('referral_daily_tallies migration invariants (#259)', () => {
  const migrationPath = path.join(
    process.cwd(),
    'supabase/migrations/20261213000000_create_referral_daily_tallies.sql'
  );
  const sql = fs.readFileSync(migrationPath, 'utf8');

  it('enforces RLS, admin-only SELECT, service_role-only RPC execute, and zero rider/session columns', () => {
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('USING (public.is_admin())');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.increment_referral_daily_tally');
    expect(sql).toContain('TO service_role');
    expect(sql).toContain("event_kind = 'referral'");
    expect(sql).toContain("event_kind = 'map'");
    expect(sql.toLowerCase()).not.toMatch(/\b(rider_id|session_id|ip_address|user_agent)\b/);
  });
});
