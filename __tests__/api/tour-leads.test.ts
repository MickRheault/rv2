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
  recentLeads?: any[];
} = {}) {
  const insertedLeads: any[] = [];
  const leadUpdates: Array<{ payload: any; id: string }> = [];

  const mock = {
    from: jest.fn((table: string) => {
      if (table === 'rental_shops') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({
                data: {
                  id: SHOP_ID,
                  provider_name: 'Chiang Mai Bikes',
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
                    booking_mode: 'request_form',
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
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                gte: jest.fn().mockResolvedValue({
                  data: options.recentLeads ?? [],
                  error: null,
                }),
              }),
            }),
          }),
          insert: jest.fn((row: any) => {
            insertedLeads.push(row);
            return {
              select: jest.fn().mockReturnValue({
                single: jest.fn().mockResolvedValue({
                  data: { id: LEAD_ID },
                  error: null,
                }),
              }),
            };
          }),
          update: jest.fn((payload: any) => ({
            eq: jest.fn((_col: string, id: string) => {
              leadUpdates.push({ payload, id });
              return Promise.resolve({ error: null });
            }),
          })),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    }),
  };

  return { mock, insertedLeads, leadUpdates };
}

describe('POST /api/tours/leads', () => {
  const originalWebhook = process.env.DISCORD_TOUR_LEADS_WEBHOOK_URL;
  const originalSecret = process.env.TOUR_LEAD_IP_HASH_SECRET;

  beforeEach(() => {
    jest.clearAllMocks();
    resetRateLimits();
    process.env.DISCORD_TOUR_LEADS_WEBHOOK_URL = 'https://discord.example.com/api/webhooks/test';
    process.env.TOUR_LEAD_IP_HASH_SECRET = 'test-hmac-secret';
    (global.fetch as jest.Mock) = jest.fn().mockResolvedValue({ ok: true, status: 204 });
  });

  afterAll(() => {
    process.env.DISCORD_TOUR_LEADS_WEBHOOK_URL = originalWebhook;
    process.env.TOUR_LEAD_IP_HASH_SECRET = originalSecret;
  });

  it('inserts tour_leads with hashed IP (no raw IP), sends Discord embed, and returns 201', async () => {
    const { mock, insertedLeads, leadUpdates } = buildMockSupabase();
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);

    const res = await POST(makeRequest(makeValidPayload(), '198.51.100.77'));
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body).toEqual({ accepted: true, id: LEAD_ID });
    expect(res.headers.get('Cache-Control')).toContain('no-store');

    expect(insertedLeads).toHaveLength(1);
    expect(insertedLeads[0].tour_name_snapshot).toBe('Mae Hong Son Loop');
    expect(insertedLeads[0].ip_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(insertedLeads[0].ip_hash).not.toContain('198.51.100.77');

    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [webhookUrl, fetchOpts] = (global.fetch as jest.Mock).mock.calls[0];
    expect(webhookUrl).toBe('https://discord.example.com/api/webhooks/test');
    expect(fetchOpts.body).toContain('Mae Hong Son Loop');
    expect(fetchOpts.body).toContain(`/admin/tours/leads?lead=${LEAD_ID}`);

    expect(leadUpdates).toContainEqual({
      payload: { notification_status: 'sent' },
      id: LEAD_ID,
    });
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

  it('silently accepts honeypot submissions with 201 and performs zero DB writes or Discord calls', async () => {
    const { mock, insertedLeads } = buildMockSupabase();
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);

    const res = await POST(
      makeRequest(makeValidPayload({ company_website: 'https://spam-bot.example' }))
    );
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body).toEqual({ accepted: true });
    expect(insertedLeads).toHaveLength(0);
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

  it('suppresses duplicate submissions within 10 minutes with 200 duplicate:true and no new insert', async () => {
    const { mock, insertedLeads } = buildMockSupabase({
      recentLeads: [{ id: 'existing-lead', email: 'ALEX@example.com' }],
    });
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);

    const res = await POST(makeRequest(makeValidPayload()));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ accepted: true, duplicate: true });
    expect(insertedLeads).toHaveLength(0);
    expect(global.fetch).not.toHaveBeenCalled();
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
