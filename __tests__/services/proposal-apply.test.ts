/**
 * @jest-environment node
 */

import {
  validateGeodataImmutability,
  GeodataImmutabilityError,
  ProposalItemValidationError,
  ProposalVersionConflictError,
  StaleCategoryStateError,
  ChangeProposalService,
} from '@/services/change-proposals';
import { getSupabaseAdmin } from '@/lib/supabase/admin';

jest.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: jest.fn(),
}));

jest.mock('@/services/task-scheduler', () => ({
  TaskSchedulerService: {
    recordCrawlSuccess: jest.fn().mockResolvedValue({}),
  },
}));

describe('Change Proposal Application & Geodata Protection', () => {
  describe('validateGeodataImmutability', () => {
    it('passes for allowed mutable shop fields', () => {
      expect(() => {
        validateGeodataImmutability({
          business_description: 'Updated shop bio',
          phone: '+66 81 234 5678',
          website: 'https://new-url.com',
        });
      }).not.toThrow();
    });

    it('throws GeodataImmutabilityError when attempting to alter place_id', () => {
      expect(() => {
        validateGeodataImmutability({
          place_id: 'ChIJnewplaceid12345',
        });
      }).toThrow(GeodataImmutabilityError);
    });

    it('throws GeodataImmutabilityError when attempting to alter address or coordinates', () => {
      expect(() => {
        validateGeodataImmutability({
          full_address: '123 New Beach Road',
        });
      }).toThrow(GeodataImmutabilityError);

      expect(() => {
        validateGeodataImmutability({
          latitude: 7.8932,
          longitude: 98.2983,
        });
      }).toThrow(GeodataImmutabilityError);

      expect(() => {
        validateGeodataImmutability({
          provider_name: 'Renamed Shop Provider',
        });
      }).toThrow(GeodataImmutabilityError);
    });
  });

  describe('ChangeProposalService.apply with unchanged items', () => {
    let mockSupabase: any;
    let fromCalls: Record<string, any>;

    beforeEach(() => {
      jest.clearAllMocks();
      fromCalls = {};
    });

    it.each(['failed', 'missing-item', 'mixed', 'lost-claim'])('blocks reviewed MCP apply on %s', async scenario => {
      const proposal = {
        id: 'p', version: 1, status: 'pending',
        application_status: scenario === 'failed' ? 'failed' : 'pending',
      };
      const item = { id: 'i', entity_type: 'rental_shop', action: 'update',
        proposed_data: { phone: '123' }, status: scenario === 'mixed' ? 'applied' : 'pending' };
      const claim = { eq: jest.fn().mockReturnThis(), select: jest.fn().mockResolvedValue({ data: [] }) };
      const update = jest.fn().mockReturnValue(claim);
      const from = jest.fn((table: string) => {
        if (table === 'change_proposals') return { update, select: () => ({ eq: () => ({ single: async () => ({ data: proposal }) }) }) };
        if (table === 'change_proposal_items') return { select: () => ({ eq: async () => ({ data: [item] }) }) };
        throw new Error('Unexpected access: ' + table);
      });
      (getSupabaseAdmin as jest.Mock).mockReturnValue({ from });
      await expect(ChangeProposalService.apply('p', scenario === 'missing-item' ? ['other'] : ['i'], {
        expectedVersion: 1, requirePendingApplication: true,
      })).rejects.toThrow(ProposalVersionConflictError);
      if (scenario === 'lost-claim') expect(claim.eq).toHaveBeenCalledWith('application_status', 'pending');
      else expect(update).not.toHaveBeenCalled();
    });

    it('ignores unchanged items from database mutations and preserves applied status', async () => {
      const proposalData = {
        id: 'prop-1',
        shop_id: 'shop-1',
        status: 'pending',
      };

      const itemsData = [
        {
          id: 'item-unchanged-1',
          proposal_id: 'prop-1',
          entity_type: 'motorcycle',
          action: 'unchanged',
          entity_id: 'bike-unchanged-uuid',
          brand_name: 'Honda',
          model_name: 'Click 125i',
          proposed_data: { year: 2023, rates: [{ minDays: 1, ratePerDay: 250 }] },
          status: 'applied',
        },
        {
          id: 'item-update-1',
          proposal_id: 'prop-1',
          entity_type: 'motorcycle',
          action: 'update',
          entity_id: 'bike-update-uuid',
          brand_name: 'Yamaha',
          model_name: 'NMAX 155',
          proposed_data: { year: 2024, rates: [{ minDays: 1, ratePerDay: 500 }] },
          status: 'pending',
        },
      ];

      const updateRentalMock = jest.fn().mockReturnValue({
        eq: jest.fn().mockResolvedValue({ error: null }),
      });
      const deleteRatesMock = jest.fn().mockReturnValue({
        eq: jest.fn().mockResolvedValue({ error: null }),
      });
      const insertRatesMock = jest.fn().mockResolvedValue({ error: null });
      const updateProposalItemsMock = jest.fn().mockReturnValue({
        eq: jest.fn().mockResolvedValue({ error: null }),
        in: jest.fn().mockResolvedValue({ error: null }),
      });
      const updateProposalsMock = jest.fn().mockReturnValue({
        eq: jest.fn().mockResolvedValue({ error: null }),
      });

      mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: proposalData, error: null }),
                }),
              }),
              update: updateProposalsMock,
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: itemsData, error: null }),
              }),
              update: updateProposalItemsMock,
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              update: updateRentalMock,
            };
          }
          if (table === 'rental_rate_tiers') {
            return {
              delete: deleteRatesMock,
              insert: insertRatesMock,
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      // Approve both update and unchanged item IDs
      const result = await ChangeProposalService.apply('prop-1', ['item-update-1', 'item-unchanged-1']);

      expect(result.success).toBe(true);
      expect(result.appliedCount).toBe(1); // Only the update item triggers a mutation

      // Verify motorcycle_rentals update was called ONLY for bike-update-uuid, NEVER for unchanged bike
      expect(updateRentalMock).toHaveBeenCalledTimes(1);
      expect(updateRentalMock().eq).toHaveBeenCalledWith('id', 'bike-update-uuid');

      // Verify proposal was marked as 'applied' (full approval of mutable items)
      expect(updateProposalsMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'applied' })
      );
    });

    it('does not reject unchanged items when only some mutable items are rejected', async () => {
      const proposalData = {
        id: 'prop-2',
        shop_id: 'shop-1',
        status: 'pending',
      };

      const itemsData = [
        {
          id: 'item-unchanged-1',
          proposal_id: 'prop-2',
          entity_type: 'motorcycle',
          action: 'unchanged',
          entity_id: 'bike-unchanged-uuid',
          brand_name: 'Honda',
          model_name: 'Click 125i',
          proposed_data: { year: 2023 },
          status: 'applied',
        },
        {
          id: 'item-add-1',
          proposal_id: 'prop-2',
          entity_type: 'motorcycle',
          action: 'add',
          entity_id: null,
          brand_name: 'Honda',
          model_name: 'Forza 350',
          proposed_data: { year: 2024 },
          status: 'pending',
        },
      ];

      const rejectedInMock = jest.fn().mockResolvedValue({ error: null });
      const updateProposalItemsMock = jest.fn().mockReturnValue({
        eq: jest.fn().mockResolvedValue({ error: null }),
        in: rejectedInMock,
      });
      const updateProposalsMock = jest.fn().mockReturnValue({
        eq: jest.fn().mockResolvedValue({ error: null }),
      });

      mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: proposalData, error: null }),
                }),
              }),
              update: updateProposalsMock,
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: itemsData, error: null }),
              }),
              update: updateProposalItemsMock,
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      // Caller rejects all mutable items by passing empty approvedItemIds
      const result = await ChangeProposalService.apply('prop-2', []);

      expect(result.success).toBe(true);
      expect(result.appliedCount).toBe(0);

      // Rejection should only apply to item-add-1, NOT item-unchanged-1
      expect(updateProposalItemsMock).toHaveBeenCalledWith({ status: 'rejected' });
      expect(rejectedInMock).toHaveBeenCalledWith('id', ['item-add-1']);

      // Proposal status should resolve to 'rejected' when zero mutable items are approved
      expect(updateProposalsMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'rejected' })
      );
    });

    it('sets proposal status to partially_applied when some but not all mutable items are approved', async () => {
      const proposalData = {
        id: 'prop-3',
        shop_id: 'shop-1',
        status: 'pending',
      };

      const itemsData = [
        {
          id: 'item-unchanged-1',
          proposal_id: 'prop-3',
          entity_type: 'motorcycle',
          action: 'unchanged',
          entity_id: 'bike-unchanged-uuid',
          brand_name: 'Honda',
          model_name: 'Click 125i',
          proposed_data: { year: 2023 },
          status: 'applied',
        },
        {
          id: 'item-update-1',
          proposal_id: 'prop-3',
          entity_type: 'motorcycle',
          action: 'update',
          entity_id: 'bike-update-uuid',
          brand_name: 'Honda',
          model_name: 'Click 125i',
          proposed_data: { year: 2024 },
          status: 'pending',
        },
        {
          id: 'item-delist-1',
          proposal_id: 'prop-3',
          entity_type: 'motorcycle',
          action: 'delist',
          entity_id: 'bike-delist-uuid',
          brand_name: 'Yamaha',
          model_name: 'NMAX 155',
          proposed_data: { availability_status: 'unavailable' },
          status: 'pending',
        },
      ];

      const updateRentalMock = jest.fn().mockReturnValue({
        eq: jest.fn().mockResolvedValue({ error: null }),
      });
      const updateProposalItemsMock = jest.fn().mockReturnValue({
        eq: jest.fn().mockResolvedValue({ error: null }),
        in: jest.fn().mockResolvedValue({ error: null }),
      });
      const updateProposalsMock = jest.fn().mockReturnValue({
        eq: jest.fn().mockResolvedValue({ error: null }),
      });

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: proposalData, error: null }),
                }),
              }),
              update: updateProposalsMock,
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: itemsData, error: null }),
              }),
              update: updateProposalItemsMock,
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              update: updateRentalMock,
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      // Caller approves 1 of 2 mutable items
      const result = await ChangeProposalService.apply('prop-3', ['item-update-1']);

      expect(result.success).toBe(true);
      expect(result.appliedCount).toBe(1);
      expect(updateProposalsMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'partially_applied' })
      );
    });
  });

  describe('ChangeProposalService.createProposalFromItems with explicit agent items', () => {
    it('stages unchanged items with status: "applied" and mutable items with status: "pending"', async () => {
      let stagedProposal: any = null;
      let stagedItems: any[] = [];

      const insertProposalMock = jest.fn((payload) => {
        stagedProposal = payload;
        return {
          select: jest.fn().mockReturnValue({
            single: jest.fn().mockResolvedValue({
              data: { id: 'prop-staged-1', ...payload },
              error: null,
            }),
          }),
        };
      });

      const insertItemsMock = jest.fn((items) => {
        stagedItems = items;
        return Promise.resolve({ error: null });
      });

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              insert: insertProposalMock,
            };
          }
          if (table === 'change_proposal_items') {
            return {
              insert: insertItemsMock,
            };
          }
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const result = await ChangeProposalService.createProposalFromItems({
        shopId: 'shop-uuid-1',
        sourceUrl: 'https://example.com/rates',
        items: [
          {
            entityType: 'motorcycle',
            action: 'unchanged',
            entityId: 'bike-existing-1',
            brandName: 'Honda',
            modelName: 'Click 125i',
            originalData: { year: 2023, rates: [{ min_days: 1, max_days: 6, rate_per_day: 250 }] },
            proposedData: { year: 2023, rates: [{ minDays: 1, maxDays: 6, ratePerDay: 250 }] },
          },
          {
            entityType: 'motorcycle',
            action: 'add',
            brandName: 'Honda',
            modelName: 'Forza 350',
            proposedData: {
              categoryId: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737',
              year: 2024,
              rates: [{ minDays: 1, maxDays: 6, ratePerDay: 700 }],
            },
          },
        ],
      });

      expect(result.proposal).toBeDefined();
      expect(result.summaryCounts).toEqual({
        add: 1,
        update: 0,
        delist: 0,
        unchanged: 1,
      });

      expect(stagedProposal.summary_counts).toEqual({
        add: 1,
        update: 0,
        delist: 0,
        unchanged: 1,
      });

      expect(stagedItems).toHaveLength(2);
      const unchangedItem = stagedItems.find((i) => i.action === 'unchanged');
      const addedItem = stagedItems.find((i) => i.action === 'add');

      expect(unchangedItem).toBeDefined();
      expect(unchangedItem.status).toBe('applied');
      expect(unchangedItem.entity_id).toBe('bike-existing-1');
      expect(unchangedItem.model_name).toBe('Click 125i');

      expect(addedItem).toBeDefined();
      expect(addedItem.status).toBe('pending');
      expect(addedItem.model_name).toBe('Forza 350');
    });

    it('stages proposal with status: "applied" when all submitted items are unchanged', async () => {
      let stagedProposal: any = null;

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              insert: jest.fn((payload) => {
                stagedProposal = payload;
                return {
                  select: jest.fn().mockReturnValue({
                    single: jest.fn().mockResolvedValue({
                      data: { id: 'prop-unchanged-all', ...payload },
                      error: null,
                    }),
                  }),
                };
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              insert: jest.fn().mockResolvedValue({ error: null }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const result = await ChangeProposalService.createProposalFromItems({
        shopId: 'shop-uuid-1',
        sourceUrl: 'https://example.com/rates',
        items: [
          {
            entityType: 'motorcycle',
            action: 'unchanged',
            entityId: 'bike-existing-1',
            brandName: 'Honda',
            modelName: 'Click 125i',
            proposedData: { year: 2023, rates: [{ minDays: 1, maxDays: 6, ratePerDay: 250 }] },
          },
        ],
      });

      expect(result.proposal.status).toBe('applied');
      expect(stagedProposal.status).toBe('applied');
    });

    it('throws ProposalItemValidationError when an update/delist/unchanged item is missing entityId', async () => {
      await expect(
        ChangeProposalService.createProposalFromItems({
          shopId: 'shop-uuid-1',
          sourceUrl: 'https://example.com/rates',
          items: [
            {
              entityType: 'motorcycle',
              action: 'update',
              brandName: 'Yamaha',
              modelName: 'PG-1',
              proposedData: { year: 2025 },
            },
          ],
        })
      ).rejects.toThrow(/entityId/i);
    });
  });

  describe('ChangeProposalService.getProposalById with unchanged items', () => {
    it('retrieves proposal with full fleet items including unchanged inventory', async () => {
      const proposalData = {
        id: 'prop-retrieval-1',
        shop_id: 'shop-retrieval-1',
        status: 'pending',
        summary_counts: { add: 0, update: 0, delist: 0, unchanged: 2 },
        rental_shops: {
          id: 'shop-retrieval-1',
          provider_name: 'Phuket Bike Rentals',
          slug: 'phuket-bike-rentals',
        },
      };

      const itemsData = [
        {
          id: 'item-1',
          proposal_id: 'prop-retrieval-1',
          entity_type: 'motorcycle',
          action: 'unchanged',
          brand_name: 'Honda',
          model_name: 'Click 125i',
          original_data: {
            year: 2023,
            engine_capacity_cc: 125,
            rates: [{ min_days: 1, max_days: 6, rate_per_day: 250 }],
            availability_status: 'available',
          },
          proposed_data: {
            brand: 'Honda',
            modelName: 'Click 125i',
            year: 2023,
            rates: [{ minDays: 1, maxDays: 6, ratePerDay: 250 }],
            availability_status: 'available',
          },
          diff_summary: null,
          status: 'applied',
        },
        {
          id: 'item-2',
          proposal_id: 'prop-retrieval-1',
          entity_type: 'motorcycle',
          action: 'unchanged',
          brand_name: 'Yamaha',
          model_name: 'NMAX 155',
          original_data: {
            year: 2024,
            engine_capacity_cc: 155,
            rates: [{ min_days: 1, max_days: 6, rate_per_day: 450 }],
            availability_status: 'available',
          },
          proposed_data: {
            brand: 'Yamaha',
            modelName: 'NMAX 155',
            year: 2024,
            rates: [{ minDays: 1, maxDays: 6, ratePerDay: 450 }],
            availability_status: 'available',
          },
          diff_summary: null,
          status: 'applied',
        },
      ];

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: proposalData, error: null }),
                }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  order: jest.fn().mockResolvedValue({ data: itemsData, error: null }),
                }),
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const result = await ChangeProposalService.getProposalById('prop-retrieval-1');

      expect(result.proposal).toEqual({
        ...proposalData,
        shop_url: '/shop/phuket-bike-rentals',
      });
      expect(result.items).toHaveLength(2);
      expect(result.items[0].action).toBe('unchanged');
      expect((result.items[0].original_data as any).availability_status).toBe('available');
      expect((result.items[0].proposed_data as any).availability_status).toBe('available');
      expect(result.items[1].action).toBe('unchanged');
    });

    it('correctly applies proposed add and update items containing dailyRate, engineCapacity, and modelYear aliases', async () => {
      const proposalData = {
        id: 'prop-alias-1',
        shop_id: 'shop-alias-1',
        status: 'pending',
      };

      const itemsData = [
        {
          id: 'item-alias-add-1',
          proposal_id: 'prop-alias-1',
          entity_type: 'motorcycle',
          action: 'add',
          entity_id: null,
          brand_name: 'Honda',
          model_name: 'ADV 160',
          original_data: null,
          proposed_data: {
            brand: 'Honda',
            modelName: 'ADV 160',
            categoryId: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737',
            engineCapacity: 157,
            modelYear: 2024,
            rates: [
              {
                minDays: 1,
                dailyRate: 600,
                currency: 'THB',
              },
            ],
          },
          status: 'pending',
        },
      ];

      const insertedMotorcycles: any[] = [];
      const insertedRateTiers: any[] = [];

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: proposalData, error: null }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: itemsData, error: null }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
                in: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'brands') {
            return {
              select: jest.fn().mockReturnValue({
                ilike: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'brand-honda' }, error: null }),
                }),
              }),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              insert: jest.fn((payload) => {
                insertedMotorcycles.push(payload);
                return {
                  select: jest.fn().mockReturnValue({
                    single: jest.fn().mockResolvedValue({ data: { id: 'bike-new-uuid' }, error: null }),
                  }),
                };
              }),
            };
          }
          if (table === 'rental_rate_tiers') {
            return {
              insert: jest.fn((tiers) => {
                insertedRateTiers.push(...tiers);
                return Promise.resolve({ error: null });
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const result = await ChangeProposalService.apply('prop-alias-1', ['item-alias-add-1']);

      expect(result.success).toBe(true);
      expect(result.appliedCount).toBe(1);

      // Verify motorcycle insertion mapped aliases
      expect(insertedMotorcycles).toHaveLength(1);
      expect(insertedMotorcycles[0]).toEqual(
        expect.objectContaining({
          shop_id: 'shop-alias-1',
          brand_id: 'brand-honda',
          model: 'ADV 160',
          year: 2024,
          engine_capacity_cc: 157,
          rental_rate_per_day: 600,
          rental_rate_currency: 'THB',
        })
      );

      // Verify rate tier insertion mapped dailyRate to rate_per_day
      expect(insertedRateTiers).toHaveLength(1);
      expect(insertedRateTiers[0]).toEqual({
        motorcycle_id: 'bike-new-uuid',
        min_days: 1,
        max_days: null,
        rate_per_day: 600,
        currency: 'THB',
      });
    });

    it('correctly applies approved shop updates with inclusions and conditions diffs', async () => {
      const proposalData = {
        id: 'prop-shop-1',
        shop_id: 'shop-uuid-1',
        status: 'pending',
      };

      const shopItem = {
        id: 'item-shop-update-1',
        proposal_id: 'prop-shop-1',
        entity_type: 'rental_shop',
        action: 'update',
        entity_id: 'shop-uuid-1',
        brand_name: 'Shop Profile',
        model_name: 'General Information & Policies',
        proposed_data: {
          phone: '+66 81 999 9999',
          website: 'https://bkkbike.com',
          business_description: 'Updated bio',
        },
        diff_summary: {
          phone: { old: '+66 81 000 0000', new: '+66 81 999 9999' },
          inclusions: {
            added: ['Helmets provided', 'Basic insurance coverage'],
            removed: ['Old inclusion'],
          },
          conditions: {
            added: ['Valid driving license required'],
            removed: ['Old condition'],
          },
        },
        status: 'pending',
      };

      const insertedInclusions: any[] = [];
      const deletedInclusions: any[] = [];
      const insertedConditions: any[] = [];
      const deletedConditions: any[] = [];
      let updatedShop: any = null;

      const mockSupabase = {
        from: jest.fn().mockImplementation((table: string) => {
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: proposalData, error: null }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: [shopItem], error: null }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
                in: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'rental_shops') {
            return {
              update: jest.fn().mockImplementation((payload) => {
                updatedShop = payload;
                return {
                  eq: jest.fn().mockResolvedValue({ error: null }),
                };
              }),
            };
          }
          if (table === 'rental_shop_inclusions') {
            return {
              insert: jest.fn().mockImplementation((rows) => {
                insertedInclusions.push(...rows);
                return Promise.resolve({ error: null });
              }),
              delete: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  in: jest.fn().mockImplementation((_col, vals) => {
                    deletedInclusions.push(...vals);
                    return Promise.resolve({ error: null });
                  }),
                }),
              }),
            };
          }
          if (table === 'condition_types') {
            return {
              select: jest.fn().mockReturnValue({
                limit: jest.fn().mockResolvedValue({
                  data: [
                    { id: 'type-license-uuid', name: 'Driver License' },
                    { id: 'type-deposit-uuid', name: 'Security Deposit' },
                    { id: 'type-general-uuid', name: 'General Policy' },
                  ],
                  error: null,
                }),
              }),
            };
          }
          if (table === 'rental_shop_conditions') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: [], error: null }),
              }),
              insert: jest.fn().mockImplementation((rows) => {
                insertedConditions.push(...rows);
                return Promise.resolve({ error: null });
              }),
              delete: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  in: jest.fn().mockImplementation((_col, vals) => {
                    deletedConditions.push(...vals);
                    return Promise.resolve({ error: null });
                  }),
                }),
              }),
            };
          }
          return {
            select: jest.fn().mockReturnThis(),
            insert: jest.fn().mockResolvedValue({ error: null }),
            update: jest.fn().mockReturnThis(),
            delete: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
          };
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const result = await ChangeProposalService.apply('prop-shop-1', ['item-shop-update-1']);

      expect(result.success).toBe(true);
      expect(result.appliedCount).toBe(1);
      expect(updatedShop).toEqual({
        phone: '+66 81 999 9999',
        website: 'https://bkkbike.com',
        business_description: 'Updated bio',
      });

      expect(insertedInclusions).toHaveLength(2);
      expect(insertedInclusions[0]).toEqual({
        shop_id: 'shop-uuid-1',
        inclusion_text: 'Helmets provided',
      });
      expect(deletedInclusions).toContain('Old inclusion');

      expect(insertedConditions).toHaveLength(1);
      expect(insertedConditions[0]).toEqual({
        shop_id: 'shop-uuid-1',
        condition_type_id: 'type-license-uuid',
        condition_value: 'Valid driving license required',
      });
      expect(deletedConditions).toContain('Old condition');
    });

    it('applies structured shop condition entries ({ condition_type_id, name, notes }) instead of crashing on toLowerCase', async () => {
      const proposalData = {
        id: 'prop-shop-structured',
        shop_id: 'shop-uuid-1',
        status: 'pending',
      };

      const shopItem = {
        id: 'item-shop-structured-1',
        proposal_id: 'prop-shop-structured',
        entity_type: 'rental_shop',
        action: 'update',
        entity_id: 'shop-uuid-1',
        brand_name: 'Shop Profile',
        model_name: 'General Information & Policies',
        proposed_data: {
          conditions: [
            {
              name: 'Security Deposit Required',
              notes: 'true',
              condition_type_id: 'type-deposit-uuid',
            },
            {
              name: 'Damage Policy',
              notes: 'Renter pays for damage',
              condition_type_id: 'type-damage-uuid',
            },
            {
              name: 'Driver License',
              notes: 'Valid driving license required',
              condition_type_id: 'type-license-uuid',
            },
          ],
        },
        diff_summary: {
          'Security Deposit Required': { old: 'true', new: 'true' },
          'Damage Policy': { old: 'Customer pays', new: 'Renter pays for damage' },
        },
        original_data: { conditions: ['true', 'Customer pays'] },
        status: 'pending',
      };

      const insertedConditions: any[] = [];
      const deletedConditions: any[] = [];

      const mockSupabase = {
        from: jest.fn().mockImplementation((table: string) => {
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: proposalData, error: null }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: [shopItem], error: null }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'rental_shops') {
            return {
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'rental_shop_conditions') {
            return {
              insert: jest.fn().mockImplementation((rows) => {
                insertedConditions.push(...rows);
                return Promise.resolve({ error: null });
              }),
              delete: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  in: jest.fn().mockImplementation((_col, vals) => {
                    deletedConditions.push(...vals);
                    return Promise.resolve({ error: null });
                  }),
                }),
              }),
            };
          }
          return {
            select: jest.fn().mockReturnThis(),
            insert: jest.fn().mockResolvedValue({ error: null }),
            update: jest.fn().mockReturnThis(),
            delete: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
          };
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const result = await ChangeProposalService.apply('prop-shop-structured', [
        'item-shop-structured-1',
      ]);

      expect(result.success).toBe(true);
      expect(result.appliedCount).toBe(1);
      expect(deletedConditions).toEqual(['Customer pays']);
      expect(insertedConditions).toEqual(
        expect.arrayContaining([
          {
            shop_id: 'shop-uuid-1',
            condition_type_id: 'type-damage-uuid',
            condition_value: 'Renter pays for damage',
          },
          {
            shop_id: 'shop-uuid-1',
            condition_type_id: 'type-license-uuid',
            condition_value: 'Valid driving license required',
          },
        ])
      );
      expect(insertedConditions).toHaveLength(2);
    });

    it('assigns distinct condition_type_ids when multiple conditions are applied to prevent unique constraint collisions', async () => {
      const proposalData = {
        id: 'prop-shop-multi',
        shop_id: 'shop-uuid-1',
        status: 'pending',
      };

      const itemsData = [
        {
          id: 'item-shop-multi-1',
          proposal_id: 'prop-shop-multi',
          entity_type: 'rental_shop',
          action: 'update',
          entity_id: 'shop-uuid-1',
          brand_name: 'Shop Profile',
          model_name: 'Policies',
          proposed_data: {
            business_description: 'Shop with multiple conditions',
          },
          diff_summary: {
            conditions: {
              old: [],
              new: [
                'Valid motorcycle driving licence required',
                'International driving permit may be required',
                'Security deposit 3000 THB required',
              ],
              added: [
                'Valid motorcycle driving licence required',
                'International driving permit may be required',
                'Security deposit 3000 THB required',
              ],
              removed: [],
            },
          },
          status: 'pending',
        },
      ];

      const insertedConditions: any[] = [];
      const assignedIdsInDb = new Set<string>();

      const mockSupabase = {
        from: jest.fn().mockImplementation((table: string) => {
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: proposalData, error: null }),
                  maybeSingle: jest.fn().mockResolvedValue({ data: proposalData, error: null }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: itemsData, error: null }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'rental_shops') {
            return {
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'condition_types') {
            return {
              select: jest.fn().mockReturnValue({
                limit: jest.fn().mockResolvedValue({
                  data: [
                    { id: 'type-license-uuid', name: 'Driver License' },
                    { id: 'type-permit-uuid', name: 'Driving Permit' },
                    { id: 'type-deposit-uuid', name: 'Security Deposit' },
                    { id: 'type-general-uuid', name: 'General Policy' },
                  ],
                  error: null,
                }),
              }),
            };
          }
          if (table === 'rental_shop_conditions') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockImplementation((_col, _val) =>
                  Promise.resolve({
                    data: Array.from(assignedIdsInDb).map((id) => ({ condition_type_id: id })),
                    error: null,
                  })
                ),
              }),
              insert: jest.fn().mockImplementation((rows) => {
                for (const row of rows) {
                  if (assignedIdsInDb.has(row.condition_type_id)) {
                    throw new Error(`Unique constraint violation: duplicate (shop_id, condition_type_id)`);
                  }
                  assignedIdsInDb.add(row.condition_type_id);
                  insertedConditions.push(row);
                }
                return Promise.resolve({ error: null });
              }),
            };
          }
          return {
            select: jest.fn().mockReturnThis(),
            insert: jest.fn().mockResolvedValue({ error: null }),
            update: jest.fn().mockReturnThis(),
            delete: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
          };
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const result = await ChangeProposalService.apply('prop-shop-multi', ['item-shop-multi-1']);

      expect(result.success).toBe(true);
      expect(result.appliedCount).toBe(1);
      expect(insertedConditions).toHaveLength(3);

      // Verify that all 3 conditions have DISTINCT condition_type_ids
      const typeIds = insertedConditions.map((c) => c.condition_type_id);
      const uniqueTypeIds = new Set(typeIds);
      expect(uniqueTypeIds.size).toBe(3);
    });

    it('rolls back (deletes) the newly inserted parent change_proposals row when inserting change_proposal_items fails', async () => {
      const deletedProposalIds: string[] = [];

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              insert: jest.fn((payload) => ({
                select: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: { id: 'prop-orphan-candidate', ...payload },
                    error: null,
                  }),
                }),
              })),
              delete: jest.fn().mockReturnValue({
                eq: jest.fn((col: string, val: string) => {
                  if (col === 'id') {
                    deletedProposalIds.push(val);
                  }
                  return {
                    eq: jest.fn().mockReturnThis(),
                    neq: jest.fn().mockResolvedValue({ error: null }),
                    then: (resolve: any) => resolve({ error: null }),
                  };
                }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              insert: jest.fn().mockResolvedValue({
                error: { message: 'invalid input value for enum proposal_action: "unchanged"' },
              }),
            };
          }
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      await expect(
        ChangeProposalService.createProposalFromItems({
          shopId: '2b97f3dc-b0af-42b0-bb3a-68d286d94ef3',
          sourceUrl: 'https://wescooterrentalsiemreap.com/',
          agentRunId: 'hermes-we-scooter-20261014T180742Z-be3924d7',
          items: [
            {
              entityType: 'motorcycle',
              action: 'add',
              brandName: 'Honda',
              modelName: 'PCX',
              proposedData: {
                categoryId: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737',
                rates: [{ minDays: 1, ratePerDay: 15, currency: 'USD' }],
              },
            },
          ],
        })
      ).rejects.toThrow('Failed to stage change proposal items: invalid input value for enum proposal_action: "unchanged"');

      // Parent row must be rolled back so no orphaned 0-item proposal remains
      expect(deletedProposalIds).toContain('prop-orphan-candidate');
    });

    it('replaces existing pending Change Proposals for the same (shopId, agentRunId) when staging succeeds', async () => {
      const deleteFilters: Array<Record<string, any>> = [];

      const createDeleteChain = () => {
        const filters: Record<string, any> = {};
        const chain: any = {
          eq: jest.fn((col: string, val: any) => {
            filters[col] = val;
            return chain;
          }),
          neq: jest.fn((col: string, val: any) => {
            filters[`neq_${col}`] = val;
            return chain;
          }),
          then: (resolve: any) => {
            deleteFilters.push(filters);
            return resolve({ error: null });
          },
        };
        return chain;
      };

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              insert: jest.fn((payload) => ({
                select: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: { id: 'prop-new-11usd', ...payload },
                    error: null,
                  }),
                }),
              })),
              delete: jest.fn(() => createDeleteChain()),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              insert: jest.fn().mockResolvedValue({ error: null }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const result = await ChangeProposalService.createProposalFromItems({
        shopId: '2b97f3dc-b0af-42b0-bb3a-68d286d94ef3',
        sourceUrl: 'https://wescooterrentalsiemreap.com/',
        agentRunId: 'hermes-we-scooter-20261014T180742Z-be3924d7',
        items: [
          {
            entityType: 'motorcycle',
            action: 'update',
            entityId: 'bike-click-1',
            brandName: 'Honda',
            modelName: 'Click 125',
            proposedData: {
              engineCapacityCc: 125,
              rates: [{ minDays: 1, ratePerDay: 11, currency: 'USD' }],
            },
          },
        ],
      });

      expect(result.proposal.id).toBe('prop-new-11usd');
      expect(result.summaryCounts).toEqual({
        add: 0,
        update: 1,
        delist: 0,
        unchanged: 0,
      });

      // Verify any prior pending proposal with the same (shop_id, agent_run_id) was superseded/deleted
      expect(deleteFilters).toContainEqual({
        shop_id: '2b97f3dc-b0af-42b0-bb3a-68d286d94ef3',
        agent_run_id: 'hermes-we-scooter-20261014T180742Z-be3924d7',
        status: 'pending',
        neq_id: 'prop-new-11usd',
      });
    });

    it('persists camelCase businessDescription in proposed_data to rental_shops.business_description when applying a shop update', async () => {
      const proposalData = {
        id: 'prop-shop-camel',
        shop_id: 'shop-uuid-camel',
        status: 'pending',
      };

      const itemsData = [
        {
          id: 'item-shop-camel-1',
          proposal_id: 'prop-shop-camel',
          entity_type: 'rental_shop',
          action: 'update',
          entity_id: 'shop-uuid-camel',
          brand_name: 'Shop Profile',
          model_name: 'General Information',
          proposed_data: {
            businessDescription: 'Family-run scooter rental in Siem Reap.',
          },
          diff_summary: {
            business_description: {
              old: null,
              new: 'Family-run scooter rental in Siem Reap.',
            },
          },
          status: 'pending',
        },
      ];

      let updatedShopPayload: Record<string, any> | null = null;

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: proposalData, error: null }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: itemsData, error: null }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'rental_shops') {
            return {
              update: jest.fn((payload: Record<string, any>) => {
                updatedShopPayload = payload;
                return {
                  eq: jest.fn().mockResolvedValue({ error: null }),
                };
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const result = await ChangeProposalService.apply('prop-shop-camel', ['item-shop-camel-1']);

      expect(result.success).toBe(true);
      expect(result.appliedCount).toBe(1);
      expect(updatedShopPayload).toEqual({
        business_description: 'Family-run scooter rental in Siem Reap.',
      });
    });

    it('getProposals returns canonical GMR shopUrl constructed from shop slug, city, and country', async () => {
      const mockRows = [
        {
          id: 'prop-1',
          shop_id: 'shop-1',
          agent_run_id: 'run-1',
          source_url: 'https://wescooterrentalsiemreap.com/',
          status: 'pending',
          summary_counts: { add: 1, update: 0, delist: 0, unchanged: 7 },
          created_at: '2026-10-15T00:00:00Z',
          reviewed_at: null,
          rental_shops: {
            id: 'shop-1',
            provider_name: 'We Scooter Rental Siem Reap',
            slug: 'we-scooter-rental-siem-reap',
            cities: {
              name: 'Siem Reap',
              provinces: {
                countries: {
                  name: 'Cambodia',
                },
              },
            },
          },
        },
      ];

      const mockSupabase = {
        from: jest.fn(() => ({
          select: jest.fn().mockReturnValue({
            order: jest.fn().mockReturnValue({
              range: jest.fn().mockResolvedValue({
                data: mockRows,
                count: 1,
                error: null,
              }),
            }),
          }),
        })),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const res = await ChangeProposalService.getProposals({});
      expect(res.proposals[0].shopUrl).toBe('/shop/cambodia/siem-reap/we-scooter-rental-siem-reap');
    });

    it('getProposalById returns canonical GMR shop_url on the proposal record', async () => {
      const mockProposal = {
        id: 'prop-1',
        shop_id: 'shop-1',
        source_url: 'https://wescooterrentalsiemreap.com/',
        status: 'pending',
        created_at: '2026-10-15T00:00:00Z',
        rental_shops: {
          id: 'shop-1',
          provider_name: 'We Scooter Rental Siem Reap',
          slug: 'we-scooter-rental-siem-reap',
          cities: {
            name: 'Siem Reap',
            provinces: {
              countries: {
                name: 'Cambodia',
              },
            },
          },
        },
      };

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: mockProposal, error: null }),
                }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  order: jest.fn().mockResolvedValue({ data: [], error: null }),
                }),
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const res = await ChangeProposalService.getProposalById('prop-1');
      expect((res.proposal as any).shop_url).toBe('/shop/cambodia/siem-reap/we-scooter-rental-siem-reap');
    });

    it('rejects ChangeProposalService.apply when proposal status is already partially_applied', async () => {
      const mockSupabase = {
        from: jest.fn(() => ({
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              single: jest.fn().mockResolvedValue({
                data: { id: 'prop-partial', shop_id: 'shop-1', status: 'partially_applied' },
                error: null,
              }),
            }),
          }),
        })),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      await expect(ChangeProposalService.apply('prop-partial', [])).rejects.toThrow(
        "Cannot apply proposal with status 'partially_applied'"
      );
    });

    it('persists year and year_to on add and update in apply (#138)', async () => {
      const proposalData = {
        id: 'prop-year-range',
        shop_id: 'shop-1',
        status: 'pending',
      };

      const itemsData = [
        {
          id: 'item-add-range',
          proposal_id: 'prop-year-range',
          entity_type: 'motorcycle',
          action: 'add',
          entity_id: null,
          brand_name: 'Honda',
          model_name: 'Click 125',
          proposed_data: {
            brand: 'Honda',
            modelName: 'Click 125',
            categoryId: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737',
            year: 2015,
            year_to: 2020,
            engineCapacityCc: 125,
            rates: [{ minDays: 1, ratePerDay: 200, currency: 'THB' }],
          },
          status: 'pending',
        },
        {
          id: 'item-update-single-year',
          proposal_id: 'prop-year-range',
          entity_type: 'motorcycle',
          action: 'update',
          entity_id: 'bike-existing-range',
          brand_name: 'Honda',
          model_name: 'CB500X',
          proposed_data: {
            brand: 'Honda',
            modelName: 'CB500X',
            year: 2023,
            year_to: null,
            rates: [{ minDays: 1, ratePerDay: 800, currency: 'THB' }],
          },
          status: 'pending',
        },
      ];

      const insertedMotorcycles: any[] = [];
      const updatedMotorcycles: Array<{ id: string; payload: any }> = [];

      const mockApplySupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: proposalData, error: null }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: itemsData, error: null }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
                in: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'brands') {
            return {
              select: jest.fn().mockReturnValue({
                ilike: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'brand-honda' }, error: null }),
                }),
              }),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              insert: jest.fn((payload) => {
                insertedMotorcycles.push(payload);
                return {
                  select: jest.fn().mockReturnValue({
                    single: jest.fn().mockResolvedValue({ data: { id: 'bike-new-gen' }, error: null }),
                  }),
                };
              }),
              update: jest.fn((payload) => ({
                eq: jest.fn((_col: string, id: string) => {
                  updatedMotorcycles.push({ id, payload });
                  return Promise.resolve({ error: null });
                }),
              })),
            };
          }
          if (table === 'rental_rate_tiers') {
            return {
              delete: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
              insert: jest.fn().mockResolvedValue({ error: null }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockApplySupabase);

      const applyRes = await ChangeProposalService.apply('prop-year-range', [
        'item-add-range',
        'item-update-single-year',
      ]);

      expect(applyRes.success).toBe(true);
      expect(insertedMotorcycles).toHaveLength(1);
      expect(insertedMotorcycles[0]).toMatchObject({
        model: 'Click 125',
        year: 2015,
        year_to: 2020,
      });

      expect(updatedMotorcycles).toHaveLength(1);
      expect(updatedMotorcycles[0]).toEqual({
        id: 'bike-existing-range',
        payload: expect.objectContaining({
          year: 2023,
          year_to: null,
        }),
      });
    });
  });

  describe('Direct In-Place Updates on Approved Motorcycle Items', () => {
    it('updates brand_id, model, year, source_url, and rates directly from proposed_data even when diff_summary is omitted', async () => {
      const proposalData = {
        id: 'prop-qbix',
        shop_id: 'abc85b6d-9b86-40fa-98a5-f3bc91b9a48c',
        status: 'pending',
      };

      const itemsData = [
        {
          id: 'item-qbix-update',
          proposal_id: 'prop-qbix',
          entity_type: 'motorcycle',
          action: 'update',
          entity_id: '7d316bb8-4f40-459c-a7ad-bfc445d8c851',
          brand_name: 'Yamaha',
          model_name: 'QBIX 125',
          original_data: {
            brand: 'Honda',
            model: 'QBIX',
            year: 2022,
            source_url: 'https://siemreapscooterrental.com/index.php/bike-rental/honda-qbix-2022/',
            rates: [{ min_days: 1, max_days: null, rate_per_day: 17 }],
          },
          proposed_data: {
            brand: 'Yamaha',
            modelName: 'QBIX 125',
            year: 2022,
            sourceUrl: 'https://siemreapscooterrental.com/index.php/bike-rental/yamaha-qbix-2022/',
            rates: [{ minDays: 1, ratePerDay: 12, currency: 'USD' }],
          },
          diff_summary: null,
          status: 'pending',
        },
      ];

      let updatedRentalPayload: any = null;
      let updatedRentalId: string | null = null;

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: proposalData, error: null }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: itemsData, error: null }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
                in: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'brands') {
            return {
              select: jest.fn().mockReturnValue({
                ilike: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: { id: 'da4e4ea0-311e-4b3b-bbe4-a3692a74f5fd' },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: {
                      id: '7d316bb8-4f40-459c-a7ad-bfc445d8c851',
                      source_url:
                        'https://siemreapscooterrental.com/index.php/bike-rental/honda-qbix-2022/',
                      specifications_details: null,
                    },
                    error: null,
                  }),
                }),
              }),
              update: jest.fn((payload: any) => {
                updatedRentalPayload = payload;
                return {
                  eq: jest.fn((_col: string, val: string) => {
                    updatedRentalId = val;
                    return Promise.resolve({ error: null });
                  }),
                };
              }),
            };
          }
          if (table === 'rental_rate_tiers') {
            return {
              delete: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
              insert: jest.fn().mockResolvedValue({ error: null }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const res = await ChangeProposalService.apply('prop-qbix', ['item-qbix-update']);

      expect(res.success).toBe(true);
      expect(res.appliedCount).toBe(1);
      expect(updatedRentalId).toBe('7d316bb8-4f40-459c-a7ad-bfc445d8c851');
      expect(updatedRentalPayload).toMatchObject({
        brand_id: 'da4e4ea0-311e-4b3b-bbe4-a3692a74f5fd',
        model: 'QBIX 125',
        year: 2022,
        rental_rate_per_day: 12,
        rental_rate_currency: 'USD',
        source_url: 'https://siemreapscooterrental.com/index.php/bike-rental/yamaha-qbix-2022/',
        specifications_details: {
          source_url_aliases: [
            'https://siemreapscooterrental.com/index.php/bike-rental/honda-qbix-2022/',
          ],
        },
      });
    });

    it('rejects add items missing brandName/modelName, duplicate entityIds, and entityIds belonging to another shop', async () => {
      await expect(
        ChangeProposalService.createProposalFromItems({
          shopId: 'shop-1',
          sourceUrl: 'https://example.com',
          items: [
            {
              entityType: 'motorcycle',
              action: 'add',
              proposedData: { rates: [] },
            },
          ],
        })
      ).rejects.toThrow(/requires non-empty brandName and modelName/i);

      await expect(
        ChangeProposalService.createProposalFromItems({
          shopId: 'shop-1',
          sourceUrl: 'https://example.com',
          items: [
            {
              entityType: 'motorcycle',
              action: 'update',
              entityId: 'bike-1',
              proposedData: { year: 2024 },
            },
            {
              entityType: 'motorcycle',
              action: 'delist',
              entityId: 'bike-1',
            },
          ],
        })
      ).rejects.toThrow(/Duplicate entityId 'bike-1'/i);

      (getSupabaseAdmin as jest.Mock).mockReturnValue({
        from: jest.fn(() => ({
          select: jest.fn().mockReturnValue({
            in: jest.fn().mockResolvedValue({
              data: [{ id: 'bike-other-shop', shop_id: 'shop-other' }],
              error: null,
            }),
          }),
        })),
      });

      await expect(
        ChangeProposalService.createProposalFromItems({
          shopId: 'shop-1',
          sourceUrl: 'https://example.com',
          items: [
            {
              entityType: 'motorcycle',
              action: 'update',
              entityId: 'bike-other-shop',
              proposedData: { year: 2024 },
            },
          ],
        })
      ).rejects.toThrow(/does not belong to shop 'shop-1'/i);
    });

    it('applies rental_shop inclusions and conditions from proposed_data vs original_data when diff_summary is omitted', async () => {
      const insertedInclusions: any[] = [];
      const deletedInclusions: string[] = [];

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: { id: 'prop-shop-fallback', shop_id: 'shop-1', status: 'pending' },
                    error: null,
                  }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({
                  data: [
                    {
                      id: 'item-shop-fallback',
                      proposal_id: 'prop-shop-fallback',
                      entity_type: 'rental_shop',
                      action: 'update',
                      entity_id: 'shop-1',
                      brand_name: 'Shop Profile',
                      model_name: 'General Information & Policies',
                      original_data: {
                        inclusions: ['2 Helmets', 'Old Paper Map'],
                      },
                      proposed_data: {
                        inclusions: ['2 Helmets', 'Phone Holder'],
                      },
                      diff_summary: null,
                      status: 'pending',
                    },
                  ],
                  error: null,
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'rental_shop_inclusions') {
            return {
              insert: jest.fn((rows: any[]) => {
                insertedInclusions.push(...rows);
                return Promise.resolve({ error: null });
              }),
              delete: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  in: jest.fn((_col: string, vals: string[]) => {
                    deletedInclusions.push(...vals);
                    return Promise.resolve({ error: null });
                  }),
                }),
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const res = await ChangeProposalService.apply('prop-shop-fallback', ['item-shop-fallback']);
      expect(res.success).toBe(true);
      expect(insertedInclusions).toEqual([{ shop_id: 'shop-1', inclusion_text: 'Phone Holder' }]);
      expect(deletedInclusions).toEqual(['Old Paper Map']);
    });

    function createBatchApplyMockSupabase(
      proposalData: any,
      itemsData: any[],
      onBrandLookup?: (name: string) => void
    ) {
      const insertedMotorcycles: any[] = [];
      const updatedMotorcycles: any[] = [];
      const rejectedItemIds: string[] = [];
      let finalProposalUpdate: any = null;

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: proposalData, error: null }),
                }),
              }),
              update: jest.fn((payload: any) => {
                finalProposalUpdate = payload;
                return {
                  eq: jest.fn().mockResolvedValue({ error: null }),
                };
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: itemsData, error: null }),
              }),
              update: jest.fn((payload: any) => ({
                eq: jest.fn().mockResolvedValue({ error: null }),
                in: jest.fn((_col: string, ids: string[]) => {
                  if (payload.status === 'rejected') {
                    rejectedItemIds.push(...ids);
                  }
                  return Promise.resolve({ error: null });
                }),
              })),
            };
          }
          if (table === 'brands') {
            return {
              select: jest.fn().mockReturnValue({
                ilike: jest.fn((_col: string, name: string) => ({
                  maybeSingle: jest.fn().mockImplementation(async () => {
                    onBrandLookup?.(name);
                    return { data: { id: `brand-${name.toLowerCase()}` }, error: null };
                  }),
                })),
              }),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              insert: jest.fn((payload: any) => {
                insertedMotorcycles.push(payload);
                return {
                  select: jest.fn().mockReturnValue({
                    single: jest.fn().mockResolvedValue({ data: { id: 'bike-click-new' }, error: null }),
                  }),
                };
              }),
              update: jest.fn((payload: any) => ({
                eq: jest.fn((_col: string, id: string) => {
                  updatedMotorcycles.push({ id, payload });
                  return Promise.resolve({ error: null });
                }),
              })),
            };
          }
          if (table === 'rental_rate_tiers') {
            return {
              delete: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
              insert: jest.fn().mockResolvedValue({ error: null }),
            };
          }
          return {};
        }),
      };

      return {
        mockSupabase,
        insertedMotorcycles,
        updatedMotorcycles,
        rejectedItemIds,
        getFinalProposalUpdate: () => finalProposalUpdate,
      };
    }

    it('preserves already-applied and already-rejected items on partial retry without re-inserting duplicates or overwriting statuses (#153)', async () => {
      const proposalData = {
        id: 'prop-partial-retry',
        shop_id: 'shop-ekkamai',
        status: 'pending',
      };

      const itemsData = [
        {
          id: 'item-already-applied-add',
          proposal_id: 'prop-partial-retry',
          entity_type: 'motorcycle',
          action: 'add',
          entity_id: null,
          brand_name: 'Honda',
          model_name: 'Moove 110',
          proposed_data: {
            brand: 'Honda',
            modelName: 'Moove 110',
            year: 2023,
            rates: [{ minDays: 1, ratePerDay: 200, currency: 'THB' }],
          },
          status: 'applied',
        },
        {
          id: 'item-already-applied-update',
          proposal_id: 'prop-partial-retry',
          entity_type: 'motorcycle',
          action: 'update',
          entity_id: 'bike-existing-1',
          brand_name: 'Yamaha',
          model_name: 'Qbix 125',
          proposed_data: {
            brand: 'Yamaha',
            modelName: 'Qbix 125',
            year: 2022,
            rates: [{ minDays: 1, ratePerDay: 250, currency: 'THB' }],
          },
          status: 'applied',
        },
        {
          id: 'item-already-rejected-delist',
          proposal_id: 'prop-partial-retry',
          entity_type: 'motorcycle',
          action: 'delist',
          entity_id: 'bike-existing-rejected',
          brand_name: 'Honda',
          model_name: 'Scoopy 110',
          proposed_data: { availability_status: 'unavailable' },
          status: 'rejected',
        },
        {
          id: 'item-remaining-pending-add',
          proposal_id: 'prop-partial-retry',
          entity_type: 'motorcycle',
          action: 'add',
          entity_id: null,
          brand_name: 'Honda',
          model_name: 'Click 160',
          proposed_data: {
            brand: 'Honda',
            modelName: 'Click 160',
            categoryId: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737',
            year: 2024,
            rates: [{ minDays: 1, ratePerDay: 350, currency: 'THB' }],
          },
          status: 'pending',
        },
        {
          id: 'item-remaining-pending-reject',
          proposal_id: 'prop-partial-retry',
          entity_type: 'motorcycle',
          action: 'delist',
          entity_id: 'bike-existing-2',
          brand_name: 'Honda',
          model_name: 'Zoomer-X 110',
          proposed_data: { availability_status: 'unavailable' },
          status: 'pending',
        },
      ];

      const {
        mockSupabase,
        insertedMotorcycles,
        updatedMotorcycles,
        rejectedItemIds,
        getFinalProposalUpdate,
      } = createBatchApplyMockSupabase(proposalData, itemsData);

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const res = await ChangeProposalService.apply('prop-partial-retry', [
        'item-already-applied-add',
        'item-already-rejected-delist',
        'item-remaining-pending-add',
      ]);

      expect(res.success).toBe(true);
      expect(res.appliedCount).toBe(1);

      // Must ONLY insert the pending add item ("Click 160"), NEVER re-insert "Moove 110" or mutate already-rejected item
      expect(insertedMotorcycles).toHaveLength(1);
      expect(insertedMotorcycles[0].model).toBe('Click 160');
      expect(updatedMotorcycles).toHaveLength(0);

      // Must ONLY mark the unapproved PENDING item as rejected
      expect(rejectedItemIds).toEqual(['item-remaining-pending-reject']);
      expect(getFinalProposalUpdate().status).toBe('partially_applied');
    });

    it('marks proposal status as applied when all remaining pending items are approved after a partial timeout (#153)', async () => {
      const proposalData = {
        id: 'prop-finish-retry',
        shop_id: 'shop-ekkamai',
        status: 'pending',
      };

      const itemsData = [
        {
          id: 'item-applied-1',
          proposal_id: 'prop-finish-retry',
          entity_type: 'motorcycle',
          action: 'update',
          entity_id: 'bike-1',
          brand_name: 'Honda',
          model_name: 'Click 125',
          proposed_data: { year: 2023 },
          status: 'applied',
        },
        {
          id: 'item-pending-2',
          proposal_id: 'prop-finish-retry',
          entity_type: 'motorcycle',
          action: 'update',
          entity_id: 'bike-2',
          brand_name: 'Yamaha',
          model_name: 'Aerox 155',
          proposed_data: { year: 2024 },
          status: 'pending',
        },
      ];

      const { mockSupabase, rejectedItemIds, getFinalProposalUpdate } =
        createBatchApplyMockSupabase(proposalData, itemsData);

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      // UI only sends the remaining pending item ID ('item-pending-2')
      const res = await ChangeProposalService.apply('prop-finish-retry', ['item-pending-2']);

      expect(res.success).toBe(true);
      expect(res.appliedCount).toBe(1);
      expect(res.status).toBe('applied');
      expect(rejectedItemIds).toEqual([]);
      expect(getFinalProposalUpdate().status).toBe('applied');
    });

    it('deduplicates brand lookups across large batches of items sharing the same brand (#153)', async () => {
      const proposalData = {
        id: 'prop-50-items',
        shop_id: 'shop-large',
        status: 'pending',
      };

      const itemsData = Array.from({ length: 20 }, (_, i) => ({
        id: `item-batch-${i}`,
        proposal_id: 'prop-50-items',
        entity_type: 'motorcycle',
        action: 'update',
        entity_id: `bike-${i}`,
        brand_name: i % 2 === 0 ? 'Honda' : 'Yamaha',
        model_name: `Model ${i}`,
        proposed_data: {
          brand: i % 2 === 0 ? 'Honda' : 'Yamaha',
          modelName: `Model ${i}`,
          year: 2024,
          rates: [{ minDays: 1, ratePerDay: 300, currency: 'THB' }],
        },
        status: 'pending',
      }));

      let brandQueryCount = 0;
      const { mockSupabase } = createBatchApplyMockSupabase(proposalData, itemsData, () => {
        brandQueryCount++;
      });

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const res = await ChangeProposalService.apply(
        'prop-50-items',
        itemsData.map((i) => i.id)
      );

      expect(res.success).toBe(true);
      expect(res.appliedCount).toBe(20);
      // Should only query brands twice (once for Honda, once for Yamaha), not 20 times
      expect(brandQueryCount).toBe(2);
    });
  });

  describe('Motorcycle-Level Conditions in Change Proposals (#156)', () => {
    const SECURITY_DEPOSIT_ID = '9526b7ae-8c84-45a2-a8ac-c4ecbeea600b';
    const PASSPORT_CONDITION_ID = 'b79c1111-2222-4333-8444-555555555555';

    it('accepts valid proposedData.conditions and rejects invalid or duplicate condition_type_id in createProposalFromItems', async () => {
      const stagedItems: any[] = [];

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'condition_types') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [
                  { id: SECURITY_DEPOSIT_ID, name: 'Security Deposit' },
                  { id: PASSPORT_CONDITION_ID, name: 'Passport Required' },
                ],
                error: null,
              }),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              select: jest.fn().mockReturnValue({
                in: jest.fn().mockResolvedValue({
                  data: [{ id: 'bike-click-125', shop_id: 'shop-madbike' }],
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
                    data: { id: 'prop-cond-1', shop_id: 'shop-madbike', status: 'pending' },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              insert: jest.fn((rows: any[]) => {
                stagedItems.push(...rows);
                return Promise.resolve({ error: null });
              }),
            };
          }
          if (table === 'shop_agent_configs') {
            return {
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  select: jest.fn().mockReturnValue({
                    maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'cfg-1' }, error: null }),
                  }),
                }),
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      // 1. Rejects unknown condition_type_id
      await expect(
        ChangeProposalService.createProposalFromItems({
          shopId: 'shop-madbike',
          sourceUrl: 'https://madbikerentalbangkok.com/',
          items: [
            {
              entityType: 'motorcycle',
              action: 'update',
              entityId: 'bike-click-125',
              brandName: 'Honda',
              modelName: 'Click 125',
              proposedData: {
                conditions: [
                  { condition_type_id: 'non-existent-type-id', notes: 'THB 3,000' },
                ],
              },
            },
          ],
        })
      ).rejects.toThrow(/Invalid condition_type_id/i);

      // 2. Rejects duplicate condition_type_id on the same motorcycle
      await expect(
        ChangeProposalService.createProposalFromItems({
          shopId: 'shop-madbike',
          sourceUrl: 'https://madbikerentalbangkok.com/',
          items: [
            {
              entityType: 'motorcycle',
              action: 'update',
              entityId: 'bike-click-125',
              brandName: 'Honda',
              modelName: 'Click 125',
              proposedData: {
                conditions: [
                  { condition_type_id: SECURITY_DEPOSIT_ID, notes: 'THB 3,000' },
                  { condition_type_id: SECURITY_DEPOSIT_ID, notes: 'THB 5,000' },
                ],
              },
            },
          ],
        })
      ).rejects.toThrow(/Duplicate condition_type_id/i);

      // 3. Accepts valid conditions and enriches canonical name
      const res = await ChangeProposalService.createProposalFromItems({
        shopId: 'shop-madbike',
        sourceUrl: 'https://madbikerentalbangkok.com/',
        items: [
          {
            entityType: 'motorcycle',
            action: 'update',
            entityId: 'bike-click-125',
            brandName: 'Honda',
            modelName: 'Click 125',
            originalData: {
              conditions: [],
            },
            proposedData: {
              conditions: [
                { condition_type_id: SECURITY_DEPOSIT_ID, notes: 'THB 3,000' },
              ],
            },
          },
        ],
      });

      expect(res.proposal.id).toBe('prop-cond-1');
      expect(stagedItems).toHaveLength(1);
      expect(stagedItems[0].proposed_data.conditions).toEqual([
        {
          condition_type_id: SECURITY_DEPOSIT_ID,
          name: 'Security Deposit',
          notes: 'THB 3,000',
        },
      ]);
    });

    it('persists motorcycle_conditions on add and update, preserves omitted conditions, and clears on explicit empty array', async () => {
      const liveConditions = new Map<string, Array<{ motorcycle_id: string; condition_type_id: string; notes: string | null }>>([
        [
          'bike-preserve-omitted',
          [{ motorcycle_id: 'bike-preserve-omitted', condition_type_id: SECURITY_DEPOSIT_ID, notes: 'THB 4,000' }],
        ],
        [
          'bike-clear-empty',
          [{ motorcycle_id: 'bike-clear-empty', condition_type_id: SECURITY_DEPOSIT_ID, notes: 'THB 3,000' }],
        ],
        ['bike-update-deposit', []],
      ]);

      const proposalData = {
        id: 'prop-cond-apply',
        shop_id: 'shop-madbike',
        status: 'pending',
      };

      const itemsData = [
        {
          id: 'item-add-with-cond',
          proposal_id: 'prop-cond-apply',
          entity_type: 'motorcycle',
          action: 'add',
          entity_id: null,
          brand_name: 'Honda',
          model_name: 'Lead 125',
          proposed_data: {
            brand: 'Honda',
            modelName: 'Lead 125',
            categoryId: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737',
            year: 2024,
            rates: [{ minDays: 1, ratePerDay: 300, currency: 'THB' }],
            conditions: [{ condition_type_id: SECURITY_DEPOSIT_ID, notes: 'THB 3,000' }],
          },
          status: 'pending',
        },
        {
          id: 'item-update-deposit',
          proposal_id: 'prop-cond-apply',
          entity_type: 'motorcycle',
          action: 'update',
          entity_id: 'bike-update-deposit',
          brand_name: 'Honda',
          model_name: 'Click 125',
          original_data: {
            conditions: [],
          },
          proposed_data: {
            conditions: [{ condition_type_id: SECURITY_DEPOSIT_ID, notes: 'THB 3,000' }],
          },
          status: 'pending',
        },
        {
          id: 'item-preserve-omitted',
          proposal_id: 'prop-cond-apply',
          entity_type: 'motorcycle',
          action: 'update',
          entity_id: 'bike-preserve-omitted',
          brand_name: 'Yamaha',
          model_name: 'Fazzio 125',
          original_data: { year: 2023 },
          proposed_data: { year: 2024 },
          status: 'pending',
        },
        {
          id: 'item-clear-empty',
          proposal_id: 'prop-cond-apply',
          entity_type: 'motorcycle',
          action: 'update',
          entity_id: 'bike-clear-empty',
          brand_name: 'Honda',
          model_name: 'Wave 110',
          original_data: {
            conditions: [{ condition_type_id: SECURITY_DEPOSIT_ID, notes: 'THB 3,000' }],
          },
          proposed_data: {
            conditions: [],
          },
          status: 'pending',
        },
      ];

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: proposalData, error: null }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: itemsData, error: null }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
                in: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'condition_types') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: SECURITY_DEPOSIT_ID, name: 'Security Deposit' }],
                error: null,
              }),
            };
          }
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'brands') {
            return {
              select: jest.fn().mockReturnValue({
                ilike: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'brand-honda' }, error: null }),
                }),
              }),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              insert: jest.fn().mockReturnValue({
                select: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: { id: 'bike-new-lead' }, error: null }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'rental_rate_tiers') {
            return {
              delete: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
              insert: jest.fn().mockResolvedValue({ error: null }),
            };
          }
          if (table === 'motorcycle_conditions') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn((_col: string, bikeId: string) =>
                  Promise.resolve({
                    data: [...(liveConditions.get(bikeId) || [])],
                    error: null,
                  })
                ),
              }),
              delete: jest.fn().mockReturnValue({
                eq: jest.fn((_col: string, bikeId: string) => {
                  liveConditions.set(bikeId, []);
                  return Promise.resolve({ error: null });
                }),
              }),
              insert: jest.fn((rows: any[]) => {
                for (const row of rows) {
                  const list = liveConditions.get(row.motorcycle_id) || [];
                  list.push({
                    motorcycle_id: row.motorcycle_id,
                    condition_type_id: row.condition_type_id,
                    notes: row.notes ?? null,
                  });
                  liveConditions.set(row.motorcycle_id, list);
                }
                return Promise.resolve({ error: null });
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const res = await ChangeProposalService.apply(
        'prop-cond-apply',
        itemsData.map((i) => i.id)
      );

      expect(res.success).toBe(true);
      expect(res.appliedCount).toBe(4);

      // 1. Added bike received its Security Deposit condition
      expect(liveConditions.get('bike-new-lead')).toEqual([
        {
          motorcycle_id: 'bike-new-lead',
          condition_type_id: SECURITY_DEPOSIT_ID,
          notes: 'THB 3,000',
        },
      ]);

      // 2. Updated bike received its Security Deposit condition
      expect(liveConditions.get('bike-update-deposit')).toEqual([
        {
          motorcycle_id: 'bike-update-deposit',
          condition_type_id: SECURITY_DEPOSIT_ID,
          notes: 'THB 3,000',
        },
      ]);

      // 3. Omitted proposedData.conditions preserved existing THB 4,000 deposit
      expect(liveConditions.get('bike-preserve-omitted')).toEqual([
        {
          motorcycle_id: 'bike-preserve-omitted',
          condition_type_id: SECURITY_DEPOSIT_ID,
          notes: 'THB 4,000',
        },
      ]);

      // 4. Explicit empty array cleared existing conditions
      expect(liveConditions.get('bike-clear-empty')).toEqual([]);
    });

    it('detects stale before-states and makes condition replacement atomic so a failed insert never erases existing conditions', async () => {
      const liveConditions = new Map<string, Array<{ motorcycle_id: string; condition_type_id: string; notes: string | null }>>([
        [
          'bike-stale',
          [{ motorcycle_id: 'bike-stale', condition_type_id: SECURITY_DEPOSIT_ID, notes: 'THB 5,000' }],
        ],
        [
          'bike-atomic-fail',
          [{ motorcycle_id: 'bike-atomic-fail', condition_type_id: SECURITY_DEPOSIT_ID, notes: 'THB 2,000' }],
        ],
      ]);

      let failNextNewInsert = false;

      const createStatefulMock = (items: any[]) => ({
        from: jest.fn((table: string) => {
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: { id: 'prop-safe', shop_id: 'shop-madbike', status: 'pending' },
                    error: null,
                  }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: items, error: null }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
                in: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'condition_types') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: SECURITY_DEPOSIT_ID, name: 'Security Deposit' }],
                error: null,
              }),
            };
          }
          if (table === 'motorcycle_conditions') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn((_col: string, bikeId: string) =>
                  Promise.resolve({
                    data: [...(liveConditions.get(bikeId) || [])],
                    error: null,
                  })
                ),
              }),
              delete: jest.fn().mockReturnValue({
                eq: jest.fn((_col: string, bikeId: string) => {
                  liveConditions.set(bikeId, []);
                  return Promise.resolve({ error: null });
                }),
              }),
              insert: jest.fn((rows: any[]) => {
                if (failNextNewInsert) {
                  failNextNewInsert = false;
                  return Promise.resolve({
                    data: null,
                    error: { message: 'Simulated database write error during condition insert' },
                  });
                }
                for (const row of rows) {
                  const list = liveConditions.get(row.motorcycle_id) || [];
                  list.push({
                    motorcycle_id: row.motorcycle_id,
                    condition_type_id: row.condition_type_id,
                    notes: row.notes ?? null,
                  });
                  liveConditions.set(row.motorcycle_id, list);
                }
                return Promise.resolve({ error: null });
              }),
            };
          }
          return {};
        }),
      });

      // Case 1: Stale before-state (original_data claims conditions: [], but DB has THB 5,000)
      (getSupabaseAdmin as jest.Mock).mockReturnValue(
        createStatefulMock([
          {
            id: 'item-stale',
            proposal_id: 'prop-safe',
            entity_type: 'motorcycle',
            action: 'update',
            entity_id: 'bike-stale',
            brand_name: 'Honda',
            model_name: 'Click 125',
            original_data: {
              conditions: [],
            },
            proposed_data: {
              conditions: [{ condition_type_id: SECURITY_DEPOSIT_ID, notes: 'THB 3,000' }],
            },
            status: 'pending',
          },
        ])
      );

      await expect(
        ChangeProposalService.apply('prop-safe', ['item-stale'])
      ).rejects.toThrow(/Stale motorcycle conditions/i);

      // Existing THB 5,000 condition must remain untouched
      expect(liveConditions.get('bike-stale')).toEqual([
        {
          motorcycle_id: 'bike-stale',
          condition_type_id: SECURITY_DEPOSIT_ID,
          notes: 'THB 5,000',
        },
      ]);

      // Case 2: Failed insertion during condition replacement rolls back / preserves previous THB 2,000 condition
      failNextNewInsert = true;
      (getSupabaseAdmin as jest.Mock).mockReturnValue(
        createStatefulMock([
          {
            id: 'item-atomic',
            proposal_id: 'prop-safe',
            entity_type: 'motorcycle',
            action: 'update',
            entity_id: 'bike-atomic-fail',
            brand_name: 'Honda',
            model_name: 'Scoopy i',
            original_data: {
              conditions: [{ condition_type_id: SECURITY_DEPOSIT_ID, notes: 'THB 2,000' }],
            },
            proposed_data: {
              conditions: [{ condition_type_id: SECURITY_DEPOSIT_ID, notes: 'THB 3,000' }],
            },
            status: 'pending',
          },
        ])
      );

      await expect(
        ChangeProposalService.apply('prop-safe', ['item-atomic'])
      ).rejects.toThrow(/Simulated database write error/i);

      // Existing THB 2,000 condition must NOT be erased!
      expect(liveConditions.get('bike-atomic-fail')).toEqual([
        {
          motorcycle_id: 'bike-atomic-fail',
          condition_type_id: SECURITY_DEPOSIT_ID,
          notes: 'THB 2,000',
        },
      ]);

      // Case 3: Failed condition insertion during action === 'add' cleans up the newly created motorcycle_rentals row
      const deletedMotorcycleIds: string[] = [];
      (getSupabaseAdmin as jest.Mock).mockReturnValue({
        from: jest.fn((table: string) => {
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: { id: 'prop-add-fail', shop_id: 'shop-madbike', status: 'pending' },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({
                  data: [
                    {
                      id: 'item-add-fail',
                      proposal_id: 'prop-add-fail',
                      entity_type: 'motorcycle',
                      action: 'add',
                      entity_id: null,
                      brand_name: 'Honda',
                      model_name: 'Lead 125',
                      proposed_data: {
                        brand: 'Honda',
                        modelName: 'Lead 125',
                        categoryId: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737',
                        year: 2024,
                        rates: [{ minDays: 1, ratePerDay: 300, currency: 'THB' }],
                        conditions: [{ condition_type_id: SECURITY_DEPOSIT_ID, notes: 'THB 3,000' }],
                      },
                      status: 'pending',
                    },
                  ],
                  error: null,
                }),
              }),
            };
          }
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'condition_types') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: SECURITY_DEPOSIT_ID, name: 'Security Deposit' }],
                error: null,
              }),
            };
          }
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'brands') {
            return {
              select: jest.fn().mockReturnValue({
                ilike: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'brand-honda' }, error: null }),
                }),
              }),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              insert: jest.fn().mockReturnValue({
                select: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: { id: 'bike-orphan-add' }, error: null }),
                }),
              }),
              delete: jest.fn().mockReturnValue({
                eq: jest.fn((_col: string, id: string) => {
                  deletedMotorcycleIds.push(id);
                  return Promise.resolve({ error: null });
                }),
              }),
            };
          }
          if (table === 'rental_rate_tiers') {
            return {
              insert: jest.fn().mockResolvedValue({ error: null }),
            };
          }
          if (table === 'motorcycle_conditions') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: [], error: null }),
              }),
              delete: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
              insert: jest.fn().mockResolvedValue({
                data: null,
                error: { message: 'Condition insert failed on add' },
              }),
            };
          }
          return {};
        }),
      });

      await expect(
        ChangeProposalService.apply('prop-add-fail', ['item-add-fail'])
      ).rejects.toThrow(/Condition insert failed on add/i);

      expect(deletedMotorcycleIds).toEqual(['bike-orphan-add']);
    });

    it('applies the 7-bike MadBike Sathon deposit corrective batch while preserving all 19 rental-price rows', async () => {
      const madBikeFleet = [
        {
          id: '4f35ffbd-6a21-4090-a7d0-94bf6f95f97e',
          brand: 'Yamaha',
          model: 'Filano 110',
          deposit: 'THB 3,000',
          tiers: [
            { min_days: 1, max_days: 6, rate_per_day: 200, currency: 'THB' },
            { min_days: 7, max_days: 29, rate_per_day: 129, currency: 'THB' },
            { min_days: 30, max_days: null, rate_per_day: 83, currency: 'THB' },
          ],
        },
        {
          id: '04be528a-fa1b-4cf1-ba31-e7535ef94e6f',
          brand: 'Honda',
          model: 'Scoopy i',
          deposit: 'THB 3,000',
          tiers: [
            { min_days: 1, max_days: 6, rate_per_day: 200, currency: 'THB' },
            { min_days: 7, max_days: 29, rate_per_day: 143, currency: 'THB' },
            { min_days: 30, max_days: null, rate_per_day: 100, currency: 'THB' },
          ],
        },
        {
          id: 'f9734329-0b8d-494f-bfba-a3c74986d60e',
          brand: 'Honda',
          model: 'Click 125',
          deposit: 'THB 3,000',
          tiers: [
            { min_days: 1, max_days: 6, rate_per_day: 250, currency: 'THB' },
            { min_days: 7, max_days: 29, rate_per_day: 157, currency: 'THB' },
            { min_days: 30, max_days: null, rate_per_day: 110, currency: 'THB' },
          ],
        },
        {
          id: '37dc0cf0-8fa6-4c36-bd61-065845d2a7ad',
          brand: 'Yamaha',
          model: 'Grand Filano',
          deposit: 'THB 3,000',
          tiers: [
            { min_days: 1, max_days: 6, rate_per_day: 300, currency: 'THB' },
            { min_days: 7, max_days: 29, rate_per_day: 214, currency: 'THB' },
            { min_days: 30, max_days: null, rate_per_day: 150, currency: 'THB' },
          ],
        },
        {
          id: '92e8db1a-e526-4475-8ac5-a54015c0c988',
          brand: 'Yamaha',
          model: 'Aerox 155 ABS',
          deposit: 'THB 5,000',
          tiers: [
            { min_days: 1, max_days: 6, rate_per_day: 400, currency: 'THB' },
            { min_days: 7, max_days: 29, rate_per_day: 286, currency: 'THB' },
            { min_days: 30, max_days: null, rate_per_day: 167, currency: 'THB' },
          ],
        },
        {
          id: '041d2e84-bf4f-4483-b044-16998a3eb63c',
          brand: 'Yamaha',
          model: 'NMAX 155 ABS',
          deposit: 'THB 5,000',
          tiers: [
            { min_days: 1, max_days: 6, rate_per_day: 400, currency: 'THB' },
            { min_days: 7, max_days: 29, rate_per_day: 286, currency: 'THB' },
            { min_days: 30, max_days: null, rate_per_day: 167, currency: 'THB' },
          ],
        },
        {
          id: '33d9d4ab-00c5-42de-87bb-b310fc9b1d70',
          brand: 'Vespa',
          model: 'Vespa LX125',
          deposit: 'THB 10,000',
          tiers: [
            { min_days: 30, max_days: null, rate_per_day: 183, currency: 'THB' },
          ],
        },
      ];

      // Seed 19 live rental_rate_tiers rows across the 7 bikes
      const liveRateTiers = new Map<string, any[]>(
        madBikeFleet.map((b) => [
          b.id,
          b.tiers.map((t) => ({ motorcycle_id: b.id, ...t })),
        ])
      );
      const liveConditions = new Map<string, any[]>(madBikeFleet.map((b) => [b.id, []]));

      const itemsData = madBikeFleet.map((b, idx) => ({
        id: `item-madbike-${idx}`,
        proposal_id: 'prop-madbike-deposits',
        entity_type: 'motorcycle',
        action: 'update',
        entity_id: b.id,
        brand_name: b.brand,
        model_name: b.model,
        original_data: {
          brand: b.brand,
          model: b.model,
          conditions: [],
        },
        proposed_data: {
          brand: b.brand,
          model: b.model,
          conditions: [{ condition_type_id: SECURITY_DEPOSIT_ID, notes: b.deposit }],
        },
        diff_summary: null,
        status: 'pending',
      }));

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: {
                      id: 'prop-madbike-deposits',
                      shop_id: '1a0e00c2-d41c-430f-b6ac-cf17c2879fee',
                      status: 'pending',
                    },
                    error: null,
                  }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: itemsData, error: null }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
                in: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'condition_types') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: SECURITY_DEPOSIT_ID, name: 'Security Deposit' }],
                error: null,
              }),
            };
          }
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'brands') {
            return {
              select: jest.fn().mockReturnValue({
                ilike: jest.fn((_col: string, name: string) => ({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: { id: `brand-${name.toLowerCase()}` },
                    error: null,
                  }),
                })),
              }),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'rental_rate_tiers') {
            return {
              delete: jest.fn().mockReturnValue({
                eq: jest.fn((_col: string, bikeId: string) => {
                  liveRateTiers.set(bikeId, []);
                  return Promise.resolve({ error: null });
                }),
              }),
              insert: jest.fn((rows: any[]) => {
                for (const r of rows) {
                  const list = liveRateTiers.get(r.motorcycle_id) || [];
                  list.push(r);
                  liveRateTiers.set(r.motorcycle_id, list);
                }
                return Promise.resolve({ error: null });
              }),
            };
          }
          if (table === 'motorcycle_conditions') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn((_col: string, bikeId: string) =>
                  Promise.resolve({
                    data: [...(liveConditions.get(bikeId) || [])],
                    error: null,
                  })
                ),
              }),
              delete: jest.fn().mockReturnValue({
                eq: jest.fn((_col: string, bikeId: string) => {
                  liveConditions.set(bikeId, []);
                  return Promise.resolve({ error: null });
                }),
              }),
              insert: jest.fn((rows: any[]) => {
                for (const r of rows) {
                  const list = liveConditions.get(r.motorcycle_id) || [];
                  list.push(r);
                  liveConditions.set(r.motorcycle_id, list);
                }
                return Promise.resolve({ error: null });
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const res = await ChangeProposalService.apply(
        'prop-madbike-deposits',
        itemsData.map((i) => i.id)
      );

      expect(res.success).toBe(true);
      expect(res.appliedCount).toBe(7);

      // Verify all 7 bikes have their exact Security Deposit in motorcycle_conditions
      for (const bike of madBikeFleet) {
        expect(liveConditions.get(bike.id)).toEqual([
          {
            motorcycle_id: bike.id,
            condition_type_id: SECURITY_DEPOSIT_ID,
            notes: bike.deposit,
          },
        ]);
      }

      // Verify all 19 rental-price rows across the 7 bikes are preserved
      const totalRateRows = Array.from(liveRateTiers.values()).reduce(
        (sum, tiers) => sum + tiers.length,
        0
      );
      expect(totalRateRows).toBe(19);
    });

    it('accepts valid condition_type_id outside the first 100 condition_types rows (508-row catalog) in both staging and approval, while rejecting nonexistent IDs and name-spoofing (#160)', async () => {
      // Build a 508-row catalog matching production where Security Deposit sits at index 431 (> 100)
      const catalog508 = Array.from({ length: 508 }, (_, idx) => {
        if (idx === 431) {
          return {
            id: SECURITY_DEPOSIT_ID,
            name: 'Security Deposit',
          };
        }
        return {
          id: `00000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`,
          name: `Condition Type #${idx + 1}`,
        };
      });

      const stagedItems: any[] = [];
      const inCalls: string[][] = [];
      const liveConditions = new Map<string, any[]>([['bike-fatboys-1', []]]);

      const createCatalogQueryMock = (includeIn = true) => ({
        select: jest.fn(() => {
          const builder: any = {
            limit: jest.fn((n: number) =>
              Promise.resolve({
                data: catalog508.slice(0, n),
                error: null,
              })
            ),
            range: jest.fn((from: number, to: number) =>
              Promise.resolve({
                data: catalog508.slice(from, to + 1),
                error: null,
              })
            ),
          };
          if (includeIn) {
            builder.in = jest.fn((_col: string, ids: string[]) => {
              inCalls.push(ids);
              const idSet = new Set(ids);
              return Promise.resolve({
                data: catalog508.filter((row) => idSet.has(row.id)),
                error: null,
              });
            });
          }
          return builder;
        }),
      });

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'condition_types') {
            return createCatalogQueryMock(true);
          }
          if (table === 'motorcycle_rentals') {
            return {
              select: jest.fn().mockReturnValue({
                in: jest.fn().mockResolvedValue({
                  data: [{ id: 'bike-fatboys-1', shop_id: 'shop-fatboys' }],
                  error: null,
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              insert: jest.fn().mockReturnValue({
                select: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: { id: 'prop-fatboys-160', shop_id: 'shop-fatboys', status: 'pending' },
                    error: null,
                  }),
                }),
              }),
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: { id: 'prop-fatboys-160', shop_id: 'shop-fatboys', status: 'pending' },
                    error: null,
                  }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              insert: jest.fn((rows: any[]) => {
                stagedItems.push(
                  ...rows.map((r, i) => ({
                    id: `staged-item-${i + 1}`,
                    ...r,
                  }))
                );
                return Promise.resolve({ error: null });
              }),
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockImplementation(() =>
                  Promise.resolve({ data: [...stagedItems], error: null })
                ),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
                in: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'motorcycle_conditions') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn((_col: string, bikeId: string) =>
                  Promise.resolve({
                    data: [...(liveConditions.get(bikeId) || [])],
                    error: null,
                  })
                ),
              }),
              delete: jest.fn().mockReturnValue({
                eq: jest.fn((_col: string, bikeId: string) => {
                  liveConditions.set(bikeId, []);
                  return Promise.resolve({ error: null });
                }),
              }),
              insert: jest.fn((rows: any[]) => {
                for (const r of rows) {
                  const list = liveConditions.get(r.motorcycle_id) || [];
                  list.push({
                    motorcycle_id: r.motorcycle_id,
                    condition_type_id: r.condition_type_id,
                    notes: r.notes ?? null,
                  });
                  liveConditions.set(r.motorcycle_id, list);
                }
                return Promise.resolve({ error: null });
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      // 1. Valid ID at index 431 (> 100) is accepted in staging and preserved with canonical name + notes
      const stagedRes = await ChangeProposalService.createProposalFromItems({
        shopId: 'shop-fatboys',
        sourceUrl: 'https://fatboysmotorbikes.com/',
        items: [
          {
            entityType: 'motorcycle',
            action: 'update',
            entityId: 'bike-fatboys-1',
            brandName: 'Honda',
            modelName: 'Click 125i',
            originalData: {
              conditions: [],
            },
            proposedData: {
              conditions: [
                {
                  condition_type_id: SECURITY_DEPOSIT_ID,
                  name: 'Untrusted Client Label',
                  notes: 'THB 3,000 or Passport',
                },
              ],
            },
          },
        ],
      });

      expect(stagedRes.proposal.id).toBe('prop-fatboys-160');
      expect(inCalls.length).toBeGreaterThanOrEqual(1);
      expect(inCalls[0]).toEqual([SECURITY_DEPOSIT_ID]);
      expect(stagedItems).toHaveLength(1);
      expect(stagedItems[0].proposed_data.conditions).toEqual([
        {
          condition_type_id: SECURITY_DEPOSIT_ID,
          name: 'Security Deposit',
          notes: 'THB 3,000 or Passport',
        },
      ]);

      // 2. Nonexistent ID is rejected even when client provides a valid condition name
      await expect(
        ChangeProposalService.createProposalFromItems({
          shopId: 'shop-fatboys',
          sourceUrl: 'https://fatboysmotorbikes.com/',
          items: [
            {
              entityType: 'motorcycle',
              action: 'update',
              entityId: 'bike-fatboys-1',
              brandName: 'Honda',
              modelName: 'Click 125i',
              proposedData: {
                conditions: [
                  {
                    condition_type_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
                    name: 'Security Deposit',
                    notes: 'THB 3,000',
                  },
                ],
              },
            },
          ],
        })
      ).rejects.toThrow(/Invalid condition_type_id 'ffffffff-ffff-4fff-8fff-ffffffffffff'/i);

      // 3. Omitting condition_type_id and supplying only a client name is rejected in proposedData.conditions
      await expect(
        ChangeProposalService.createProposalFromItems({
          shopId: 'shop-fatboys',
          sourceUrl: 'https://fatboysmotorbikes.com/',
          items: [
            {
              entityType: 'motorcycle',
              action: 'update',
              entityId: 'bike-fatboys-1',
              brandName: 'Honda',
              modelName: 'Click 125i',
              proposedData: {
                conditions: [
                  {
                    name: 'Security Deposit',
                    notes: 'THB 3,000',
                  },
                ],
              },
            },
          ],
        })
      ).rejects.toThrow(/condition_type_id is required/i);

      // 4. Approval validation (ChangeProposalService.apply) uses the same complete lookup and persists the condition
      const applyRes = await ChangeProposalService.apply('prop-fatboys-160', ['staged-item-1']);
      expect(applyRes.success).toBe(true);
      expect(applyRes.appliedCount).toBe(1);
      expect(liveConditions.get('bike-fatboys-1')).toEqual([
        {
          motorcycle_id: 'bike-fatboys-1',
          condition_type_id: SECURITY_DEPOSIT_ID,
          notes: 'THB 3,000 or Passport',
        },
      ]);

      // 4b. Approval validation also rejects nonexistent condition_type_id during apply
      stagedItems.splice(0, stagedItems.length, {
        id: 'staged-item-invalid',
        proposal_id: 'prop-fatboys-160',
        entity_type: 'motorcycle',
        action: 'update',
        entity_id: 'bike-fatboys-1',
        brand_name: 'Honda',
        model_name: 'Click 125i',
        original_data: { conditions: [] },
        proposed_data: {
          conditions: [
            {
              condition_type_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
              name: 'Security Deposit',
              notes: 'THB 3,000',
            },
          ],
        },
        status: 'pending',
      });
      await expect(
        ChangeProposalService.apply('prop-fatboys-160', ['staged-item-invalid'])
      ).rejects.toThrow(/Invalid condition_type_id 'ffffffff-ffff-4fff-8fff-ffffffffffff'/i);

      // 5. Fallback catalog pagination via .range() also resolves condition_type_id beyond row 100
      const paginatedSupabase = {
        ...mockSupabase,
        from: jest.fn((table: string) => {
          if (table === 'condition_types') {
            return createCatalogQueryMock(false);
          }
          return mockSupabase.from(table);
        }),
      };
      (getSupabaseAdmin as jest.Mock).mockReturnValue(paginatedSupabase);

      const paginatedStageRes = await ChangeProposalService.createProposalFromItems({
        shopId: 'shop-fatboys',
        sourceUrl: 'https://fatboysmotorbikes.com/',
        items: [
          {
            entityType: 'motorcycle',
            action: 'update',
            entityId: 'bike-fatboys-1',
            brandName: 'Honda',
            modelName: 'Click 125i',
            proposedData: {
              conditions: [
                {
                  condition_type_id: SECURITY_DEPOSIT_ID,
                  notes: 'THB 4,000',
                },
              ],
            },
          },
        ],
      });
      expect(paginatedStageRes.proposal.id).toBe('prop-fatboys-160');
    });
  });

  describe('ChangeProposalService.getProposalById extraction_hints resolution (#188)', () => {
    it('attaches extraction_hints from shop_agent_configs for the proposal shop_id', async () => {
      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: {
                      id: 'prop-hints-1',
                      shop_id: 'shop-hints-1',
                      source_url: 'https://example.com/fleet',
                      status: 'pending',
                      rental_shops: {
                        id: 'shop-hints-1',
                        provider_name: 'Hints Moto',
                        slug: 'hints-moto',
                        cities: {
                          name: 'Chiang Mai',
                          provinces: { countries: { name: 'Thailand' } },
                        },
                      },
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  order: jest.fn().mockResolvedValue({
                    data: [],
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'shop_agent_configs') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: {
                      extraction_hints: '  Rates are listed in THB; 3000 THB security deposit.  ',
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const result = await ChangeProposalService.getProposalById('prop-hints-1');

      expect(result.proposal.extraction_hints).toBe(
        'Rates are listed in THB; 3000 THB security deposit.'
      );
    });

    it('falls back to raw_snapshot extractionHints or null when shop_agent_configs has no hints', async () => {
      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737', name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: {
                      id: 'prop-hints-2',
                      shop_id: 'shop-hints-2',
                      source_url: 'https://example.com/fleet',
                      status: 'pending',
                      raw_snapshot: {
                        extractionHints: 'Snapshot fallback hint',
                      },
                      rental_shops: {
                        id: 'shop-hints-2',
                        provider_name: 'Snapshot Moto',
                      },
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  order: jest.fn().mockResolvedValue({
                    data: [],
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'shop_agent_configs') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: null,
                    error: null,
                  }),
                }),
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const result = await ChangeProposalService.getProposalById('prop-hints-2');

      expect(result.proposal.extraction_hints).toBe('Snapshot fallback hint');
    });
  });

  describe('Motorcycle Categories in Change Proposals (#197)', () => {
    const PATOY_SHOP_ID = '7ae96506-52b3-4211-8032-672fa6122da6';
    const SCOOTER_CATEGORY_ID = '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737';
    const ADVENTURE_CATEGORY_ID = 'c375e3d9-e4df-4e09-8688-e7b26e78861c';
    const SECURITY_DEPOSIT_ID = '9526b7ae-8c84-45a2-a8ac-c4ecbeea600b';

    it('AT1: stages, reads back, and applies PATOY Honda Forza 350 addition with Scooter categoryId and exact-duration rates', async () => {
      const stagedProposals: any[] = [];
      const stagedItems: any[] = [];
      const insertedMotorcycles: any[] = [];
      const insertedRateTiers: any[] = [];

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn(() => ({
                in: jest.fn((_col: string, ids: string[]) =>
                  Promise.resolve({
                    data: [
                      { id: SCOOTER_CATEGORY_ID, name: 'Scooter' },
                      { id: ADVENTURE_CATEGORY_ID, name: 'Adventure' },
                    ].filter((c) => ids.includes(c.id)),
                    error: null,
                  })
                ),
              })),
            };
          }
          if (table === 'change_proposals') {
            return {
              insert: jest.fn((payload: any) => {
                const record = { id: 'prop-patoy-forza-350', ...payload };
                stagedProposals.push(record);
                return {
                  select: jest.fn().mockReturnValue({
                    single: jest.fn().mockResolvedValue({ data: record, error: null }),
                  }),
                };
              }),
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockImplementation(async () => ({
                    data: stagedProposals[0],
                    error: null,
                  })),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              insert: jest.fn((rows: any[]) => {
                rows.forEach((r, i) =>
                  stagedItems.push({
                    id: `patoy-item-${i + 1}`,
                    ...r,
                  })
                );
                return Promise.resolve({ error: null });
              }),
              select: jest.fn().mockReturnValue({
                eq: jest.fn(() => ({
                  order: jest.fn().mockImplementation(async () => ({
                    data: [...stagedItems],
                    error: null,
                  })),
                  then: (resolve: any) => resolve({ data: [...stagedItems], error: null }),
                })),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
                in: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'brands') {
            return {
              select: jest.fn().mockReturnValue({
                ilike: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: { id: 'brand-honda-uuid' },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              insert: jest.fn((payload: any) => {
                insertedMotorcycles.push(payload);
                return {
                  select: jest.fn().mockReturnValue({
                    single: jest.fn().mockResolvedValue({
                      data: { id: 'bike-patoy-forza-350' },
                      error: null,
                    }),
                  }),
                };
              }),
            };
          }
          if (table === 'rental_rate_tiers') {
            return {
              insert: jest.fn((rows: any[]) => {
                insertedRateTiers.push(...rows);
                return Promise.resolve({ error: null });
              }),
            };
          }
          if (table === 'shop_agent_configs') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
                }),
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      // 1. Stage the PATOY Honda Forza 350 addition
      const stageResult = await ChangeProposalService.createProposalFromItems({
        shopId: PATOY_SHOP_ID,
        sourceUrl: 'https://www.motorbikerentbangkok.com/product/honda-forza-350/',
        items: [
          {
            entityType: 'motorcycle',
            action: 'add',
            entityId: null,
            brandName: 'Honda',
            modelName: 'Forza 350',
            originalData: null,
            proposedData: {
              brand: 'Honda',
              model: 'Forza 350',
              sourceUrl: 'https://www.motorbikerentbangkok.com/product/honda-forza-350/',
              categoryId: SCOOTER_CATEGORY_ID,
              currency: 'THB',
              rates: [
                { minDays: 1, maxDays: 1, ratePerDay: 1200, currency: 'THB' },
                { minDays: 7, maxDays: 7, ratePerDay: 714.29, currency: 'THB' },
                { minDays: 30, maxDays: 30, ratePerDay: 466.67, currency: 'THB' },
              ],
            },
          },
        ],
      });

      expect(stageResult.proposal.id).toBe('prop-patoy-forza-350');
      expect(stagedItems).toHaveLength(1);
      expect(stagedItems[0].proposed_data).toMatchObject({
        categoryId: SCOOTER_CATEGORY_ID,
        categoryName: 'Scooter',
      });

      // 2. Detail read retains categoryId and enriches categoryName
      const detail = await ChangeProposalService.getProposalById('prop-patoy-forza-350');
      expect(detail.items[0].proposed_data).toMatchObject({
        categoryId: SCOOTER_CATEGORY_ID,
        categoryName: 'Scooter',
      });

      // 3. Apply persists category_id and exact-duration rate tiers
      const applyResult = await ChangeProposalService.apply('prop-patoy-forza-350', [
        'patoy-item-1',
      ]);
      expect(applyResult.success).toBe(true);
      expect(insertedMotorcycles).toHaveLength(1);
      expect(insertedMotorcycles[0]).toEqual(
        expect.objectContaining({
          shop_id: PATOY_SHOP_ID,
          brand_id: 'brand-honda-uuid',
          model: 'Forza 350',
          category_id: SCOOTER_CATEGORY_ID,
          rental_rate_per_day: 1200,
          rental_rate_currency: 'THB',
          availability_status: 'available',
        })
      );
      expect(insertedRateTiers).toEqual([
        {
          motorcycle_id: 'bike-patoy-forza-350',
          min_days: 1,
          max_days: 1,
          rate_per_day: 1200,
          currency: 'THB',
        },
        {
          motorcycle_id: 'bike-patoy-forza-350',
          min_days: 7,
          max_days: 7,
          rate_per_day: 714.29,
          currency: 'THB',
        },
        {
          motorcycle_id: 'bike-patoy-forza-350',
          min_days: 30,
          max_days: 30,
          rate_per_day: 466.67,
          currency: 'THB',
        },
      ]);
    });

    it('AT2 & AT3: applies category-only update in place without touching rates/conditions, ignores diffSummary category override, and preserves category when omitted', async () => {
      const updatedMotorcycles: Array<{ id: string; payload: any }> = [];
      let rateTierMutations = 0;
      let conditionMutations = 0;

      const liveMotorcycles = new Map<string, { id: string; shop_id: string; category_id: string | null }>([
        [
          'bike-cat-update',
          { id: 'bike-cat-update', shop_id: PATOY_SHOP_ID, category_id: SCOOTER_CATEGORY_ID },
        ],
        [
          'bike-cat-preserve-nonnull',
          { id: 'bike-cat-preserve-nonnull', shop_id: PATOY_SHOP_ID, category_id: SCOOTER_CATEGORY_ID },
        ],
        [
          'bike-cat-preserve-null',
          { id: 'bike-cat-preserve-null', shop_id: PATOY_SHOP_ID, category_id: null },
        ],
      ]);

      const itemsData = [
        {
          id: 'item-cat-only-update',
          proposal_id: 'prop-cat-update',
          entity_type: 'motorcycle',
          action: 'update',
          entity_id: 'bike-cat-update',
          brand_name: 'Honda',
          model_name: 'CB500X',
          original_data: {
            brand: 'Honda',
            model: 'CB500X',
            categoryId: SCOOTER_CATEGORY_ID,
            categoryName: 'Scooter',
          },
          proposed_data: {
            brand: 'Honda',
            model: 'CB500X',
            categoryId: ADVENTURE_CATEGORY_ID,
            categoryName: 'Adventure',
          },
          // diffSummary is explanatory and must NOT override proposed_data.categoryId
          diff_summary: {
            categoryId: {
              old: SCOOTER_CATEGORY_ID,
              new: '00000000-0000-4000-8000-000000000999',
            },
          },
          status: 'pending',
        },
        {
          id: 'item-omit-cat-nonnull',
          proposal_id: 'prop-cat-update',
          entity_type: 'motorcycle',
          action: 'update',
          entity_id: 'bike-cat-preserve-nonnull',
          brand_name: 'Honda',
          model_name: 'Click 160',
          original_data: {
            brand: 'Honda',
            model: 'Click 160',
            categoryId: SCOOTER_CATEGORY_ID,
            year: 2023,
          },
          proposed_data: {
            brand: 'Honda',
            model: 'Click 160',
            year: 2024,
          },
          status: 'pending',
        },
        {
          id: 'item-omit-cat-null',
          proposal_id: 'prop-cat-update',
          entity_type: 'motorcycle',
          action: 'update',
          entity_id: 'bike-cat-preserve-null',
          brand_name: 'Honda',
          model_name: 'Wave 110i',
          original_data: {
            brand: 'Honda',
            model: 'Wave 110i',
            categoryId: null,
            year: 2022,
          },
          proposed_data: {
            brand: 'Honda',
            model: 'Wave 110i',
            year: 2023,
          },
          status: 'pending',
        },
      ];

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn(() => ({
                in: jest.fn((_col: string, ids: string[]) =>
                  Promise.resolve({
                    data: [
                      { id: SCOOTER_CATEGORY_ID, name: 'Scooter' },
                      { id: ADVENTURE_CATEGORY_ID, name: 'Adventure' },
                    ].filter((c) => ids.includes(c.id)),
                    error: null,
                  })
                ),
              })),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: { id: 'prop-cat-update', shop_id: PATOY_SHOP_ID, status: 'pending' },
                    error: null,
                  }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: itemsData, error: null }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
                in: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              select: jest.fn().mockReturnValue({
                in: jest.fn((_col: string, ids: string[]) =>
                  Promise.resolve({
                    data: ids.map((id) => liveMotorcycles.get(id)).filter(Boolean),
                    error: null,
                  })
                ),
              }),
              update: jest.fn((payload: any) => ({
                eq: jest.fn((_col: string, id: string) => {
                  updatedMotorcycles.push({ id, payload });
                  const current = liveMotorcycles.get(id);
                  if (current && 'category_id' in payload) {
                    current.category_id = payload.category_id;
                  }
                  return Promise.resolve({ error: null });
                }),
              })),
            };
          }
          if (table === 'rental_rate_tiers') {
            return {
              delete: jest.fn(() => {
                rateTierMutations++;
                return { eq: jest.fn().mockResolvedValue({ error: null }) };
              }),
              insert: jest.fn(() => {
                rateTierMutations++;
                return Promise.resolve({ error: null });
              }),
            };
          }
          if (table === 'motorcycle_conditions') {
            return {
              delete: jest.fn(() => {
                conditionMutations++;
                return { eq: jest.fn().mockResolvedValue({ error: null }) };
              }),
              insert: jest.fn(() => {
                conditionMutations++;
                return Promise.resolve({ error: null });
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const res = await ChangeProposalService.apply(
        'prop-cat-update',
        itemsData.map((i) => i.id)
      );

      expect(res.success).toBe(true);
      expect(res.appliedCount).toBe(3);

      // 1. Category-only update writes ONLY { category_id: ADVENTURE_CATEGORY_ID } on the same ID
      expect(updatedMotorcycles[0]).toEqual({
        id: 'bike-cat-update',
        payload: { category_id: ADVENTURE_CATEGORY_ID },
      });
      // Rates and conditions were not touched
      expect(rateTierMutations).toBe(0);
      expect(conditionMutations).toBe(0);

      // 2. Updates omitting categoryId do NOT include category_id in update payload
      expect(updatedMotorcycles[1]).toEqual({
        id: 'bike-cat-preserve-nonnull',
        payload: { year: 2024, year_to: null },
      });
      expect(updatedMotorcycles[1].payload).not.toHaveProperty('category_id');
      expect(liveMotorcycles.get('bike-cat-preserve-nonnull')?.category_id).toBe(SCOOTER_CATEGORY_ID);

      expect(updatedMotorcycles[2]).toEqual({
        id: 'bike-cat-preserve-null',
        payload: { year: 2023, year_to: null },
      });
      expect(updatedMotorcycles[2].payload).not.toHaveProperty('category_id');
      expect(liveMotorcycles.get('bike-cat-preserve-null')?.category_id).toBeNull();
    });

    it('AT4 & AT5: rejects missing, null, empty, malformed, unknown, or conflicting categoryId/category_id before any DB writes, and normalizes category_id alias', async () => {
      let proposalInsertCount = 0;
      let itemInsertCount = 0;
      const stagedItems: any[] = [];

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn(() => ({
                in: jest.fn((_col: string, ids: string[]) =>
                  Promise.resolve({
                    data: [{ id: SCOOTER_CATEGORY_ID, name: 'Scooter' }].filter((c) =>
                      ids.includes(c.id)
                    ),
                    error: null,
                  })
                ),
              })),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              select: jest.fn().mockReturnValue({
                in: jest.fn().mockResolvedValue({
                  data: [{ id: 'bike-existing-1', shop_id: PATOY_SHOP_ID }],
                  error: null,
                }),
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              insert: jest.fn((payload: any) => {
                proposalInsertCount++;
                return {
                  select: jest.fn().mockReturnValue({
                    single: jest.fn().mockResolvedValue({
                      data: { id: 'prop-alias-norm', ...payload },
                      error: null,
                    }),
                  }),
                };
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              insert: jest.fn((rows: any[]) => {
                itemInsertCount++;
                stagedItems.push(...rows);
                return Promise.resolve({ error: null });
              }),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      // 1. Missing categoryId on add
      await expect(
        ChangeProposalService.createProposalFromItems({
          shopId: PATOY_SHOP_ID,
          sourceUrl: 'https://www.motorbikerentbangkok.com/',
          items: [
            {
              entityType: 'motorcycle',
              action: 'add',
              brandName: 'Honda',
              modelName: 'Forza 350',
              proposedData: {
                rates: [{ minDays: 1, maxDays: 1, ratePerDay: 1200, currency: 'THB' }],
              },
            },
          ],
        })
      ).rejects.toThrow(/categoryId is required when adding a motorcycle/i);

      // 2. Explicit null categoryId on add and update
      for (const action of ['add', 'update'] as const) {
        await expect(
          ChangeProposalService.createProposalFromItems({
            shopId: PATOY_SHOP_ID,
            sourceUrl: 'https://www.motorbikerentbangkok.com/',
            items: [
              {
                entityType: 'motorcycle',
                action,
                entityId: action === 'update' ? 'bike-existing-1' : null,
                brandName: 'Honda',
                modelName: 'Forza 350',
                proposedData: { categoryId: null },
              },
            ],
          })
        ).rejects.toThrow(/categoryId cannot be (null|empty)/i);
      }

      // 3. Empty string categoryId
      await expect(
        ChangeProposalService.createProposalFromItems({
          shopId: PATOY_SHOP_ID,
          sourceUrl: 'https://www.motorbikerentbangkok.com/',
          items: [
            {
              entityType: 'motorcycle',
              action: 'add',
              brandName: 'Honda',
              modelName: 'Forza 350',
              proposedData: { categoryId: '   ' },
            },
          ],
        })
      ).rejects.toThrow(/categoryId must be a non-empty UUID string/i);

      // 4. Malformed UUID
      await expect(
        ChangeProposalService.createProposalFromItems({
          shopId: PATOY_SHOP_ID,
          sourceUrl: 'https://www.motorbikerentbangkok.com/',
          items: [
            {
              entityType: 'motorcycle',
              action: 'add',
              brandName: 'Honda',
              modelName: 'Forza 350',
              proposedData: { categoryId: 'Scooter' },
            },
          ],
        })
      ).rejects.toThrow(/malformed UUID/i);

      // 5. Unknown category UUID
      await expect(
        ChangeProposalService.createProposalFromItems({
          shopId: PATOY_SHOP_ID,
          sourceUrl: 'https://www.motorbikerentbangkok.com/',
          items: [
            {
              entityType: 'motorcycle',
              action: 'add',
              brandName: 'Honda',
              modelName: 'Forza 350',
              proposedData: { categoryId: 'ffffffff-ffff-4fff-8fff-ffffffffffff' },
            },
          ],
        })
      ).rejects.toThrow(/unknown categoryId 'ffffffff-ffff-4fff-8fff-ffffffffffff'/i);

      // 6. Conflicting categoryId and category_id alias
      await expect(
        ChangeProposalService.createProposalFromItems({
          shopId: PATOY_SHOP_ID,
          sourceUrl: 'https://www.motorbikerentbangkok.com/',
          items: [
            {
              entityType: 'motorcycle',
              action: 'add',
              brandName: 'Honda',
              modelName: 'Forza 350',
              proposedData: {
                categoryId: SCOOTER_CATEGORY_ID,
                category_id: ADVENTURE_CATEGORY_ID,
              },
            },
          ],
        })
      ).rejects.toThrow(/conflicting categoryId/i);

      // Verify zero DB mutations occurred for all invalid requests
      expect(proposalInsertCount).toBe(0);
      expect(itemInsertCount).toBe(0);

      // 7. Valid category_id alias is normalized to canonical categoryId
      const aliasRes = await ChangeProposalService.createProposalFromItems({
        shopId: PATOY_SHOP_ID,
        sourceUrl: 'https://www.motorbikerentbangkok.com/',
        items: [
          {
            entityType: 'motorcycle',
            action: 'add',
            brandName: 'Honda',
            modelName: 'Forza 350',
            proposedData: {
              category_id: SCOOTER_CATEGORY_ID,
              rates: [{ minDays: 1, maxDays: 1, ratePerDay: 1200, currency: 'THB' }],
            },
          },
        ],
      });

      expect(aliasRes.proposal.id).toBe('prop-alias-norm');
      expect(stagedItems).toHaveLength(1);
      expect(stagedItems[0].proposed_data.categoryId).toBe(SCOOTER_CATEGORY_ID);
      expect(stagedItems[0].proposed_data.categoryName).toBe('Scooter');
      expect(stagedItems[0].proposed_data).not.toHaveProperty('category_id');
    });

    it('AT6 & AT8: revalidates categoryId at approval, supports >100 row catalog pagination, rejects deleted category or legacy add without categoryId, and allows legacy update omitting categoryId', async () => {
      // Build a 150-row catalog where Scooter sits at index 140 (> 100)
      const catalog150 = Array.from({ length: 150 }, (_, idx) => {
        if (idx === 140) {
          return { id: SCOOTER_CATEGORY_ID, name: 'Scooter' };
        }
        return {
          id: `00000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`,
          name: `Category #${idx + 1}`,
        };
      });

      let catalogRows = [...catalog150];
      let motorcycleInserts = 0;

      const createApplyMock = (items: any[]) => ({
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn(() => ({
                // Test range pagination fallback beyond 100 rows
                range: jest.fn((from: number, to: number) =>
                  Promise.resolve({
                    data: catalogRows.slice(from, to + 1),
                    error: null,
                  })
                ),
              })),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: { id: 'prop-revalidate', shop_id: PATOY_SHOP_ID, status: 'pending' },
                    error: null,
                  }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: items, error: null }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
                in: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'brands') {
            return {
              select: jest.fn().mockReturnValue({
                ilike: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: { id: 'brand-honda' },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              insert: jest.fn(() => {
                motorcycleInserts++;
                return {
                  select: jest.fn().mockReturnValue({
                    single: jest.fn().mockResolvedValue({
                      data: { id: 'bike-inserted' },
                      error: null,
                    }),
                  }),
                };
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          return {};
        }),
      });

      // 1. Valid category at index 140 (> 100) succeeds via pagination
      (getSupabaseAdmin as jest.Mock).mockReturnValue(
        createApplyMock([
          {
            id: 'item-paginated-add',
            proposal_id: 'prop-revalidate',
            entity_type: 'motorcycle',
            action: 'add',
            entity_id: null,
            brand_name: 'Honda',
            model_name: 'Forza 350',
            proposed_data: {
              brand: 'Honda',
              model: 'Forza 350',
              categoryId: SCOOTER_CATEGORY_ID,
            },
            status: 'pending',
          },
        ])
      );
      const okRes = await ChangeProposalService.apply('prop-revalidate', ['item-paginated-add']);
      expect(okRes.success).toBe(true);
      expect(motorcycleInserts).toBe(1);

      // 2. Category removed from catalog after staging fails approval before any motorcycle insert
      catalogRows = catalog150.filter((c) => c.id !== SCOOTER_CATEGORY_ID);
      (getSupabaseAdmin as jest.Mock).mockReturnValue(
        createApplyMock([
          {
            id: 'item-deleted-cat-add',
            proposal_id: 'prop-revalidate',
            entity_type: 'motorcycle',
            action: 'add',
            entity_id: null,
            brand_name: 'Honda',
            model_name: 'Forza 350',
            proposed_data: {
              brand: 'Honda',
              model: 'Forza 350',
              categoryId: SCOOTER_CATEGORY_ID,
            },
            status: 'pending',
          },
        ])
      );
      await expect(
        ChangeProposalService.apply('prop-revalidate', ['item-deleted-cat-add'])
      ).rejects.toThrow(ProposalItemValidationError);
      expect(motorcycleInserts).toBe(1); // No new insert performed

      // 3. Legacy add item missing categoryId fails explicitly at approval
      (getSupabaseAdmin as jest.Mock).mockReturnValue(
        createApplyMock([
          {
            id: 'item-legacy-add-no-cat',
            proposal_id: 'prop-revalidate',
            entity_type: 'motorcycle',
            action: 'add',
            entity_id: null,
            brand_name: 'Honda',
            model_name: 'Forza 350',
            proposed_data: {
              brand: 'Honda',
              model: 'Forza 350',
            },
            status: 'pending',
          },
        ])
      );
      await expect(
        ChangeProposalService.apply('prop-revalidate', ['item-legacy-add-no-cat'])
      ).rejects.toThrow(/categoryId is required when adding a motorcycle/i);
      expect(motorcycleInserts).toBe(1);
    });

    it('AT7: enforces stale-state protection on explicit category updates (both non-null and null originalData.categoryId) while allowing non-category updates when category changed concurrently', async () => {
      const liveCategoryByBike = new Map<string, string | null>([
        ['bike-concurrent-1', ADVENTURE_CATEGORY_ID],
        ['bike-concurrent-from-null', SCOOTER_CATEGORY_ID],
        ['bike-rate-only-update', ADVENTURE_CATEGORY_ID],
      ]);
      const updatedPayloads: Array<{ id: string; payload: any }> = [];

      const createStaleTestSupabase = (items: any[]) => ({
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [
                  { id: SCOOTER_CATEGORY_ID, name: 'Scooter' },
                  { id: ADVENTURE_CATEGORY_ID, name: 'Adventure' },
                ],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: { id: 'prop-stale-cat', shop_id: PATOY_SHOP_ID, status: 'pending' },
                    error: null,
                  }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: items, error: null }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
                in: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn((_col: string, id: string) => ({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: {
                      id,
                      shop_id: PATOY_SHOP_ID,
                      category_id: liveCategoryByBike.get(id) ?? null,
                    },
                    error: null,
                  }),
                })),
                in: jest.fn((_col: string, ids: string[]) =>
                  Promise.resolve({
                    data: ids.map((id) => ({
                      id,
                      shop_id: PATOY_SHOP_ID,
                      category_id: liveCategoryByBike.get(id) ?? null,
                    })),
                    error: null,
                  })
                ),
              }),
              update: jest.fn((payload: any) => ({
                eq: jest.fn((_col: string, id: string) => {
                  updatedPayloads.push({ id, payload });
                  return Promise.resolve({ error: null });
                }),
              })),
            };
          }
          return {};
        }),
      });

      // 1. Stale non-null originalData.categoryId fails with StaleCategoryStateError
      (getSupabaseAdmin as jest.Mock).mockReturnValue(
        createStaleTestSupabase([
          {
            id: 'item-stale-nonnull',
            proposal_id: 'prop-stale-cat',
            entity_type: 'motorcycle',
            action: 'update',
            entity_id: 'bike-concurrent-1',
            brand_name: 'Honda',
            model_name: 'CB500X',
            original_data: { categoryId: SCOOTER_CATEGORY_ID },
            proposed_data: { categoryId: SCOOTER_CATEGORY_ID },
            status: 'pending',
          },
        ])
      );
      await expect(
        ChangeProposalService.apply('prop-stale-cat', ['item-stale-nonnull'])
      ).rejects.toThrow(StaleCategoryStateError);
      expect(updatedPayloads).toHaveLength(0);

      // 2. Stale null originalData.categoryId fails when bike was categorized concurrently
      (getSupabaseAdmin as jest.Mock).mockReturnValue(
        createStaleTestSupabase([
          {
            id: 'item-stale-null',
            proposal_id: 'prop-stale-cat',
            entity_type: 'motorcycle',
            action: 'update',
            entity_id: 'bike-concurrent-from-null',
            brand_name: 'Honda',
            model_name: 'Forza 350',
            original_data: { categoryId: null },
            proposed_data: { categoryId: ADVENTURE_CATEGORY_ID },
            status: 'pending',
          },
        ])
      );
      await expect(
        ChangeProposalService.apply('prop-stale-cat', ['item-stale-null'])
      ).rejects.toThrow(StaleCategoryStateError);
      expect(updatedPayloads).toHaveLength(0);

      // 3. Update omitting categoryId succeeds even if live category changed concurrently
      (getSupabaseAdmin as jest.Mock).mockReturnValue(
        createStaleTestSupabase([
          {
            id: 'item-non-cat-update',
            proposal_id: 'prop-stale-cat',
            entity_type: 'motorcycle',
            action: 'update',
            entity_id: 'bike-rate-only-update',
            brand_name: 'Honda',
            model_name: 'CB500X',
            original_data: { categoryId: SCOOTER_CATEGORY_ID, year: 2023 },
            proposed_data: { year: 2024 },
            status: 'pending',
          },
        ])
      );
      const okRes = await ChangeProposalService.apply('prop-stale-cat', ['item-non-cat-update']);
      expect(okRes.success).toBe(true);
      expect(updatedPayloads).toEqual([
        { id: 'bike-rate-only-update', payload: { year: 2024, year_to: null } },
      ]);
    });

    it('AT9 & AT10: delist/unchanged items succeed without category, and retrying a partially applied proposal does not duplicate Forza 350 or reset its category', async () => {
      const insertedMotorcycles: any[] = [];
      const updatedMotorcycles: Array<{ id: string; payload: any }> = [];

      const itemsData = [
        {
          id: 'item-applied-forza-350',
          proposal_id: 'prop-patoy-retry',
          entity_type: 'motorcycle',
          action: 'add',
          entity_id: null,
          brand_name: 'Honda',
          model_name: 'Forza 350',
          proposed_data: {
            brand: 'Honda',
            model: 'Forza 350',
            categoryId: SCOOTER_CATEGORY_ID,
            rates: [{ minDays: 1, maxDays: 1, ratePerDay: 1200, currency: 'THB' }],
          },
          status: 'applied',
        },
        {
          id: 'item-pending-delist-forza-300',
          proposal_id: 'prop-patoy-retry',
          entity_type: 'motorcycle',
          action: 'delist',
          entity_id: '68ec4f78-4154-4cb6-abcb-646a5ab4d6cd',
          brand_name: 'Honda',
          model_name: 'Forza 300',
          original_data: null,
          proposed_data: { availability_status: 'unavailable' },
          status: 'pending',
        },
        {
          id: 'item-unchanged-pcx',
          proposal_id: 'prop-patoy-retry',
          entity_type: 'motorcycle',
          action: 'unchanged',
          entity_id: 'bike-pcx-160',
          brand_name: 'Honda',
          model_name: 'PCX 160',
          original_data: null,
          proposed_data: { year: 2024 },
          status: 'applied',
        },
      ];

      const mockSupabase = {
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn().mockResolvedValue({
                data: [{ id: SCOOTER_CATEGORY_ID, name: 'Scooter' }],
                error: null,
              }),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: { id: 'prop-patoy-retry', shop_id: PATOY_SHOP_ID, status: 'pending' },
                    error: null,
                  }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: itemsData, error: null }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ error: null }),
                in: jest.fn().mockResolvedValue({ error: null }),
              }),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              insert: jest.fn((payload: any) => {
                insertedMotorcycles.push(payload);
                return {
                  select: jest.fn().mockReturnValue({
                    single: jest.fn().mockResolvedValue({ data: { id: 'dup-bike' }, error: null }),
                  }),
                };
              }),
              update: jest.fn((payload: any) => ({
                eq: jest.fn((_col: string, id: string) => {
                  updatedMotorcycles.push({ id, payload });
                  return Promise.resolve({ error: null });
                }),
              })),
            };
          }
          return {};
        }),
      };

      (getSupabaseAdmin as jest.Mock).mockReturnValue(mockSupabase);

      const res = await ChangeProposalService.apply('prop-patoy-retry', [
        'item-applied-forza-350',
        'item-pending-delist-forza-300',
      ]);

      expect(res.success).toBe(true);
      expect(res.appliedCount).toBe(1);
      // Already-applied Forza 350 is NOT re-inserted
      expect(insertedMotorcycles).toHaveLength(0);
      // Delist item updates only availability_status without requiring categoryId
      expect(updatedMotorcycles).toEqual([
        {
          id: '68ec4f78-4154-4cb6-abcb-646a5ab4d6cd',
          payload: { availability_status: 'unavailable' },
        },
      ]);
    });

    it('AT11: getProposalById resolves categoryName for known IDs, preserves null for legacy uncategorized originalData, and throws ProposalItemValidationError on unknown categoryId', async () => {
      const createDetailMock = (items: any[]) => ({
        from: jest.fn((table: string) => {
          if (table === 'categories') {
            return {
              select: jest.fn(() => ({
                in: jest.fn((_col: string, ids: string[]) =>
                  Promise.resolve({
                    data: [
                      { id: SCOOTER_CATEGORY_ID, name: 'Scooter' },
                      { id: ADVENTURE_CATEGORY_ID, name: 'Adventure' },
                    ].filter((c) => ids.includes(c.id)),
                    error: null,
                  })
                ),
              })),
            };
          }
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: {
                      id: 'prop-detail-cat',
                      shop_id: PATOY_SHOP_ID,
                      status: 'pending',
                      rental_shops: { id: PATOY_SHOP_ID, provider_name: 'PATOY' },
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  order: jest.fn().mockResolvedValue({ data: items, error: null }),
                }),
              }),
            };
          }
          if (table === 'shop_agent_configs') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
                }),
              }),
            };
          }
          return {};
        }),
      });

      // 1. Known category IDs resolve categoryName and legacy null original_data.categoryId stays null
      (getSupabaseAdmin as jest.Mock).mockReturnValue(
        createDetailMock([
          {
            id: 'item-legacy-null-to-scooter',
            proposal_id: 'prop-detail-cat',
            entity_type: 'motorcycle',
            action: 'update',
            entity_id: 'bike-1',
            brand_name: 'Honda',
            model_name: 'Forza 350',
            original_data: { categoryId: null },
            proposed_data: { categoryId: SCOOTER_CATEGORY_ID },
            status: 'pending',
          },
        ])
      );

      const detail = await ChangeProposalService.getProposalById('prop-detail-cat');
      expect(detail.items[0].original_data).toEqual({
        categoryId: null,
        categoryName: null,
      });
      expect(detail.items[0].proposed_data).toEqual({
        categoryId: SCOOTER_CATEGORY_ID,
        categoryName: 'Scooter',
      });

      // 2. Unknown category ID in stored item throws ProposalItemValidationError instead of blank review
      (getSupabaseAdmin as jest.Mock).mockReturnValue(
        createDetailMock([
          {
            id: 'item-corrupt-cat',
            proposal_id: 'prop-detail-cat',
            entity_type: 'motorcycle',
            action: 'add',
            entity_id: null,
            brand_name: 'Honda',
            model_name: 'Forza 350',
            original_data: null,
            proposed_data: { categoryId: 'ffffffff-ffff-4fff-8fff-ffffffffffff' },
            status: 'pending',
          },
        ])
      );

      await expect(ChangeProposalService.getProposalById('prop-detail-cat')).rejects.toThrow(
        ProposalItemValidationError
      );
    });

    it('non-destructively hydrates baseline_data on motorcycle and rental_shop items without overwriting original_data (#199)', async () => {
      const SCOOTER_ID = '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737';
      const DEPOSIT_ID = '9526b7ae-8c84-45a2-a8ac-c4ecbeea600b';

      (getSupabaseAdmin as jest.Mock).mockReturnValue({
        from: jest.fn((table: string) => {
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({
                    data: {
                      id: 'prop-baseline-199',
                      shop_id: 'shop-199',
                      status: 'pending',
                      rental_shops: { id: 'shop-199', provider_name: 'Bangkok Moto Hub', slug: 'bangkok-moto-hub' },
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  order: jest.fn().mockResolvedValue({
                    data: [
                      {
                        id: 'item-partial-bike',
                        proposal_id: 'prop-baseline-199',
                        entity_type: 'motorcycle',
                        action: 'update',
                        entity_id: 'bike-199',
                        brand_name: 'Honda',
                        model_name: 'PCX 160',
                        original_data: { categoryId: null },
                        proposed_data: { categoryId: SCOOTER_ID },
                        status: 'pending',
                      },
                      {
                        id: 'item-partial-shop',
                        proposal_id: 'prop-baseline-199',
                        entity_type: 'rental_shop',
                        action: 'update',
                        entity_id: 'shop-199',
                        brand_name: null,
                        model_name: null,
                        original_data: { phone: '+66 80 111 1111' },
                        proposed_data: { phone: '+66 80 222 2222' },
                        status: 'pending',
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'categories') {
            return {
              select: jest.fn().mockReturnValue({
                in: jest.fn().mockResolvedValue({
                  data: [{ id: SCOOTER_ID, name: 'Scooter' }],
                  error: null,
                }),
              }),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              select: jest.fn().mockReturnValue({
                in: jest.fn().mockResolvedValue({
                  data: [
                    {
                      id: 'bike-199',
                      category_id: null,
                      model: 'PCX 160',
                      year: 2023,
                      year_to: null,
                      engine_capacity_cc: 157,
                      source_url: 'https://example-shop.com/pcx-160',
                      brands: { name: 'Honda' },
                      categories: null,
                      rental_rate_tiers: [
                        { min_days: 7, max_days: 29, rate_per_day: 300, currency: 'THB' },
                        { min_days: 1, max_days: 6, rate_per_day: 350, currency: 'THB' },
                      ],
                      motorcycle_conditions: [
                        {
                          condition_type_id: DEPOSIT_ID,
                          notes: '3000 THB',
                          condition_types: { id: DEPOSIT_ID, name: 'Security Deposit' },
                        },
                      ],
                    },
                  ],
                  error: null,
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
                      business_description: 'Central scooter rentals',
                      phone: '+66 80 111 1111',
                      website: 'https://example-shop.com',
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'rental_shop_inclusions') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({
                  data: [{ inclusion_text: '2 Helmets' }, { inclusion_text: 'Phone Holder' }],
                  error: null,
                }),
              }),
            };
          }
          if (table === 'rental_shop_conditions') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({
                  data: [{ condition_value: 'Passport Copy' }],
                  error: null,
                }),
              }),
            };
          }
          return {};
        }),
      });

      const detail = await ChangeProposalService.getProposalById('prop-baseline-199');

      // Stored original_data and proposed_data are untouched
      expect(detail.items[0].original_data).toEqual({
        categoryId: null,
        categoryName: null,
      });
      expect(detail.items[0].proposed_data).toEqual({
        categoryId: SCOOTER_ID,
        categoryName: 'Scooter',
      });

      // Hydrated baseline_data exposes all untouched live fields, sorted rate tiers, and conditions
      expect(detail.items[0].baseline_data).toEqual({
        brand: 'Honda',
        model: 'PCX 160',
        categoryId: null,
        categoryName: null,
        year: 2023,
        year_to: null,
        engineCapacityCc: 157,
        sourceUrl: 'https://example-shop.com/pcx-160',
        rates: [
          { minDays: 1, maxDays: 6, ratePerDay: 350, currency: 'THB' },
          { minDays: 7, maxDays: 29, ratePerDay: 300, currency: 'THB' },
        ],
        offers: [
          {
            offerType: 'daily',
            amount: 350,
            currency: 'THB',
            billingBasis: 'per_day',
            durationUnit: 'day',
            minDuration: 1,
            maxDuration: 6,
            minCommitment: null,
            billingIncrement: null,
            supplierLabel: null,
            isFrom: false,
            calendarEligibility: null,
            overlapPolicy: null,
            sortOrder: 0,
            dailyEquivalent: null,
            extensions: [],
          },
          {
            offerType: 'daily',
            amount: 300,
            currency: 'THB',
            billingBasis: 'per_day',
            durationUnit: 'day',
            minDuration: 7,
            maxDuration: 29,
            minCommitment: null,
            billingIncrement: null,
            supplierLabel: null,
            isFrom: false,
            calendarEligibility: null,
            overlapPolicy: null,
            sortOrder: 1,
            dailyEquivalent: null,
            extensions: [],
          },
        ],
        conditions: [
          {
            condition_type_id: DEPOSIT_ID,
            name: 'Security Deposit',
            notes: '3000 THB',
          },
        ],
      });

      expect(detail.items[1].original_data).toEqual({ phone: '+66 80 111 1111' });
      expect(detail.items[1].baseline_data).toEqual({
        business_description: 'Central scooter rentals',
        phone: '+66 80 111 1111',
        website: 'https://example-shop.com',
        inclusions: ['2 Helmets', 'Phone Holder'],
        conditions: ['Passport Copy'],
      });
    });
  });

  describe('ChangeProposalService.applyAll', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('applies only pending actionable items through the full pipeline and returns incremented version', async () => {
      const updatedBikeIds: string[] = [];
      const updatedItemStatuses: Array<{ id: string; payload: any }> = [];
      let finalProposalUpdate: any = null;
      let proposalSelectCount = 0;

      (getSupabaseAdmin as jest.Mock).mockReturnValue({
        from: jest.fn((table: string) => {
          if (table === 'change_proposals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockImplementation(async () => {
                    proposalSelectCount++;
                    return {
                      data: {
                        id: 'prop-all-1',
                        shop_id: 'shop-1',
                        status: 'pending',
                        application_status: 'pending',
                        version: 2,
                      },
                      error: null,
                    };
                  }),
                }),
              }),
              update: jest.fn().mockImplementation((payload: any) => {
                if (payload.status === 'applied') {
                  finalProposalUpdate = payload;
                }
                const chain: any = {
                  eq: jest.fn().mockImplementation(() => chain),
                  select: jest.fn().mockResolvedValue({ data: [{ id: 'prop-all-1' }], error: null }),
                };
                return chain;
              }),
            };
          }
          if (table === 'change_proposal_items') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({
                  data: [
                    {
                      id: 'item-del',
                      proposal_id: 'prop-all-1',
                      entity_type: 'motorcycle',
                      action: 'delist',
                      entity_id: 'bike-del-1',
                      proposed_data: {},
                      status: 'pending',
                    },
                    {
                      id: 'item-unchanged',
                      proposal_id: 'prop-all-1',
                      entity_type: 'motorcycle',
                      action: 'unchanged',
                      entity_id: 'bike-keep-1',
                      proposed_data: {},
                      status: 'applied',
                    },
                    {
                      id: 'item-already',
                      proposal_id: 'prop-all-1',
                      entity_type: 'motorcycle',
                      action: 'delist',
                      entity_id: 'bike-done-1',
                      proposed_data: {},
                      status: 'applied',
                    },
                  ],
                  error: null,
                }),
              }),
              update: jest.fn().mockImplementation((payload: any) => ({
                eq: jest.fn().mockImplementation(async (_col: string, id: string) => {
                  updatedItemStatuses.push({ id, payload });
                  return { error: null };
                }),
                in: jest.fn().mockResolvedValue({ error: null }),
              })),
            };
          }
          if (table === 'motorcycle_rentals') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: {
                      id: 'bike-del-1',
                      shop_id: 'shop-1',
                      availability_status: 'available',
                    },
                    error: null,
                  }),
                }),
              }),
              update: jest.fn().mockReturnValue({
                eq: jest.fn().mockImplementation(async (_col: string, id: string) => {
                  updatedBikeIds.push(id);
                  return { error: null };
                }),
              }),
            };
          }
          if (table === 'proposal_decision_events') {
            return { insert: jest.fn().mockResolvedValue({ error: null }) };
          }
          return {};
        }),
      });

      const result = await ChangeProposalService.applyAll('prop-all-1', {
        expectedVersion: 2,
        actorId: '11111111-1111-4111-8111-111111111111',
        notes: 'Quick approve',
      });

      // Single pass: no duplicate proposal fetch
      expect(proposalSelectCount).toBe(1);
      // Only the pending actionable delist item mutated live inventory
      expect(updatedBikeIds).toEqual(['bike-del-1']);
      expect(updatedItemStatuses).toEqual([{ id: 'item-del', payload: { status: 'applied' } }]);
      expect(finalProposalUpdate).toMatchObject({
        status: 'applied',
        application_status: 'applied',
        version: 3,
        reviewed_by: '11111111-1111-4111-8111-111111111111',
        notes: 'Quick approve',
      });
      expect(result).toEqual({
        success: true,
        appliedCount: 1,
        status: 'applied',
        applicationStatus: 'applied',
        version: 3,
      });
    });

    it('rejects reviewing, stale version (409 before 400), non-pending, report-only, and zero-actionable proposals with zero mutations', async () => {
      const mutationSpy = jest.fn();

      const mockProposalRow = (row: Record<string, any>, items: any[] = []) => {
        (getSupabaseAdmin as jest.Mock).mockReturnValue({
          from: jest.fn((table: string) => {
            if (table === 'change_proposals') {
              return {
                select: jest.fn().mockReturnValue({
                  eq: jest.fn().mockReturnValue({
                    single: jest.fn().mockResolvedValue({ data: row, error: null }),
                  }),
                }),
                update: mutationSpy,
              };
            }
            if (table === 'change_proposal_items') {
              return {
                select: jest.fn().mockReturnValue({
                  eq: jest.fn().mockResolvedValue({ data: items, error: null }),
                }),
                update: mutationSpy,
              };
            }
            return { update: mutationSpy, insert: mutationSpy, delete: mutationSpy };
          }),
        });
      };

      mockProposalRow({ id: 'prop-rev', status: 'reviewing', application_status: 'pending', version: 1 });
      await expect(ChangeProposalService.applyAll('prop-rev')).rejects.toThrow(
        ProposalVersionConflictError
      );

      // Stale expectedVersion raises 409 ProposalVersionConflictError before report-only 400 check
      mockProposalRow({
        id: 'prop-stale-ver',
        status: 'pending',
        application_status: 'not_applicable',
        version: 4,
      });
      await expect(
        ChangeProposalService.applyAll('prop-stale-ver', { expectedVersion: 2 })
      ).rejects.toThrow(ProposalVersionConflictError);

      mockProposalRow({ id: 'prop-done', status: 'applied', application_status: 'applied', version: 2 });
      await expect(ChangeProposalService.applyAll('prop-done')).rejects.toThrow(
        ProposalItemValidationError
      );

      mockProposalRow({ id: 'prop-report', status: 'pending', application_status: 'not_applicable', version: 1 });
      await expect(ChangeProposalService.applyAll('prop-report')).rejects.toThrow(
        ProposalItemValidationError
      );

      mockProposalRow(
        { id: 'prop-empty', status: 'pending', application_status: 'pending', version: 1 },
        [{ id: 'item-unchanged', action: 'unchanged', status: 'applied' }]
      );
      await expect(ChangeProposalService.applyAll('prop-empty')).rejects.toThrow(
        ProposalItemValidationError
      );

      expect(mutationSpy).not.toHaveBeenCalled();
    });
  });
});




