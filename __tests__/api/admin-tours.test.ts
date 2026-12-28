/**
 * @jest-environment node
 */

import { NextRequest } from 'next/server';

jest.mock('@/lib/auth/tour-auth', () => ({
  isAuthorizedTourEditor: jest.fn(),
  getTourEditorUserId: jest.fn(),
}));

jest.mock('@/lib/cache/revalidateTours', () => ({
  revalidateTourCaches: jest.fn(),
}));

jest.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: jest.fn(),
}));

jest.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: jest.fn(),
  },
}));

import { isAuthorizedTourEditor } from '@/lib/auth/tour-auth';
import { revalidateTourCaches } from '@/lib/cache/revalidateTours';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { supabase as publicSupabase } from '@/lib/supabase/client';
import { tourService } from '@/services/tours';
import {
  GET as listShopTours,
  POST as createShopTour,
} from '@/app/api/admin/shops/[shopId]/tours/route';
import {
  GET as getTour,
  PATCH as updateTour,
  DELETE as deleteTour,
} from '@/app/api/admin/tours/[tourId]/route';
import { GET as listLeads } from '@/app/api/admin/tours/leads/route';
import {
  GET as getLead,
  PATCH as updateLead,
} from '@/app/api/admin/tours/leads/[leadId]/route';
import { GET as exportLeads } from '@/app/api/admin/tours/leads/export/route';

const SHOP_ID = '11111111-1111-4111-8111-111111111111';
const TOUR_ID = '22222222-2222-4222-8222-222222222222';
const LEAD_ID = '33333333-3333-4333-8333-333333333333';

const mockShopRow = {
  id: SHOP_ID,
  provider_name: 'Chiang Mai Bikes',
  slug: 'chiang-mai-bikes',
  cities: {
    name: 'Chiang Mai',
    provinces: {
      name: 'Chiang Mai',
      countries: { code: 'TH', name: 'Thailand' },
    },
  },
};

const mockSavedTour = {
  id: TOUR_ID,
  shop_id: SHOP_ID,
  slug: 'chiang-mai-bikes-mae-hong-son-loop',
  name: 'Mae Hong Son Loop',
  summary: 'Five days through Northern Thailand.',
  description: null,
  status: 'active',
  source_url: 'https://chiangmaibikes.com/tours/mhs',
  source_name: null,
  bike_included: true,
  tour_type: 'guided',
  riding: 'on_road',
  style: 'loop',
  duration_days: 5,
  duration_nights: 4,
  duration_hours: null,
  duration_text: '5 days / 4 nights',
  distance_km: 650,
  group_min: 2,
  group_max: 8,
  difficulty: 3,
  languages: ['English'],
  start_city_id: null,
  end_city_id: null,
  best_season: 'Nov-Feb',
  included: ['Guide'],
  excluded: ['Flights'],
  highlights: ['1,864 curves'],
  itinerary: null,
  images: [],
  booking_url: null,
  booking_mode: 'request_form',
  price_note: null,
  last_crawled_at: null,
  created_at: '2026-12-27T00:00:00Z',
  updated_at: '2026-12-27T00:00:00Z',
  tour_prices: [
    {
      id: 'price-1',
      tour_id: TOUR_ID,
      label: 'Rider with CB500X',
      amount: 1480,
      currency: 'USD',
      basis: 'rental_included',
      unit: 'per_person',
      is_from: true,
      room: 'twin_shared',
      sort_order: 0,
    },
  ],
  tour_extras: [
    {
      id: 'extra-1',
      tour_id: TOUR_ID,
      name: 'Single room supplement',
      amount: 250,
      currency: 'USD',
      unit: 'total',
      note: null,
      sort_order: 0,
    },
  ],
};

