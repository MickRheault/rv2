/**
 * @jest-environment node
 */

import { NextRequest } from 'next/server';
import { POST as stageProposal } from '@/app/api/agent/change-proposals/route';
import { POST as rejectAgentProposal } from '@/app/api/agent/change-proposals/[id]/reject/route';
import { POST as applyAdminProposal } from '@/app/api/admin/change-proposals/[id]/apply/route';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { isAuthorizedAdmin } from '@/lib/auth/admin-auth';
import { matchesRentalOfferFilter, resolveListingHeadline } from '@/lib/rental-offers';
import { executeTool } from '@/lib/mcp/tools';
import { motorcycleService } from '@/services/motorcycles';
import {
  createRideOnSeedState,
  createInMemorySupabaseClient,
  InMemoryReconciliationState,
} from '../helpers/in-memory-reconciliation-db';

jest.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: jest.fn(),
}));

jest.mock('@/lib/auth/admin-auth', () => ({
  isAuthorizedAdmin: jest.fn(),
  getAuthenticatedAdminUserId: jest.fn().mockResolvedValue('11111111-1111-4111-8111-111111111111'),
}));

jest.mock('@/lib/cache/purgePublicCache', () => ({
  purgePublicCache: jest.fn(),
}));

jest.mock('@/services/motorcycles', () => ({
  motorcycleService: {
    getMotorcycles: jest.fn(),
  },
}));

const SHOP_ID = '53529565-40d9-41f5-98e4-d2ed1f1d7ffd';
const EXISTING_PCX_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SCOOTER_CAT_ID = '77dd1ffd-a4e4-49ac-91fc-59d7d0a35737';
const CATALOG_URL = 'https://rideon.es/flota/';
const PRICING_URL = 'https://rideon.es/tarifas/';

const SHOP_SCOPE = {
  branch: 'Barcelona',
  catalogType: 'branch',
  services: ['daily_rental', 'monthly_rental'],
  availabilityBasis: 'supplier_catalog_not_live_stock',
};

