/**
 * @jest-environment node
 */

jest.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: jest.fn(),
}));

jest.mock('@/lib/cache/revalidateTours', () => ({
  revalidateTourCaches: jest.fn(),
}));

import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { revalidateTourCaches } from '@/lib/cache/revalidateTours';
import {
  ChangeProposalService,
  ProposalItemValidationError,
} from '@/services/change-proposals';

const SHOP_ID = '11111111-1111-4111-8111-111111111111';
const PROPOSAL_ID = '44444444-4444-4444-8444-444444444444';
const TOUR_ID = '22222222-2222-4222-8222-222222222222';
const ITEM_ADD_ID = '55555555-5555-4555-8555-555555555551';
const ITEM_UPD_ID = '55555555-5555-4555-8555-555555555552';
const ITEM_DEL_ID = '55555555-5555-4555-8555-555555555553';

function createStagingMockSupabase(existingTours: any[] = []) {
  const insertedItems: any[] = [];
  const mock = {
    from: jest.fn((table: string) => {
      if (table === 'rental_shops') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({
                data: { id: SHOP_ID, slug: 'chiang-mai-bikes' },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'tours') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({
              data: existingTours,
              error: null,
            }),
          }),
        };
      }
      if (table === 'change_proposals') {
        return {
          insert: jest.fn().mockReturnValue({
            select: jest.fn().mockReturnValue({
              single: jest.fn().mockResolvedValue({
                data: { id: PROPOSAL_ID, shop_id: SHOP_ID, status: 'pending' },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'change_proposal_items') {
        return {
          insert: jest.fn((rows: any[]) => {
            insertedItems.push(...rows);
            return Promise.resolve({ error: null });
          }),
        };
      }
      if (table === 'shop_agent_configs') {
        return {
          update: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              select: jest.fn().mockReturnValue({
                maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  };
  return { mock, insertedItems };
}

describe('Change Proposals for Tours (entity_type = "tour")', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('stages a valid entity_type="tour" add proposal item', async () => {
    const { mock, insertedItems } = createStagingMockSupabase();
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);

    const result = await ChangeProposalService.createProposalFromItems({
      shopId: SHOP_ID,
      sourceUrl: 'https://chiangmaibikes.com/tours',
      items: [
        {
          entityType: 'tour',
          action: 'add',
          proposedData: {
            name: 'Golden Triangle 4-Day Tour',
            status: 'active',
            duration_days: 4,
            duration_nights: 3,
            booking_mode: 'request_form',
            source_url: 'https://chiangmaibikes.com/tours/golden-triangle',
            prices: [
              {
                label: 'Rider with CB500X',
                amount: 1200,
                currency: 'USD',
                basis: 'rental_included',
                unit: 'per_person',
                is_from: false,
              },
            ],
          },
        },
      ],
    });

    expect(result.proposal.id).toBe(PROPOSAL_ID);
    expect(insertedItems).toHaveLength(1);
    expect(insertedItems[0].entity_type).toBe('tour');
    expect(insertedItems[0].action).toBe('add');
    expect(insertedItems[0].proposed_data.name).toBe('Golden Triangle 4-Day Tour');
  });

  it('rejects missing duration on active, non-ISO currency, duplicate shop tour name, and outbound without URL', async () => {
    const { mock } = createStagingMockSupabase([
      {
        id: TOUR_ID,
        shop_id: SHOP_ID,
        slug: 'chiang-mai-bikes-existing-loop',
        name: 'Existing Loop',
        status: 'active',
        duration_days: 3,
        duration_hours: null,
        booking_mode: 'request_form',
        booking_url: null,
      },
    ]);
    (getSupabaseAdmin as jest.Mock).mockReturnValue(mock);

    // 1. Missing duration on active
    await expect(
      ChangeProposalService.createProposalFromItems({
        shopId: SHOP_ID,
        sourceUrl: 'https://chiangmaibikes.com/tours',
        items: [
          {
            entityType: 'tour',
            action: 'add',
            proposedData: { name: 'No Duration', status: 'active' },
          },
        ],
      })
    ).rejects.toThrow(ProposalItemValidationError);

    // 2. Non-ISO currency
    await expect(
      ChangeProposalService.createProposalFromItems({
        shopId: SHOP_ID,
        sourceUrl: 'https://chiangmaibikes.com/tours',
        items: [
          {
            entityType: 'tour',
            action: 'add',
            proposedData: {
              name: 'Bad Currency',
              status: 'draft',
              prices: [
                {
                  label: 'Base',
                  amount: 100,
                  currency: '€',
                  basis: 'rental_included',
                  unit: 'per_person',
                },
              ],
            },
          },
        ],
      })
    ).rejects.toThrow(ProposalItemValidationError);

    // 3. Duplicate normalized shop tour name
    await expect(
      ChangeProposalService.createProposalFromItems({
        shopId: SHOP_ID,
        sourceUrl: 'https://chiangmaibikes.com/tours',
        items: [
          {
            entityType: 'tour',
            action: 'add',
            proposedData: {
              name: '  existing   loop ',
              status: 'active',
              duration_days: 3,
            },
          },
        ],
      })
    ).rejects.toThrow(ProposalItemValidationError);

    // 4. Outbound booking mode without valid URL
    await expect(
      ChangeProposalService.createProposalFromItems({
        shopId: SHOP_ID,
        sourceUrl: 'https://chiangmaibikes.com/tours',
        items: [
          {
            entityType: 'tour',
            action: 'add',
            proposedData: {
              name: 'Outbound Tour',
              status: 'draft',
              booking_mode: 'outbound_link',
            },
          },
        ],
      })
    ).rejects.toThrow(ProposalItemValidationError);
  });

  it('applies tour add, update, and soft-delist (status="unavailable", preserving tour_leads) and revalidates caches', async () => {
    const rpcCalls: Array<{ fn: string; args: any }> = [];
    const tourUpdates: Array<{ payload: any; id: string }> = [];
    const deletedTours: string[] = [];

    const mockItems = [
      {
        id: ITEM_ADD_ID,
        proposal_id: PROPOSAL_ID,
        entity_type: 'tour',
        action: 'add',
        entity_id: null,
        status: 'pending',
        proposed_data: {
          name: 'New Pai Ride',
          status: 'active',
          duration_days: 2,
          booking_mode: 'request_form',
          prices: [
            {
              label: 'Rider',
              amount: 390,
              currency: 'USD',
              basis: 'rental_included',
              unit: 'per_person',
              is_from: false,
            },
          ],
        },
        original_data: null,
      },
      {
        id: ITEM_UPD_ID,
        proposal_id: PROPOSAL_ID,
        entity_type: 'tour',
        action: 'update',
        entity_id: TOUR_ID,
        status: 'pending',
        proposed_data: {
          summary: 'Updated scenic itinerary',
          prices: [
            {
              label: 'Updated Rider',
              amount: 1550,
              currency: 'USD',
              basis: 'rental_included',
              unit: 'per_person',
              is_from: true,
            },
          ],
        },
        original_data: null,
      },
      {
        id: ITEM_DEL_ID,
        proposal_id: PROPOSAL_ID,
        entity_type: 'tour',
        action: 'delist',
        entity_id: '22222222-2222-4222-8222-222222222299',
        status: 'pending',
        proposed_data: {},
        original_data: null,
      },
    ];

    const mockSupabase = {
      rpc: jest.fn((fn: string, args: any) => {
        rpcCalls.push({ fn, args });
        return Promise.resolve({
          data: { id: args.p_tour.id || 'new-tour-id' },
          error: null,
        });
      }),
      from: jest.fn((table: string) => {
        if (table === 'change_proposals') {
          const makeUpdateBuilder = () => {
            const res = Promise.resolve({ data: [{ id: PROPOSAL_ID, version: 2 }], error: null });
            const builder: any = {
              eq: jest.fn(() => builder),
              select: jest.fn(() => res),
              then: res.then.bind(res),
            };
            return builder;
          };
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                single: jest.fn().mockResolvedValue({
                  data: {
                    id: PROPOSAL_ID,
                    shop_id: SHOP_ID,
                    status: 'pending',
                    version: 1,
                    rental_shops: {
                      id: SHOP_ID,
                      provider_name: 'Chiang Mai Bikes',
                      slug: 'chiang-mai-bikes',
                      cities: {
                        name: 'Chiang Mai',
                        provinces: {
                          countries: { name: 'Thailand' },
                        },
                      },
                    },
                  },
                  error: null,
                }),
              }),
            }),
            update: jest.fn(() => makeUpdateBuilder()),
          };
        }

        if (table === 'change_proposal_items') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({
                data: mockItems,
                error: null,
              }),
            }),
            update: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({ error: null }),
              in: jest.fn().mockResolvedValue({ error: null }),
            }),
          };
        }

        if (table === 'reconciliation_reports') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
              }),
            }),
          };
        }

        if (table === 'rental_shops') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                maybeSingle: jest.fn().mockResolvedValue({
                  data: {
                    id: SHOP_ID,
                    slug: 'chiang-mai-bikes',
                    cities: {
                      name: 'Chiang Mai',
                      provinces: {
                        countries: { name: 'Thailand' },
                      },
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
            select: jest.fn((cols: string) => ({
              eq: jest.fn((col: string, val: string) => {
                if (col === 'id') {
                  return {
                    maybeSingle: jest.fn().mockResolvedValue({
                      data: {
                        id: val,
                        shop_id: SHOP_ID,
                        status: 'active',
                        duration_days: 5,
                        duration_hours: null,
                        booking_mode: 'request_form',
                        booking_url: null,
                      },
                      error: null,
                    }),
                  };
                }
                if (cols.includes('duration_days')) {
                  return Promise.resolve({
                    data: [
                      {
                        id: TOUR_ID,
                        shop_id: SHOP_ID,
                        name: 'Mae Hong Son Loop',
                        status: 'active',
                        duration_days: 5,
                        duration_hours: null,
                        booking_mode: 'request_form',
                        booking_url: null,
                      },
                    ],
                    error: null,
                  });
                }
                return Promise.resolve({ data: [], error: null });
              }),
            })),
            update: jest.fn((payload: any) => ({
              eq: jest.fn((_col: string, id: string) => {
                tourUpdates.push({ payload, id });
                return Promise.resolve({ error: null });
              }),
            })),
            delete: jest.fn(() => ({
              eq: jest.fn((_col: string, id: string) => {
                deletedTours.push(id);
                return Promise.resolve({ error: null });
              }),
            })),
          };
        }

        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
          insert: jest.fn().mockResolvedValue({ error: null }),
        };
      }),
    };

    (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

    const res = await ChangeProposalService.apply(
      PROPOSAL_ID,
      [ITEM_ADD_ID, ITEM_UPD_ID, ITEM_DEL_ID]
    );

    expect(res.appliedCount).toBe(3);
    expect(rpcCalls).toHaveLength(2);
    expect(rpcCalls[0].fn).toBe('save_tour_with_pricing');
    expect(rpcCalls[0].args.p_tour.name).toBe('New Pai Ride');
    expect(rpcCalls[1].fn).toBe('save_tour_with_pricing');
    expect(rpcCalls[1].args.p_tour.id).toBe(TOUR_ID);

    // Delist performs soft update to status='unavailable' rather than hard delete
    expect(tourUpdates).toContainEqual({
      payload: { status: 'unavailable' },
      id: '22222222-2222-4222-8222-222222222299',
    });
    expect(deletedTours).toHaveLength(0);

    expect(revalidateTourCaches).toHaveBeenCalledWith({
      shopId: SHOP_ID,
      shopUrl: '/shop/thailand/chiang-mai/chiang-mai-bikes',
    });
  });
});