describe('Admin Tour & Leads APIs', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (isAuthorizedTourEditor as jest.Mock).mockResolvedValue(true);
  });

  it('returns 401 on unauthenticated calls across all admin tour and lead routes', async () => {
    (isAuthorizedTourEditor as jest.Mock).mockResolvedValue(false);

    const responses = await Promise.all([
      listShopTours(new NextRequest(`http://localhost:3000/api/admin/shops/${SHOP_ID}/tours`), {
        params: Promise.resolve({ shopId: SHOP_ID }),
      }),
      createShopTour(
        new NextRequest(`http://localhost:3000/api/admin/shops/${SHOP_ID}/tours`, {
          method: 'POST',
          body: JSON.stringify({ name: 'Test' }),
        }),
        { params: Promise.resolve({ shopId: SHOP_ID }) }
      ),
      getTour(new NextRequest(`http://localhost:3000/api/admin/tours/${TOUR_ID}`), {
        params: Promise.resolve({ tourId: TOUR_ID }),
      }),
      updateTour(
        new NextRequest(`http://localhost:3000/api/admin/tours/${TOUR_ID}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'draft' }),
        }),
        { params: Promise.resolve({ tourId: TOUR_ID }) }
      ),
      deleteTour(
        new NextRequest(`http://localhost:3000/api/admin/tours/${TOUR_ID}`, {
          method: 'DELETE',
        }),
        { params: Promise.resolve({ tourId: TOUR_ID }) }
      ),
      listLeads(new NextRequest('http://localhost:3000/api/admin/tours/leads')),
      getLead(new NextRequest(`http://localhost:3000/api/admin/tours/leads/${LEAD_ID}`), {
        params: Promise.resolve({ leadId: LEAD_ID }),
      }),
      updateLead(
        new NextRequest(`http://localhost:3000/api/admin/tours/leads/${LEAD_ID}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'contacted' }),
        }),
        { params: Promise.resolve({ leadId: LEAD_ID }) }
      ),
      exportLeads(new NextRequest('http://localhost:3000/api/admin/tours/leads/export')),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(401);
    }
  });

  it('atomically saves tour + tour_prices + tour_extras via RPC and invalidates caches', async () => {
    const rpcMock = jest.fn().mockResolvedValue({ data: mockSavedTour, error: null });
    const mockAdmin = {
      rpc: rpcMock,
      from: jest.fn((table: string) => {
        if (table === 'rental_shops') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                maybeSingle: jest.fn().mockResolvedValue({ data: mockShopRow, error: null }),
              }),
            }),
          };
        }
        if (table === 'tours') {
          return {
            select: jest.fn((cols: string) => {
              if (cols === 'id') {
                return {
                  eq: jest.fn().mockReturnValue({
                    maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
                  }),
                };
              }
              return {
                eq: jest.fn().mockResolvedValue({ data: [], error: null }),
              };
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    };
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mockAdmin);

    const res = await createShopTour(
      new NextRequest(`http://localhost:3000/api/admin/shops/${SHOP_ID}/tours`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Mae Hong Son Loop',
          status: 'active',
          duration_days: 5,
          duration_nights: 4,
          booking_mode: 'request_form',
          prices: [
            {
              label: 'Rider with CB500X',
              amount: 1480,
              currency: 'USD',
              basis: 'rental_included',
              unit: 'per_person',
              is_from: true,
              room: 'twin_shared',
            },
          ],
          extras: [
            {
              name: 'Single room supplement',
              amount: 250,
              currency: 'USD',
              unit: 'total',
            },
          ],
        }),
      }),
      { params: Promise.resolve({ shopId: SHOP_ID }) }
    );

    expect(res.status).toBe(201);
    expect(rpcMock).toHaveBeenCalledWith(
      'save_tour_with_pricing',
      expect.objectContaining({
        p_tour: expect.objectContaining({
          shop_id: SHOP_ID,
          name: 'Mae Hong Son Loop',
          status: 'active',
        }),
        p_prices: expect.arrayContaining([
          expect.objectContaining({ amount: 1480, currency: 'USD', basis: 'rental_included' }),
        ]),
        p_extras: expect.arrayContaining([
          expect.objectContaining({ name: 'Single room supplement', amount: 250 }),
        ]),
      })
    );
    expect(revalidateTourCaches).toHaveBeenCalledWith({
      shopId: SHOP_ID,
      shopUrl: '/shop/thailand/chiang-mai/chiang-mai-bikes',
    });
  });

  it('rejects invalid active tour without duration or outbound_link without booking_url', async () => {
    const resNoDuration = await createShopTour(
      new NextRequest(`http://localhost:3000/api/admin/shops/${SHOP_ID}/tours`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Missing Duration Tour',
          status: 'active',
        }),
      }),
      { params: Promise.resolve({ shopId: SHOP_ID }) }
    );
    expect(resNoDuration.status).toBe(400);

    const resOutboundNoUrl = await createShopTour(
      new NextRequest(`http://localhost:3000/api/admin/shops/${SHOP_ID}/tours`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Outbound Without URL',
          status: 'draft',
          booking_mode: 'outbound_link',
        }),
      }),
      { params: Promise.resolve({ shopId: SHOP_ID }) }
    );
    expect(resOutboundNoUrl.status).toBe(400);
  });

  it('updates lead status/notes and escapes spreadsheet formulas in CSV export', async () => {
    const mockLeadRow = {
      id: LEAD_ID,
      tour_id: TOUR_ID,
      shop_id: SHOP_ID,
      tour_name_snapshot: '=HYPERLINK("https://evil.test")',
      requested_date: '2027-01-15',
      riders: 2,
      name: '+Alex',
      email: 'alex@example.com',
      phone: '-66812345678',
      message: '@SUM(A1:A5)',
      status: 'contacted',
      source_page: '/shop/thailand/chiang-mai/chiang-mai-bikes',
      consented: true,
      ip_hash: 'abc',
      user_agent: null,
      admin_notes: 'Forwarded via WhatsApp',
      notification_status: 'sent',
      created_at: '2026-12-27T05:00:00Z',
      updated_at: '2026-12-27T05:10:00Z',
      rental_shops: mockShopRow,
      tours: { id: TOUR_ID, slug: 'chiang-mai-bikes-mae-hong-son-loop' },
    };

    const mockAdmin = {
      from: jest.fn((table: string) => {
        if (table === 'tour_leads') {
          return {
            update: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                select: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({ data: mockLeadRow, error: null }),
                }),
              }),
            }),
            select: jest.fn((_cols: string, opts?: any) => {
              if (opts?.head) {
                return {
                  eq: jest.fn().mockResolvedValue({ count: 1, error: null }),
                };
              }
              const builder: any = {
                eq: jest.fn(() => builder),
                gte: jest.fn(() => builder),
                lte: jest.fn(() => builder),
                order: jest.fn(() => builder),
                range: jest.fn().mockResolvedValue({
                  data: [mockLeadRow],
                  count: 1,
                  error: null,
                }),
              };
              return builder;
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    };
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mockAdmin);

    const patchRes = await updateLead(
      new NextRequest(`http://localhost:3000/api/admin/tours/leads/${LEAD_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'contacted', admin_notes: 'Forwarded via WhatsApp' }),
      }),
      { params: Promise.resolve({ leadId: LEAD_ID }) }
    );
    expect(patchRes.status).toBe(200);

    const csvRes = await exportLeads(
      new NextRequest('http://localhost:3000/api/admin/tours/leads/export?status=contacted')
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('Content-Type')).toContain('text/csv');
    const csvText = await csvRes.text();
    expect(csvText).toContain(`"'=HYPERLINK(""https://evil.test"")"`);
    expect(csvText).toContain("'+Alex");
    expect(csvText).toContain("'-66812345678");
    expect(csvText).toContain("'@SUM(A1:A5)");
  });

  it('sends only explicitly patched fields on PATCH/prices-only update and returns 409 on stale write', async () => {
    const rpcMock = jest
      .fn()
      .mockResolvedValueOnce({ data: mockSavedTour, error: null })
      .mockResolvedValueOnce({
        data: null,
        error: { code: '40001', message: 'Stale tour write: updated_at mismatch' },
      });

    const mockAdmin = {
      rpc: rpcMock,
      from: jest.fn((table: string) => {
        if (table === 'tours') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                maybeSingle: jest.fn().mockResolvedValue({ data: mockSavedTour, error: null }),
              }),
            }),
          };
        }
        if (table === 'rental_shops') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                maybeSingle: jest.fn().mockResolvedValue({ data: mockShopRow, error: null }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    };
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mockAdmin);

    // Prices-only PATCH must NOT send untouched fields (name, summary, description, status, etc.)
    const pricesOnlyRes = await updateTour(
      new NextRequest(`http://localhost:3000/api/admin/tours/${TOUR_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prices: [
            {
              label: 'Updated Tier',
              amount: 1590,
              currency: 'USD',
              basis: 'rental_included',
              unit: 'per_person',
              is_from: true,
              room: 'twin_shared',
            },
          ],
        }),
      }),
      { params: Promise.resolve({ tourId: TOUR_ID }) }
    );
    expect(pricesOnlyRes.status).toBe(200);
    expect(rpcMock).toHaveBeenNthCalledWith(1, 'save_tour_with_pricing', {
      p_tour: {
        id: TOUR_ID,
        shop_id: SHOP_ID,
      },
      p_prices: [expect.objectContaining({ label: 'Updated Tier', amount: 1590 })],
      p_extras: null,
    });

    // Stale expected_updated_at conflict returns 409
    const staleRes = await updateTour(
      new NextRequest(`http://localhost:3000/api/admin/tours/${TOUR_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summary: 'Concurrent edit',
          expected_updated_at: '2026-12-26T00:00:00.000Z',
        }),
      }),
      { params: Promise.resolve({ tourId: TOUR_ID }) }
    );
    expect(staleRes.status).toBe(409);
  });

  it('returns the real filtered database count for public paginated listTours (including later offsets)', async () => {
    const makeBuilder = (rows: any[], exactCount: number) => {
      const builder: any = {
        eq: jest.fn(() => builder),
        order: jest.fn(() => builder),
        range: jest.fn().mockResolvedValue({
          data: rows,
          count: exactCount,
          error: null,
        }),
      };
      return builder;
    };

    (publicSupabase.from as jest.Mock)
      .mockReturnValueOnce({
        select: jest.fn(() => makeBuilder([mockSavedTour], 12)),
      })
      .mockReturnValueOnce({
        select: jest.fn(() => makeBuilder([], 12)),
      });

    const page1 = await tourService.listTours({ publicOnly: true, limit: 1, offset: 0 });
    expect(page1.tours).toHaveLength(1);
    expect(page1.total).toBe(12);

    const beyondEnd = await tourService.listTours({ publicOnly: true, limit: 1, offset: 50 });
    expect(beyondEnd.tours).toHaveLength(0);
    expect(beyondEnd.total).toBe(12);
  });

  it('paginates CSV export across all matching pages and explicitly errors if total exceeds max cap', async () => {
    const makeLead = (idx: number) => ({
      id: `lead-${idx}`,
      tour_id: TOUR_ID,
      shop_id: SHOP_ID,
      tour_name_snapshot: `Tour ${idx}`,
      requested_date: '2027-01-15',
      riders: 1,
      name: `Rider ${idx}`,
      email: `rider${idx}@example.com`,
      phone: null,
      message: null,
      status: 'new' as const,
      source_page: '/shop/thailand/chiang-mai/chiang-mai-bikes',
      consented: true,
      include_similar_shops: idx % 2 === 1,
      ip_hash: 'hash',
      user_agent: null,
      admin_notes: null,
      notification_status: 'sent' as const,
      created_at: '2026-12-27T05:00:00Z',
      updated_at: '2026-12-27T05:00:00Z',
      shop_name: 'Chiang Mai Bikes',
      shop_url: '/shop/thailand/chiang-mai/chiang-mai-bikes',
      tour_slug: 'chiang-mai-bikes-mae-hong-son-loop',
    });

    const page1 = Array.from({ length: 500 }, (_, i) => makeLead(i + 1));
    const page2 = Array.from({ length: 120 }, (_, i) => makeLead(501 + i));

    const listSpy = jest
      .spyOn(tourService, 'listTourLeads')
      .mockResolvedValueOnce({ leads: page1, total: 620, newCount: 620 })
      .mockResolvedValueOnce({ leads: page2, total: 620, newCount: 620 });

    const multiPageRes = await exportLeads(
      new NextRequest('http://localhost:3000/api/admin/tours/leads/export')
    );
    expect(multiPageRes.status).toBe(200);
    expect(listSpy).toHaveBeenCalledTimes(2);
    expect(listSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ limit: 500, offset: 0 })
    );
    expect(listSpy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ limit: 500, offset: 500 })
    );
    const csvText = await multiPageRes.text();
    expect(csvText.split('\r\n')[0]).toContain('include_similar_shops');
    expect(csvText).toContain('Rider 1');
    expect(csvText).toContain('Rider 620');

    // Explicit 422 error when matching rows exceed the 10,000 cap (no silent truncation)
    listSpy.mockResolvedValueOnce({ leads: page1, total: 10_001, newCount: 10_001 });
    const tooLargeRes = await exportLeads(
      new NextRequest('http://localhost:3000/api/admin/tours/leads/export')
    );
    expect(tooLargeRes.status).toBe(422);
    const tooLargeBody = await tooLargeRes.json();
    expect(tooLargeBody.error).toMatch(/maximum/i);

    listSpy.mockRestore();
  });

  it('loads a single tour lead by ID via GET /api/admin/tours/leads/[leadId]', async () => {
    const getByIdSpy = jest.spyOn(tourService, 'getTourLeadById').mockResolvedValueOnce({
      id: LEAD_ID,
      tour_id: TOUR_ID,
      shop_id: SHOP_ID,
      tour_name_snapshot: 'Older Deep-Linked Tour',
      requested_date: '2027-02-01',
      riders: 1,
      name: 'Older Rider',
      email: 'older@example.com',
      phone: null,
      message: null,
      status: 'new',
      source_page: '/shop/thailand/chiang-mai/chiang-mai-bikes',
      consented: true,
      include_similar_shops: true,
      ip_hash: 'hash',
      user_agent: null,
      admin_notes: null,
      notification_status: 'sent',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      shop_name: 'Chiang Mai Bikes',
      shop_url: '/shop/thailand/chiang-mai/chiang-mai-bikes',
      tour_slug: 'chiang-mai-bikes-mae-hong-son-loop',
    });

    const res = await getLead(
      new NextRequest(`http://localhost:3000/api/admin/tours/leads/${LEAD_ID}`),
      { params: Promise.resolve({ leadId: LEAD_ID }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.lead.id).toBe(LEAD_ID);
    expect(body.lead.tour_name_snapshot).toBe('Older Deep-Linked Tour');
    getByIdSpy.mockRestore();
  });
});