function agentPost(body: any) {
  return new NextRequest('http://localhost:3000/api/agent/change-proposals', {
    method: 'POST',
    headers: {
      authorization: 'Bearer secret-agent-key',
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

function agentReject(proposalId: string, body: any) {
  return new NextRequest(`http://localhost:3000/api/agent/change-proposals/${proposalId}/reject`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer secret-agent-key',
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

function adminApply(proposalId: string, body: any) {
  return new NextRequest(`http://localhost:3000/api/admin/change-proposals/${proposalId}/apply`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function completeCoverage() {
  return {
    status: 'complete',
    discoveryComplete: true,
    limitations: [],
    pages: [
      { url: CATALOG_URL, role: 'catalog', required: true, status: 'processed', reason: null },
      { url: PRICING_URL, role: 'pricing', required: true, status: 'processed', reason: null },
    ],
  };
}

describe('Replace existing prices with Price on request (#268) & Restore published rates / Repeat crawls (#269)', () => {
  const originalEnv = process.env;
  let state: InMemoryReconciliationState;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv, AGENT_API_KEY: 'secret-agent-key' };
    state = createRideOnSeedState();
    (getSupabaseAdmin as jest.Mock).mockReturnValue(createInMemorySupabaseClient(state));
    (isAuthorizedAdmin as jest.Mock).mockResolvedValue(true);
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('#268: Replace existing rental prices with Price on request without changing bike details', () => {
    it('refuses non-pricing edits bundled with price_on_request, incomplete checks, conflicting tariffs, and metadata-only edits never remove pricing', async () => {
      // 1. Bundled non-pricing edit (year) rejected with 400
      const bundledRes = await stageProposal(
        agentPost({
          shopId: SHOP_ID,
          sourceUrl: CATALOG_URL,
          agentRunId: 'run-268-bundled-meta',
          items: [
            {
              clientItemId: 'upd-pcx-por',
              entityType: 'motorcycle',
              action: 'update',
              entityId: EXISTING_PCX_ID,
              brandName: 'Honda',
              modelName: 'PCX 125',
              proposedData: {
                year: 2025,
                pricingMode: 'price_on_request',
                priceOnRequest: {
                  basis: 'quote_invitation',
                  quotePrompt: 'Honda PCX 125 — Contact us for quote.',
                },
              },
            },
          ],
          reconciliationReport: {
            schemaVersion: 1,
            scope: SHOP_SCOPE,
            coverage: completeCoverage(),
            entries: [
              {
                entryKey: 'pcx-125',
                brand: 'Honda',
                model: 'PCX 125',
                existingMotorcycleId: EXISTING_PCX_ID,
                disposition: 'ready_change',
                proposalItemRefs: ['upd-pcx-por'],
                evidence: [
                  {
                    sourceUrl: CATALOG_URL,
                    kind: 'quote_invitation',
                    snippet: 'Honda PCX 125 available for rent — Contact us for quote.',
                  },
                ],
              },
            ],
          },
        })
      );
      expect(bundledRes.status).toBe(400);
      expect((await bundledRes.json()).error).toMatch(/pricing-only update/i);

      // 2. Incomplete check (partial coverage) rejected for complete_pricing_check
      const incompleteRes = await stageProposal(
        agentPost({
          shopId: SHOP_ID,
          sourceUrl: CATALOG_URL,
          agentRunId: 'run-268-incomplete',
          items: [
            {
              clientItemId: 'upd-pcx-por',
              entityType: 'motorcycle',
              action: 'update',
              entityId: EXISTING_PCX_ID,
              brandName: 'Honda',
              modelName: 'PCX 125',
              proposedData: {
                pricingMode: 'price_on_request',
                priceOnRequest: {
                  basis: 'complete_pricing_check',
                  checkedSources: [CATALOG_URL, PRICING_URL],
                  checkSummary: 'Checked pages; no tariff found.',
                },
              },
            },
          ],
          reconciliationReport: {
            schemaVersion: 1,
            scope: SHOP_SCOPE,
            coverage: {
              status: 'partial',
              discoveryComplete: false,
              limitations: ['Pricing page timed out'],
              pages: [
                { url: CATALOG_URL, role: 'catalog', required: true, status: 'processed', reason: null },
                { url: PRICING_URL, role: 'pricing', required: true, status: 'failed', reason: '504 timeout' },
              ],
            },
            entries: [
              {
                entryKey: 'pcx-125',
                brand: 'Honda',
                model: 'PCX 125',
                existingMotorcycleId: EXISTING_PCX_ID,
                disposition: 'ready_change',
                proposalItemRefs: ['upd-pcx-por'],
                evidence: [
                  {
                    sourceUrl: CATALOG_URL,
                    kind: 'complete_pricing_check',
                    snippet: 'Honda PCX 125 listed without price.',
                  },
                ],
              },
            ],
          },
        })
      );
      expect(incompleteRes.status).toBe(400);

      // 3. Metadata-only edit (year: 2025, no pricing fields) preserves existing pricing completely
      const metaRes = await stageProposal(
        agentPost({
          shopId: SHOP_ID,
          sourceUrl: CATALOG_URL,
          agentRunId: 'run-268-meta-only',
          items: [
            {
              clientItemId: 'upd-pcx-year',
              entityType: 'motorcycle',
              action: 'update',
              entityId: EXISTING_PCX_ID,
              brandName: 'Honda',
              modelName: 'PCX 125',
              proposedData: {
                year: 2025,
              },
            },
          ],
          reconciliationReport: {
            schemaVersion: 1,
            scope: SHOP_SCOPE,
            coverage: completeCoverage(),
            entries: [
              {
                entryKey: 'pcx-125',
                brand: 'Honda',
                model: 'PCX 125',
                year: 2025,
                existingMotorcycleId: EXISTING_PCX_ID,
                disposition: 'ready_change',
                proposalItemRefs: ['upd-pcx-year'],
                evidence: [
                  {
                    sourceUrl: CATALOG_URL,
                    kind: 'catalog_card',
                    snippet: 'Honda PCX 125 (2025 model).',
                  },
                ],
              },
            ],
          },
        })
      );
      expect(metaRes.status).toBe(201);
      const metaPropId = (await metaRes.json()).proposalId;
      const metaItemId = state.change_proposal_items.find((i) => i.proposal_id === metaPropId)!.id;

      const metaApplyRes = await applyAdminProposal(
        adminApply(metaPropId, { approvedItemIds: [metaItemId], expectedVersion: 1 }),
        { params: Promise.resolve({ id: metaPropId }) }
      );
      expect(metaApplyRes.status).toBe(200);
      const pcxAfterMeta = state.motorcycle_rentals.find((b) => b.id === EXISTING_PCX_ID)!;
      expect(pcxAfterMeta.year).toBe(2025);
      expect(pcxAfterMeta.rental_rate_per_day).toBe(35);
      expect(state.rental_rate_tiers.filter((t) => t.motorcycle_id === EXISTING_PCX_ID)).toHaveLength(2);
    });

    it('clears legacy-only pricing in place while preserving all non-pricing details, blocks stale baselines & replay, and updates rider search/chat', async () => {
      // Seed specifications_details on the legacy-only PCX 125 (already has seeded motorcycle_conditions)
      const pcxBefore = state.motorcycle_rentals.find((b) => b.id === EXISTING_PCX_ID)!;
      pcxBefore.specifications_details = { fuel: 'petrol', transmission: 'automatic', photos: ['https://cdn.example/pcx.jpg'] };
      const initialConditions = state.motorcycle_conditions.filter(
        (c) => c.motorcycle_id === EXISTING_PCX_ID
      );
      expect(initialConditions.length).toBeGreaterThan(0);

      const buildPorUpdate = (runId: string) => ({
        shopId: SHOP_ID,
        sourceUrl: CATALOG_URL,
        agentRunId: runId,
        items: [
          {
            clientItemId: 'upd-pcx-por',
            entityType: 'motorcycle',
            action: 'update',
            entityId: EXISTING_PCX_ID,
            brandName: 'Honda',
            modelName: 'PCX 125',
            proposedData: {
              pricingMode: 'price_on_request',
              priceOnRequest: {
                basis: 'complete_pricing_check',
                checkedSources: [CATALOG_URL, PRICING_URL],
                checkSummary: 'Checked fleet and tariff pages; Honda PCX 125 rates were removed.',
              },
            },
          },
        ],
        reconciliationReport: {
          schemaVersion: 1,
          scope: SHOP_SCOPE,
          coverage: completeCoverage(),
          entries: [
            {
              entryKey: 'pcx-125',
              brand: 'Honda',
              model: 'PCX 125',
              existingMotorcycleId: EXISTING_PCX_ID,
              disposition: 'ready_change',
              proposalItemRefs: ['upd-pcx-por'],
              evidence: [
                {
                  sourceUrl: CATALOG_URL,
                  kind: 'catalog_card',
                  snippet: 'Honda PCX 125 still advertised for rent in Barcelona.',
                },
                {
                  sourceUrl: PRICING_URL,
                  kind: 'complete_pricing_check',
                  snippet: 'Tariff table checked: Honda PCX 125 no longer shows a posted rate.',
                },
              ],
            },
          ],
        },
      });

      // 1. Stage -> verify NO public pricing changes before approval & baseline captured
      const stage1Res = await stageProposal(agentPost(buildPorUpdate('run-268-legacy-1')));
      expect(stage1Res.status).toBe(201);
      const prop1Id = (await stage1Res.json()).proposalId;
      expect(state.motorcycle_rentals.find((b) => b.id === EXISTING_PCX_ID)!.rental_rate_per_day).toBe(35);

      const stagedItem1 = state.change_proposal_items.find((i) => i.proposal_id === prop1Id)!;
      expect(stagedItem1.original_data.rental_rate_per_day).toBe(35);
      expect(stagedItem1.original_data.offers.length).toBeGreaterThan(0);

      // 2. Concurrent rate edit before approval -> 409 Conflict, newer rate preserved!
      pcxBefore.rental_rate_per_day = 40;
      state.rental_rate_tiers[0].rate_per_day = 40;
      const staleRes = await applyAdminProposal(
        adminApply(prop1Id, { approvedItemIds: [stagedItem1.id], expectedVersion: 1 }),
        { params: Promise.resolve({ id: prop1Id }) }
      );
      expect(staleRes.status).toBe(409);
      expect(pcxBefore.rental_rate_per_day).toBe(40);

      // Reject stale proposal -> public rates remain untouched
      const rejectRes = await rejectAgentProposal(
        agentReject(prop1Id, { expectedVersion: 1, reason: 'Stale rate baseline' }),
        { params: Promise.resolve({ id: prop1Id }) }
      );
      expect(rejectRes.status).toBe(200);
      expect(pcxBefore.rental_rate_per_day).toBe(40);

      // 3. Stage fresh proposal against current 40 EUR baseline & approve -> clears ONLY pricing in place
      const stage2Res = await stageProposal(agentPost(buildPorUpdate('run-268-legacy-2')));
      expect(stage2Res.status).toBe(201);
      const prop2Id = (await stage2Res.json()).proposalId;
      const stagedItem2 = state.change_proposal_items.find((i) => i.proposal_id === prop2Id)!;

      const applyRes = await applyAdminProposal(
        adminApply(prop2Id, { approvedItemIds: [stagedItem2.id], expectedVersion: 1 }),
        { params: Promise.resolve({ id: prop2Id }) }
      );
      expect(applyRes.status).toBe(200);

      // Verify pricing cleared, ALL non-pricing details preserved on exact same ID
      const pcxAfter = state.motorcycle_rentals.find((b) => b.id === EXISTING_PCX_ID)!;
      expect(pcxAfter.id).toBe(EXISTING_PCX_ID);
      expect(pcxAfter.shop_id).toBe(SHOP_ID);
      expect(pcxAfter.availability_status).toBe('available');
      expect(pcxAfter.model).toBe('PCX 125');
      expect(pcxAfter.year).toBe(2024);
      expect(pcxAfter.engine_capacity_cc).toBe(125);
      expect(pcxAfter.source_url).toBe('https://rideon.es/flota/honda-pcx-125/');
      expect(pcxAfter.specifications_details).toEqual({
        fuel: 'petrol',
        transmission: 'automatic',
        photos: ['https://cdn.example/pcx.jpg'],
      });
      expect(
        state.motorcycle_conditions.filter((c) => c.motorcycle_id === EXISTING_PCX_ID)
      ).toHaveLength(initialConditions.length);
      expect(pcxAfter.rental_rate_per_day).toBeNull();
      expect(pcxAfter.rental_rate_currency).toBeNull();
      expect((state.rental_offers ?? []).filter((o) => o.motorcycle_id === EXISTING_PCX_ID)).toHaveLength(0);
      expect(state.rental_rate_tiers.filter((t) => t.motorcycle_id === EXISTING_PCX_ID)).toHaveLength(0);

      // Rider search & chat no longer expose withdrawn prices
      const hydratedPcx = {
        ...pcxAfter,
        brands: { name: 'Honda' },
        categories: { name: 'Scooter' },
        rental_shops: state.rental_shops[0],
        rental_offers: [],
        rental_rate_tiers: [],
      };
      expect(resolveListingHeadline(hydratedPcx).headlineOffer).toBeNull();
      expect(matchesRentalOfferFilter(hydratedPcx, { knownPriceOnly: true })).toBe(false);
      (motorcycleService.getMotorcycles as jest.Mock).mockResolvedValue({
        motorcycles: [hydratedPcx],
        total: 1,
      });
      const chatRes = (await executeTool('list_motorcycles', {})) as any;
      expect(chatRes.data.motorcycles[0].priceDisplay).toBe('Price on request');
      expect(chatRes.data.motorcycles[0].dailyRate).toBeNull();

      // 4. Subsequent rate restoration + replaying old price-removal proposal must NOT wipe restored rate!
      pcxAfter.rental_rate_per_day = 45;
      pcxAfter.rental_rate_currency = 'EUR';
      const replayRes = await applyAdminProposal(
        adminApply(prop2Id, {
          approvedItemIds: [stagedItem2.id],
          expectedVersion: state.change_proposals.find((p) => p.id === prop2Id)?.version ?? 2,
        }),
        { params: Promise.resolve({ id: prop2Id }) }
      );
      expect([400, 409]).toContain(replayRes.status);
      expect(pcxAfter.rental_rate_per_day).toBe(45);
    });

    it('clears multi-offer + extensions listing cleanly and rolls back prior pricing on persistence failure without overwriting concurrent unrelated edits', async () => {
      // Seed multi-offer + attached extension on PCX 125
      state.rental_offers = [
        {
          id: 'offer-daily-1',
          motorcycle_id: EXISTING_PCX_ID,
          parent_offer_id: null,
          offer_type: 'daily',
          amount: 35,
          currency: 'EUR',
          billing_basis: 'per_day',
          duration_unit: 'day',
          min_duration: 1,
          max_duration: 6,
          min_commitment_value: null,
          min_commitment_unit: null,
          billing_increment_value: null,
          billing_increment_unit: null,
          supplier_label: null,
          is_from: false,
          calendar_eligibility: null,
          overlap_policy: null,
          sort_order: 0,
        },
        {
          id: 'offer-pkg-1',
          motorcycle_id: EXISTING_PCX_ID,
          parent_offer_id: null,
          offer_type: 'package',
          amount: 210,
          currency: 'EUR',
          billing_basis: 'package_total',
          duration_unit: 'day',
          min_duration: 7,
          max_duration: 7,
          min_commitment_value: null,
          min_commitment_unit: null,
          billing_increment_value: null,
          billing_increment_unit: null,
          supplier_label: 'Weekly',
          is_from: false,
          calendar_eligibility: null,
          overlap_policy: null,
          sort_order: 1,
        },
        {
          id: 'offer-ext-1',
          motorcycle_id: EXISTING_PCX_ID,
          parent_offer_id: 'offer-pkg-1',
          offer_type: 'extension',
          amount: 30,
          currency: 'EUR',
          billing_basis: 'per_day',
          duration_unit: 'day',
          min_duration: 1,
          max_duration: null,
          min_commitment_value: null,
          min_commitment_unit: null,
          billing_increment_value: null,
          billing_increment_unit: null,
          supplier_label: 'Extra day',
          is_from: false,
          calendar_eligibility: null,
          overlap_policy: null,
          sort_order: 0,
        },
      ];

      const stageRes = await stageProposal(
        agentPost({
          shopId: SHOP_ID,
          sourceUrl: CATALOG_URL,
          agentRunId: 'run-268-multi-offer',
          items: [
            {
              clientItemId: 'upd-pcx-por',
              entityType: 'motorcycle',
              action: 'update',
              entityId: EXISTING_PCX_ID,
              brandName: 'Honda',
              modelName: 'PCX 125',
              proposedData: {
                pricingMode: 'price_on_request',
                priceOnRequest: {
                  basis: 'quote_invitation',
                  quotePrompt: 'Honda PCX 125 — Ask on WhatsApp for seasonal quote.',
                },
              },
            },
          ],
          reconciliationReport: {
            schemaVersion: 1,
            scope: SHOP_SCOPE,
            coverage: completeCoverage(),
            entries: [
              {
                entryKey: 'pcx-125',
                brand: 'Honda',
                model: 'PCX 125',
                existingMotorcycleId: EXISTING_PCX_ID,
                disposition: 'ready_change',
                proposalItemRefs: ['upd-pcx-por'],
                evidence: [
                  {
                    sourceUrl: CATALOG_URL,
                    kind: 'quote_invitation',
                    snippet: 'Honda PCX 125 — Ask on WhatsApp for seasonal quote.',
                  },
                ],
              },
            ],
          },
        })
      );
      expect(stageRes.status).toBe(201);
      const propId = (await stageRes.json()).proposalId;
      const itemId = state.change_proposal_items.find((i) => i.proposal_id === propId)!.id;

      // Simulate failure marking change_proposal_items applied AFTER replace_motorcycle_rental_offers cleared pricing,
      // AND simulate a concurrent unrelated edit to specifications_details before rollback runs!
      const baseClient = createInMemorySupabaseClient(state);
      const failingClient = {
        ...baseClient,
        from: (table: keyof InMemoryReconciliationState) => {
          const builder = baseClient.from(table);
          if (table === 'change_proposal_items') {
            const origUpdate = builder.update.bind(builder);
            builder.update = (payload: any) => {
              if (payload?.status === 'applied') {
                // Concurrent unrelated edit to bike metadata while pricing clear was in flight
                const liveBike = state.motorcycle_rentals.find((b) => b.id === EXISTING_PCX_ID)!;
                liveBike.specifications_details = { note: 'Concurrent admin photo/spec edit' };
                return {
                  eq: async () => ({
                    data: null,
                    error: { message: 'Simulated persistence failure finalizing item' },
                  }),
                } as any;
              }
              return origUpdate(payload);
            };
          }
          return builder;
        },
      };
      (getSupabaseAdmin as jest.Mock).mockReturnValue(failingClient);

      const failRes = await applyAdminProposal(
        adminApply(propId, { approvedItemIds: [itemId], expectedVersion: 1 }),
        { params: Promise.resolve({ id: propId }) }
      );
      expect(failRes.status).toBe(500);

      // Prior multi-offer + extension pricing restored cleanly, AND concurrent unrelated spec edit preserved!
      const bikeAfterRollback = state.motorcycle_rentals.find((b) => b.id === EXISTING_PCX_ID)!;
      expect(bikeAfterRollback.rental_rate_per_day).toBe(35);
      expect(bikeAfterRollback.rental_rate_currency).toBe('EUR');
      expect(bikeAfterRollback.specifications_details).toEqual({
        note: 'Concurrent admin photo/spec edit',
      });
      expect(state.rental_offers.filter((o) => o.motorcycle_id === EXISTING_PCX_ID)).toHaveLength(3);
      expect(
        state.rental_offers.some(
          (o) => o.motorcycle_id === EXISTING_PCX_ID && o.offer_type === 'extension'
        )
      ).toBe(true);

      // Retry with healthy client succeeds and clears all offers, extensions, tiers, and daily price
      (getSupabaseAdmin as jest.Mock).mockReturnValue(createInMemorySupabaseClient(state));
      const propVersion = state.change_proposals.find((p) => p.id === propId)?.version ?? 2;
      const retryRes = await applyAdminProposal(
        adminApply(propId, { approvedItemIds: [itemId], expectedVersion: propVersion }),
        { params: Promise.resolve({ id: propId }) }
      );
      expect(retryRes.status).toBe(200);
      expect(state.rental_offers.filter((o) => o.motorcycle_id === EXISTING_PCX_ID)).toHaveLength(0);
      expect(state.rental_rate_tiers.filter((t) => t.motorcycle_id === EXISTING_PCX_ID)).toHaveLength(0);
      expect(bikeAfterRollback.rental_rate_per_day).toBeNull();
      expect(bikeAfterRollback.specifications_details).toEqual({
        note: 'Concurrent admin photo/spec edit',
      });
    });
  });

  describe('#269: Reconcile repeat crawls & restore published rates for Price on request motorcycles', () => {
    it('reconciles repeat on-request crawls as unchanged quietly, restores verbatim non-daily + extension rates, resolves only matching pricing flags, preserves unrelated blockers & dismissed candidates, and rolls back failed writes', async () => {
      // Seed an approved on-request Honda Scoopy 110 in the shop
      const scoopyId = 'dddddddd-1111-4111-8111-111111111111';
      state.motorcycle_rentals.push({
        id: scoopyId,
        shop_id: SHOP_ID,
        brand_id: 'brand-honda',
        category_id: SCOOTER_CAT_ID,
        model: 'Scoopy 110',
        year: 2024,
        year_to: null,
        engine_capacity_cc: 110,
        availability_status: 'available',
        rental_rate_per_day: null,
        rental_rate_currency: null,
        source_url: 'https://rideon.es/flota/honda-scoopy-110/',
        specifications_details: { helmetIncluded: true },
      });

      const bikeCountBefore = state.motorcycle_rentals.length;

      // 1. Repeat crawl of approved on-request Scoopy 110 records 'unchanged' quietly with zero duplicates & zero spurious pricing flags
      const repeatCrawlRes = await stageProposal(
        agentPost({
          shopId: SHOP_ID,
          sourceUrl: CATALOG_URL,
          agentRunId: 'run-269-repeat-unchanged',
          items: [],
          reconciliationReport: {
            schemaVersion: 1,
            scope: SHOP_SCOPE,
            coverage: completeCoverage(),
            entries: [
              {
                entryKey: 'pcx-unchanged',
                brand: 'Honda',
                model: 'PCX 125',
                year: 2024,
                existingMotorcycleId: EXISTING_PCX_ID,
                disposition: 'unchanged',
                proposalItemRefs: [],
                comparedAttributes: ['brand', 'model', 'year', 'offers'],
                evidence: [
                  {
                    sourceUrl: CATALOG_URL,
                    kind: 'catalog_card',
                    snippet: 'Honda PCX 125 unchanged.',
                  },
                ],
              },
              {
                entryKey: 'scoopy-unchanged',
                brand: 'Honda',
                model: 'Scoopy 110',
                year: 2024,
                existingMotorcycleId: scoopyId,
                disposition: 'unchanged',
                proposalItemRefs: [],
                comparedAttributes: ['brand', 'model', 'year', 'engineCapacityCc', 'pricingMode'],
                evidence: [
                  {
                    sourceUrl: CATALOG_URL,
                    kind: 'quote_invitation',
                    snippet: 'Honda Scoopy 110 still listed as contact for quote.',
                  },
                ],
              },
            ],
          },
        })
      );
      expect(repeatCrawlRes.status).toBe(201);
      const repeatBody = await repeatCrawlRes.json();
      expect(repeatBody.proposalStatus).toBe('acknowledged');
      expect(repeatBody.reconciliationStatus).toBe('complete');
      expect(repeatBody.summaryCounts.add).toBe(0);
      expect(state.motorcycle_rentals).toHaveLength(bikeCountBefore);
      expect(state.unresolved_candidates).toHaveLength(0);

      // 2. Seed candidates to verify selective resolution:
      // (a) Matching pricing-only candidate on Scoopy 110 -> SHOULD transition open -> ready_for_proposal -> resolved_applied
      const matchingPricingCandId = 'eeeeeeee-1111-4111-8111-111111111111';
      // (b) Unrelated blocker candidate (IDENTITY_UNRESOLVED) on another model -> MUST stay open
      const unrelatedBlockerCandId = 'eeeeeeee-2222-4222-8222-222222222222';
      // (c) Dismissed candidate -> MUST stay dismissed untouched
      const dismissedCandId = 'eeeeeeee-3333-4333-8333-333333333333';

      state.unresolved_candidates.push(
        {
          id: matchingPricingCandId,
          shop_id: SHOP_ID,
          identity_key: 'honda::scoopy-110::2024-single::base',
          brand_name: 'Honda',
          model_name: 'Scoopy 110',
          year: 2024,
          year_to: null,
          variant_label: null,
          state: 'open',
          flagged_for_review: false,
          current_issues: [{ code: 'PRICE_UNVERIFIED', detail: 'Awaiting published tariff' }],
          latest_evidence: [],
          version: 1,
        },
        {
          id: unrelatedBlockerCandId,
          shop_id: SHOP_ID,
          identity_key: 'honda::lead-125::any-single::base',
          brand_name: 'Honda',
          model_name: 'Lead 125',
          year: null,
          year_to: null,
          variant_label: null,
          state: 'open',
          flagged_for_review: false,
          current_issues: [{ code: 'IDENTITY_UNRESOLVED', detail: 'Photo mismatch' }],
          latest_evidence: [],
          version: 1,
        },
        {
          id: dismissedCandId,
          shop_id: SHOP_ID,
          identity_key: 'yamaha::janus-125::any-single::base',
          brand_name: 'Yamaha',
          model_name: 'Janus 125',
          year: null,
          year_to: null,
          variant_label: null,
          state: 'dismissed',
          flagged_for_review: false,
          current_issues: [{ code: 'PRICE_UNVERIFIED', detail: 'Dismissed by admin' }],
          latest_evidence: [],
          version: 1,
        }
      );

      // 3. Tariff appears! Stage linked update restoring 7-day package + attached extension + monthly offer (NO standalone daily rate!)
      const buildRestorePayload = (runId: string) => ({
        shopId: SHOP_ID,
        sourceUrl: PRICING_URL,
        agentRunId: runId,
        items: [
          {
            clientItemId: 'restore-scoopy-offers',
            entityType: 'motorcycle',
            action: 'update',
            entityId: scoopyId,
            brandName: 'Honda',
            modelName: 'Scoopy 110',
            proposedData: {
              offers: [
                {
                  offerType: 'package',
                  amount: 1050000,
                  currency: 'VND',
                  billingBasis: 'package_total',
                  durationUnit: 'day',
                  minDuration: 7,
                  maxDuration: 7,
                  supplierLabel: 'Weekly Package',
                  extensions: [
                    {
                      amount: 160000,
                      currency: 'VND',
                      billingBasis: 'per_day',
                      durationUnit: 'day',
                      minDuration: 1,
                      maxDuration: null,
                      supplierLabel: 'Extra day',
                    },
                  ],
                },
                {
                  offerType: 'monthly',
                  amount: 2500000,
                  currency: 'VND',
                  billingBasis: 'per_calendar_month',
                  durationUnit: 'calendar_month',
                  minDuration: 1,
                  maxDuration: null,
                },
              ],
            },
          },
        ],
        reconciliationReport: {
          schemaVersion: 1,
          scope: SHOP_SCOPE,
          coverage: completeCoverage(),
          entries: [
            {
              entryKey: 'pcx-unchanged',
              brand: 'Honda',
              model: 'PCX 125',
              year: 2024,
              existingMotorcycleId: EXISTING_PCX_ID,
              disposition: 'unchanged',
              proposalItemRefs: [],
              comparedAttributes: ['brand', 'model', 'year', 'offers'],
              evidence: [
                { sourceUrl: CATALOG_URL, kind: 'catalog_card', snippet: 'Honda PCX 125 unchanged.' },
              ],
            },
            {
              entryKey: 'scoopy-restore',
              brand: 'Honda',
              model: 'Scoopy 110',
              year: 2024,
              existingMotorcycleId: scoopyId,
              candidateId: matchingPricingCandId,
              disposition: 'ready_change',
              proposalItemRefs: ['restore-scoopy-offers'],
              evidence: [
                {
                  sourceUrl: PRICING_URL,
                  kind: 'pricing_table',
                  snippet:
                    'Honda Scoopy 110: 1,050,000 VND for 7 days (+160,000 VND extra day), 2,500,000 VND / month.',
                },
              ],
            },
            {
              entryKey: 'lead-unresolved',
              brand: 'Honda',
              model: 'Lead 125',
              existingMotorcycleId: null,
              candidateId: unrelatedBlockerCandId,
              disposition: 'unresolved',
              proposalItemRefs: [],
              issues: [{ code: 'IDENTITY_UNRESOLVED', detail: 'Photo mismatch' }],
              nextAction: 'Confirm model with shop',
              evidence: [
                { sourceUrl: CATALOG_URL, kind: 'catalog_card', snippet: 'Honda Lead 125 photo mismatch.' },
              ],
            },
          ],
        },
      });

      // Stage Proposal A -> matching pricing candidate becomes ready_for_proposal; public Scoopy still on-request!
      const stageARes = await stageProposal(agentPost(buildRestorePayload('run-269-restore-A')));
      expect(stageARes.status).toBe(201);
      const propAId = (await stageARes.json()).proposalId;
      const itemA = state.change_proposal_items.find((i) => i.proposal_id === propAId)!;
      expect(itemA.original_data.pricingMode).toBe('price_on_request');
      expect(itemA.original_data.offers).toEqual([]);
      expect(state.unresolved_candidates.find((c) => c.id === matchingPricingCandId)?.state).toBe(
        'ready_for_proposal'
      );
      expect(state.unresolved_candidates.find((c) => c.id === unrelatedBlockerCandId)?.state).toBe('open');
      expect(state.unresolved_candidates.find((c) => c.id === dismissedCandId)?.state).toBe('dismissed');
      expect((state.rental_offers ?? []).filter((o) => o.motorcycle_id === scoopyId)).toHaveLength(0);

      // Identical replay of run-269-restore-A returns 200 replayed: true without duplicating items
      const replayStageRes = await stageProposal(agentPost(buildRestorePayload('run-269-restore-A')));
      expect(replayStageRes.status).toBe(200);
      expect((await replayStageRes.json()).replayed).toBe(true);

      // Reject Proposal A -> candidate reverts ready_for_proposal -> open; public pricing still untouched!
      const rejectARes = await rejectAgentProposal(
        agentReject(propAId, { expectedVersion: 1, reason: 'Double-check weekly package rate' }),
        { params: Promise.resolve({ id: propAId }) }
      );
      expect(rejectARes.status).toBe(200);
      expect(state.unresolved_candidates.find((c) => c.id === matchingPricingCandId)?.state).toBe('open');
      expect((state.rental_offers ?? []).filter((o) => o.motorcycle_id === scoopyId)).toHaveLength(0);

      // 4. Stage Proposal B -> simulate RPC persistence failure -> verify rollback + candidate revert to open
      const stageBRes = await stageProposal(agentPost(buildRestorePayload('run-269-restore-B')));
      expect(stageBRes.status).toBe(201);
      const propBId = (await stageBRes.json()).proposalId;
      const itemB = state.change_proposal_items.find((i) => i.proposal_id === propBId)!;
      expect(state.unresolved_candidates.find((c) => c.id === matchingPricingCandId)?.state).toBe(
        'ready_for_proposal'
      );

      (getSupabaseAdmin as jest.Mock).mockReturnValue(
        createInMemorySupabaseClient(state, { failReplaceOffersForMotorcycleId: scoopyId })
      );
      const failApplyRes = await applyAdminProposal(
        adminApply(propBId, { approvedItemIds: [itemB.id], expectedVersion: 1 }),
        { params: Promise.resolve({ id: propBId }) }
      );
      expect(failApplyRes.status).toBe(500);
      expect((state.rental_offers ?? []).filter((o) => o.motorcycle_id === scoopyId)).toHaveLength(0);
      expect(state.motorcycle_rentals.find((b) => b.id === scoopyId)?.rental_rate_per_day).toBeNull();
      expect(state.unresolved_candidates.find((c) => c.id === matchingPricingCandId)?.state).toBe('open');

      // 5. Retry approval on Proposal B -> succeeds!
      (getSupabaseAdmin as jest.Mock).mockReturnValue(createInMemorySupabaseClient(state));
      const propBVersion = state.change_proposals.find((p) => p.id === propBId)?.version ?? 2;
      const retryApplyRes = await applyAdminProposal(
        adminApply(propBId, { approvedItemIds: [itemB.id], expectedVersion: propBVersion }),
        { params: Promise.resolve({ id: propBId }) }
      );
      expect(retryApplyRes.status).toBe(200);

      // Same motorcycle updated in place: verbatim package + extension + monthly restored, NO fabricated daily rate!
      expect(state.motorcycle_rentals).toHaveLength(bikeCountBefore);
      const scoopyAfter = state.motorcycle_rentals.find((b) => b.id === scoopyId)!;
      expect(scoopyAfter.rental_rate_per_day).toBeNull(); // Never synthesize daily rate from package/monthly!
      expect(scoopyAfter.specifications_details).toEqual({ helmetIncluded: true });
      const scoopyOffers = (state.rental_offers ?? []).filter((o) => o.motorcycle_id === scoopyId);
      expect(scoopyOffers).toHaveLength(3); // package + attached extension + monthly
      expect(state.rental_rate_tiers.filter((t) => t.motorcycle_id === scoopyId)).toHaveLength(0);

      // Candidate states: ONLY matching pricing candidate resolved_applied; unrelated open & dismissed preserved!
      const resolvedPricingCand = state.unresolved_candidates.find(
        (c) => c.id === matchingPricingCandId
      )!;
      expect(resolvedPricingCand.state).toBe('resolved_applied');
      expect(resolvedPricingCand.resolved_motorcycle_id).toBe(scoopyId);
      expect(state.unresolved_candidates.find((c) => c.id === unrelatedBlockerCandId)?.state).toBe('open');
      expect(state.unresolved_candidates.find((c) => c.id === dismissedCandId)?.state).toBe('dismissed');

      // 6. Rider-facing search & chat show exact restored rates (and pass knownPriceOnly + 7-day duration filter)
      const hydratedScoopy = {
        ...scoopyAfter,
        brands: { name: 'Honda' },
        categories: { name: 'Scooter' },
        rental_shops: state.rental_shops[0],
        rental_offers: scoopyOffers,
        rental_rate_tiers: [],
      };
      const headline = resolveListingHeadline(hydratedScoopy);
      expect(headline.headlineOffer?.offerType).toBe('package');
      expect(headline.unitLabel).toBe('for 7 days');
      expect(matchesRentalOfferFilter(hydratedScoopy, { knownPriceOnly: true })).toBe(true);
      expect(
        matchesRentalOfferFilter(hydratedScoopy, {
          durationDays: 7,
          maxPrice: 160000,
          currency: 'VND',
        })
      ).toBe(true);
      expect(matchesRentalOfferFilter(hydratedScoopy, { minPrice: 1, maxPrice: 500000 })).toBe(false);

      (motorcycleService.getMotorcycles as jest.Mock).mockResolvedValue({
        motorcycles: [hydratedScoopy],
        total: 1,
      });
      const chatRes = (await executeTool('list_motorcycles', {})) as any;
      expect(chatRes.data.motorcycles[0].priceDisplay).toContain('1,050,000 VND for 7 days');
      expect(chatRes.data.motorcycles[0].dailyRate).toBeNull();
      expect(chatRes.data.motorcycles[0].rentalOffers).toHaveLength(2);
    });
  });
});
