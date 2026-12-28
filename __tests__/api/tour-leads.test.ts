/**
 * @jest-environment node
 */

import { NextRequest } from 'next/server';
import { resetRateLimits } from '@/lib/api/rate-limit';

jest.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: jest.fn(),
}));

import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { POST } from '@/app/api/tours/leads/route';

const SHOP_ID = '11111111-1111-4111-8111-111111111111';
const TOUR_ID = '22222222-2222-4222-8222-222222222222';
const LEAD_ID = '33333333-3333-4333-8333-333333333333';

function futureDate(daysAhead = 14): string {
  const dt = new Date(Date.now() + daysAhead * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

function makeValidPayload(overrides: Record<string, unknown> = {}) {
  return {
    tour_id: TOUR_ID,
    shop_id: SHOP_ID,
    requested_date: futureDate(14),
    riders: 2,
    name: 'Alex Rider',
    email: 'alex@example.com',
    phone: '+66 81 234 5678',
    message: 'Looking forward to riding the Mae Hong Son loop.',
    source_page: '/shop/thailand/chiang-mai/chiang-mai-bikes',
    consented: true,
    ...overrides,
  };
}

function makeRequest(body: Record<string, unknown>, ip = '203.0.113.10') {
  return new NextRequest('http://localhost:3000/api/tours/leads', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': ip,
      'user-agent': 'JestTestAgent/1.0',
    },
    body: JSON.stringify(body),
  });
}

function buildMockSupabase(options: {
  shopStatus?: string;
  tourStatus?: string;
  tourDurationDays?: number | null;
  bookingMode?: string;
  bookingUrl?: string | null;
  rpcResult?: { data: any; error: any };
  statusUpdateError?: { message: string } | null;
} = {}) {
  const submittedLeads: any[] = [];
  const leadUpdates: Array<{ payload: any; id: string }> = [];

  const mock = {
    rpc: jest.fn((fn: string, args: any) => {
      if (fn !== 'submit_tour_lead') {
        throw new Error(`Unexpected RPC: ${fn}`);
      }
      submittedLeads.push(args.p_lead);
      if (options.rpcResult) {
        return Promise.resolve(options.rpcResult);
      }
      return Promise.resolve({
        data: { inserted: true, duplicate: false, id: LEAD_ID },
        error: null,
      });
    }),
    from: jest.fn((table: string) => {
      if (table === 'rental_shops') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({
                data: {
                  id: SHOP_ID,
                  provider_name: 'Chiang Mai Bikes',
                  phone: '+66 81 234 5678',
                  website: 'https://chiangmaibikes.com',
                  business_status_id: 1,
                  business_statuses: {
                    id: 1,
                    status_code: options.shopStatus ?? 'OPERATIONAL',
                  },
                },
                error: null,
              }),
            }),
          }),
        };
      }

      if (table === 'tours') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                maybeSingle: jest.fn().mockResolvedValue({
                  data: {
                    id: TOUR_ID,
                    shop_id: SHOP_ID,
                    name: 'Mae Hong Son Loop',
                    status: options.tourStatus ?? 'active',
                    duration_days:
                      options.tourDurationDays === undefined ? 5 : options.tourDurationDays,
                    duration_hours: null,
                    price_note: null,
                    booking_mode: options.bookingMode ?? 'request_form',
                    booking_url: options.bookingUrl ?? null,
                    tour_prices: [{ amount: 1480, currency: 'USD' }],
                  },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }

      if (table === 'tour_leads') {
        return {
          update: jest.fn((payload: any) => ({
            eq: jest.fn((_col: string, id: string) => {
              leadUpdates.push({ payload, id });
              return Promise.resolve({ error: options.statusUpdateError ?? null });
            }),
          })),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    }),
  };

  return { mock, submittedLeads, leadUpdates };
}

describe('POST /api/tours/leads', () => {
  const originalWebhook = process.env.DISCORD_TOUR_LEADS_WEBHOOK_URL;
  const originalSecret = process.env.TOUR_LEAD_IP_HASH_SECRET;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  beforeEach(() => {
    jest.clearAllMocks();
    resetRateLimits();
    process.env.DISCORD_TOUR_LEADS_WEBHOOK_URL = 'https://discord.example.com/api/webhooks/test';
    process.env.TOUR_LEAD_IP_HASH_SECRET = 'test-hmac-secret';
    (process.env as Record<string, string | undefined>).NODE_ENV = 'test';
    (global.fetch as jest.Mock) = jest.fn().mockResolvedValue({ ok: true, status: 204 });
  });

  afterAll(() => {
    process.env.DISCORD_TOUR_LEADS_WEBHOOK_URL = originalWebhook;
    process.env.TOUR_LEAD_IP_HASH_SECRET = originalSecret;
    (process.env as Record<string, string | undefined>).NODE_ENV = originalNodeEnv;
    process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceRoleKey;
  });

  it('inserts tour_leads via atomic RPC with hashed IP (no raw IP), sends Discord embed, and returns 201', async () => {
    const { mock, submittedLeads, leadUpdates } = buildMockSupabase();
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);

    const res = await POST(makeRequest(makeValidPayload(), '198.51.100.77'));
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body).toEqual({ accepted: true, id: LEAD_ID });
    expect(res.headers.get('Cache-Control')).toContain('no-store');

    expect(submittedLeads).toHaveLength(1);
    expect(submittedLeads[0].tour_name_snapshot).toBe('Mae Hong Son Loop');
    expect(submittedLeads[0].include_similar_shops).toBe(false);
    expect(submittedLeads[0].ip_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(submittedLeads[0].ip_hash).not.toContain('198.51.100.77');

    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [webhookUrl, fetchOpts] = (global.fetch as jest.Mock).mock.calls[0];
    expect(webhookUrl).toBe('https://discord.example.com/api/webhooks/test');
    expect(fetchOpts.body).toContain('Mae Hong Son Loop');
    expect(fetchOpts.body).toContain(`/admin/tours/leads?lead=${LEAD_ID}`);
    expect(fetchOpts.body).toContain('No — this shop only');

    expect(leadUpdates).toContainEqual({
      payload: { notification_status: 'sent' },
      id: LEAD_ID,
    });
  });

  it('forwards include_similar_shops=true to submit_tour_lead RPC and Discord notification', async () => {
    const { mock, submittedLeads } = buildMockSupabase();
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);

    const res = await POST(
      makeRequest(makeValidPayload({ include_similar_shops: true }), '198.51.100.78')
    );
    expect(res.status).toBe(201);
    expect(submittedLeads).toHaveLength(1);
    expect(submittedLeads[0].include_similar_shops).toBe(true);

    const [, fetchOpts] = (global.fetch as jest.Mock).mock.calls[0];
    expect(fetchOpts.body).toContain('Yes — check alternatives');
    expect(fetchOpts.body).toContain('Compare alternatives');
  });

  it('fails open when Discord returns 500: marks notification_status=failed and still returns 201', async () => {
    const { mock, leadUpdates } = buildMockSupabase();
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);
    (global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 500 });

    const res = await POST(makeRequest(makeValidPayload()));
    expect(res.status).toBe(201);
    expect(leadUpdates).toContainEqual({
      payload: { notification_status: 'failed' },
      id: LEAD_ID,
    });
  });

  it('logs notification_status update { error } for diagnosability without failing the 201 response', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { mock } = buildMockSupabase({
      statusUpdateError: { message: 'update failed' },
    });
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);

    const res = await POST(makeRequest(makeValidPayload()));
    expect(res.status).toBe(201);
    expect(errSpy).toHaveBeenCalledWith(
      'Failed to update tour lead notification_status:',
      LEAD_ID,
      { message: 'update failed' }
    );
    errSpy.mockRestore();
  });

  it('silently accepts honeypot submissions with 201 and performs zero DB writes or Discord calls', async () => {
    const { mock, submittedLeads } = buildMockSupabase();
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);

    const res = await POST(
      makeRequest(makeValidPayload({ company_website: 'https://spam-bot.example' }))
    );
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body).toEqual({ accepted: true });
    expect(submittedLeads).toHaveLength(0);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('returns 429 with rate-limit headers on the 6th request per minute from the same IP', async () => {
    const { mock } = buildMockSupabase();
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);

    for (let i = 0; i < 5; i++) {
      const res = await POST(
        makeRequest(makeValidPayload({ email: `rider${i}@example.com` }), '198.51.100.99')
      );
      expect(res.status).toBe(201);
    }

    const sixthRes = await POST(
      makeRequest(makeValidPayload({ email: 'rider6@example.com' }), '198.51.100.99')
    );
    expect(sixthRes.status).toBe(429);
    expect(sixthRes.headers.get('X-RateLimit-Remaining')).toBe('0');
  });

  it('suppresses duplicate submissions atomically via RPC with 200 duplicate:true and no Discord notification', async () => {
    const { mock } = buildMockSupabase({
      rpcResult: {
        data: { inserted: false, duplicate: true, id: 'existing-lead' },
        error: null,
      },
    });
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);

    const res = await POST(makeRequest(makeValidPayload()));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ accepted: true, duplicate: true });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('treats duplicate-check / submit RPC errors as 500 failures (never as non-duplicate)', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { mock } = buildMockSupabase({
      rpcResult: {
        data: null,
        error: { message: 'database unavailable' },
      },
    });
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);

    const res = await POST(makeRequest(makeValidPayload()));
    expect(res.status).toBe(500);
    expect(global.fetch).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('rejects outbound_link (with valid URL) and contact_only tours while allowing invalid outbound_link fallback', async () => {
    const outboundMock = buildMockSupabase({
      bookingMode: 'outbound_link',
      bookingUrl: 'https://chiangmaibikes.com/book/mhs',
    });
    (getSupabaseAdmin as jest.Mock).mockReturnValue(outboundMock.mock);
    const outboundRes = await POST(makeRequest(makeValidPayload(), '198.51.100.61'));
    expect(outboundRes.status).toBe(400);
    expect(outboundMock.submittedLeads).toHaveLength(0);
    expect(global.fetch).not.toHaveBeenCalled();

    const contactMock = buildMockSupabase({
      bookingMode: 'contact_only',
      bookingUrl: null,
    });
    (getSupabaseAdmin as jest.Mock).mockReturnValue(contactMock.mock);
    const contactRes = await POST(makeRequest(makeValidPayload(), '198.51.100.62'));
    expect(contactRes.status).toBe(400);
    expect(contactMock.submittedLeads).toHaveLength(0);
    expect(global.fetch).not.toHaveBeenCalled();

    // Invalid outbound URL falls back to request_form per resolveTourBookingAction
    const fallbackMock = buildMockSupabase({
      bookingMode: 'outbound_link',
      bookingUrl: 'javascript:alert(1)',
    });
    (getSupabaseAdmin as jest.Mock).mockReturnValue(fallbackMock.mock);
    const fallbackRes = await POST(makeRequest(makeValidPayload(), '198.51.100.63'));
    expect(fallbackRes.status).toBe(201);
    expect(fallbackMock.submittedLeads).toHaveLength(1);
  });

  it('fails fast with 500 in production when TOUR_LEAD_IP_HASH_SECRET is missing (no service-role fallback)', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.TOUR_LEAD_IP_HASH_SECRET;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'should-never-be-used-for-ip-hashing';
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';

    const { mock, submittedLeads } = buildMockSupabase();
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);

    const res = await POST(makeRequest(makeValidPayload(), '198.51.100.70'));
    expect(res.status).toBe(500);
    expect(submittedLeads).toHaveLength(0);
    expect(global.fetch).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('uses dev-only fallback when TOUR_LEAD_IP_HASH_SECRET is unset outside production', async () => {
    delete process.env.TOUR_LEAD_IP_HASH_SECRET;
    (process.env as Record<string, string | undefined>).NODE_ENV = 'development';

    const { mock, submittedLeads } = buildMockSupabase();
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);

    const res = await POST(makeRequest(makeValidPayload(), '198.51.100.71'));
    expect(res.status).toBe(201);
    expect(submittedLeads).toHaveLength(1);
    expect(submittedLeads[0].ip_hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('rejects past dates, invalid riders, invalid email, missing consent, and >2000 char messages', async () => {
    const { mock } = buildMockSupabase();
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);

    const invalidCases = [
      makeValidPayload({ requested_date: '2020-01-01' }),
      makeValidPayload({ riders: 0 }),
      makeValidPayload({ riders: 21 }),
      makeValidPayload({ email: 'not-an-email' }),
      makeValidPayload({ consented: false }),
      makeValidPayload({ message: 'x'.repeat(2001) }),
    ];

    for (let i = 0; i < invalidCases.length; i++) {
      const res = await POST(makeRequest(invalidCases[i], `198.51.100.${i + 1}`));
      expect(res.status).toBe(400);
    }
  });

  it('returns 404 for draft tours and inactive shops', async () => {
    const draftMock = buildMockSupabase({ tourStatus: 'draft' });
    (getSupabaseAdmin as jest.Mock).mockReturnValue(draftMock.mock);
    const draftRes = await POST(makeRequest(makeValidPayload(), '198.51.100.51'));
    expect(draftRes.status).toBe(404);

    const inactiveShopMock = buildMockSupabase({ shopStatus: 'CLOSED_PERMANENTLY' });
    (getSupabaseAdmin as jest.Mock).mockReturnValue(inactiveShopMock.mock);
    const inactiveRes = await POST(makeRequest(makeValidPayload(), '198.51.100.52'));
    expect(inactiveRes.status).toBe(404);
  });
});
