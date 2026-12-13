/**
 * @jest-environment node
 */

import { NextRequest } from 'next/server';
import { POST as stageProposal } from '@/app/api/agent/change-proposals/route';
import { GET as getAgentProposal } from '@/app/api/agent/change-proposals/[id]/route';
import { POST as rejectAgentProposal } from '@/app/api/agent/change-proposals/[id]/reject/route';
import { POST as applyAdminProposal } from '@/app/api/admin/change-proposals/[id]/apply/route';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { isAuthorizedAdmin } from '@/lib/auth/admin-auth';
import {
  compareMotorcyclesByPrice,
  matchesRentalOfferFilter,
  resolveListingHeadline,
} from '@/lib/rental-offers';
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
const WHEELIE_CATALOG_URL =
  'https://wheelie-saigon.com/scooter-motorcycle-rental-hcmc-daily-weekly-or-monthly/';
const WHEELIE_PRICING_URL = 'https://wheelie-saigon.com/pricing/';

const WHEELIE_SCOPE = {
  branch: 'Ho Chi Minh City',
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

function agentGet(proposalId: string) {
  return new NextRequest(`http://localhost:3000/api/agent/change-proposals/${proposalId}`, {
    method: 'GET',
    headers: { authorization: 'Bearer secret-agent-key' },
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

function buildCompleteWheelieCoverage() {
  return {
    status: 'complete',
    discoveryComplete: true,
    limitations: [],
    pages: [
      {
        url: WHEELIE_CATALOG_URL,
        role: 'catalog',
        required: true,
        status: 'processed',
        reason: null,
      },
      {
        url: WHEELIE_PRICING_URL,
        role: 'pricing',
        required: true,
        status: 'processed',
        reason: null,
      },
    ],
  };
}

function buildWheelieMixedProposalPayload(agentRunId: string, scoopyCandidateId?: string) {
  return {
    shopId: SHOP_ID,
    sourceUrl: WHEELIE_CATALOG_URL,
    agentRunId,
    items: [
      {
        clientItemId: 'add-air-blade-priced',
        entityType: 'motorcycle',
        action: 'add',
        brandName: 'Honda',
        modelName: 'Air Blade 125',
        proposedData: {
          brand: 'Honda',
          model: 'Air Blade 125',
          categoryId: SCOOTER_CAT_ID,
          year: 2024,
          engineCapacityCc: 125,
          sourceUrl: WHEELIE_CATALOG_URL,
          offers: [
            {
              offerType: 'daily',
              amount: 180000,
              currency: 'VND',
              billingBasis: 'per_day',
              durationUnit: 'day',
              minDuration: 1,
              maxDuration: null,
            },
          ],
        },
      },
      {
        clientItemId: 'add-scoopy-quote',
        entityType: 'motorcycle',
        action: 'add',
        brandName: 'Honda',
        modelName: 'Scoopy 110',
        proposedData: {
          brand: 'Honda',
          model: 'Scoopy 110',
          categoryId: SCOOTER_CAT_ID,
          engineCapacityCc: 110,
          sourceUrl: WHEELIE_CATALOG_URL,
          pricingMode: 'price_on_request',
          priceOnRequest: {
            basis: 'quote_invitation',
            quotePrompt: 'Honda Scoopy 110 — Contact us on WhatsApp for daily or monthly quote.',
          },
        },
      },
      {
        clientItemId: 'add-janus-checked',
        entityType: 'motorcycle',
        action: 'add',
        brandName: 'Yamaha',
        modelName: 'Janus 125',
        proposedData: {
          brand: 'Yamaha',
          model: 'Janus 125',
          categoryId: SCOOTER_CAT_ID,
          engineCapacityCc: 125,
          sourceUrl: WHEELIE_CATALOG_URL,
          pricingMode: 'price_on_request',
          priceOnRequest: {
            basis: 'complete_pricing_check',
            checkedSources: [WHEELIE_CATALOG_URL, WHEELIE_PRICING_URL],
            checkSummary:
              'Checked full Wheelie Saigon scooter catalog and pricing page; Yamaha Janus 125 is actively advertised for rent with no daily, weekly, monthly, or package tariff published.',
          },
        },
      },
      {
        clientItemId: 'add-nvx-monthly',
        entityType: 'motorcycle',
        action: 'add',
        brandName: 'Yamaha',
        modelName: 'NVX 155',
        proposedData: {
          brand: 'Yamaha',
          model: 'NVX 155',
          categoryId: SCOOTER_CAT_ID,
          engineCapacityCc: 155,
          sourceUrl: WHEELIE_CATALOG_URL,
          offers: [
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
      scope: WHEELIE_SCOPE,
      coverage: buildCompleteWheelieCoverage(),
      entries: [
        {
          entryKey: 'existing-pcx',
          brand: 'Honda',
          model: 'PCX 125',
          year: 2023,
          existingMotorcycleId: EXISTING_PCX_ID,
          disposition: 'unchanged',
          proposalItemRefs: [],
          comparedAttributes: ['brand', 'model', 'year', 'offers'],
          evidence: [
            {
              sourceUrl: WHEELIE_CATALOG_URL,
              kind: 'catalog_card',
              snippet: 'Honda PCX 125 still listed with existing rates.',
            },
          ],
        },
        {
          entryKey: 'wheelie-air-blade-125',
          brand: 'Honda',
          model: 'Air Blade 125',
          year: 2024,
          existingMotorcycleId: null,
          disposition: 'ready_change',
          proposalItemRefs: ['add-air-blade-priced'],
          evidence: [
            {
              sourceUrl: WHEELIE_CATALOG_URL,
              kind: 'catalog_card',
              snippet: 'Honda Air Blade 125 — 180,000 VND / day.',
            },
          ],
        },
        {
          entryKey: 'wheelie-scoopy-110',
          brand: 'Honda',
          model: 'Scoopy 110',
          existingMotorcycleId: null,
          ...(scoopyCandidateId ? { candidateId: scoopyCandidateId } : {}),
          disposition: 'ready_change',
          proposalItemRefs: ['add-scoopy-quote'],
          evidence: [
            {
              sourceUrl: WHEELIE_CATALOG_URL,
              kind: 'quote_invitation',
              provenance: 'supplier_explicit',
              snippet: 'Honda Scoopy 110 available for rent — Contact us on WhatsApp for quote.',
            },
          ],
        },
        {
          entryKey: 'wheelie-janus-125',
          brand: 'Yamaha',
          model: 'Janus 125',
          existingMotorcycleId: null,
          disposition: 'ready_change',
          proposalItemRefs: ['add-janus-checked'],
          evidence: [
            {
              sourceUrl: WHEELIE_CATALOG_URL,
              kind: 'catalog_card',
              provenance: 'supplier_explicit',
              snippet: 'Yamaha Janus 125 listed under automatic scooters for rent.',
            },
            {
              sourceUrl: WHEELIE_PRICING_URL,
              kind: 'complete_pricing_check',
              provenance: 'supplier_explicit',
              snippet: 'Full pricing table checked: no published tariff for Yamaha Janus 125.',
            },
          ],
        },
        {
          entryKey: 'wheelie-nvx-155',
          brand: 'Yamaha',
          model: 'NVX 155',
          existingMotorcycleId: null,
          disposition: 'ready_change',
          proposalItemRefs: ['add-nvx-monthly'],
          evidence: [
            {
              sourceUrl: WHEELIE_PRICING_URL,
              kind: 'pricing_table',
              snippet: 'Yamaha NVX 155 — 2,500,000 VND / month.',
            },
          ],
        },
        {
          entryKey: 'wheelie-lead-unresolved',
          brand: 'Honda',
          model: 'Lead 125',
          existingMotorcycleId: null,
          disposition: 'unresolved',
          proposalItemRefs: [],
          issues: [
            {
              code: 'IDENTITY_UNRESOLVED',
              detail: 'Photo shows a Honda Lead badge but listing text alternates between Lead and Vision.',
            },
          ],
          nextAction: 'Verify exact model with shop before proposing.',
          evidence: [
            {
              sourceUrl: WHEELIE_CATALOG_URL,
              kind: 'catalog_card',
              snippet: 'Unclear photo/title between Honda Lead 125 and Vision.',
            },
          ],
        },
      ],
    },
  };
}

describe('Verified Price on request motorcycle additions through Change Proposals (#267)', () => {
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

  describe('Refusal cases (explicit intent, evidence, coverage & price hygiene)', () => {
    it('rejects missing intent, empty offers alone, and reportless legacy price_on_request payloads', async () => {
      // 1. Empty offers without pricingMode
      const emptyOffersPayload = buildWheelieMixedProposalPayload('run-refuse-empty');
      emptyOffersPayload.items = [
        {
          clientItemId: 'add-scoopy-empty',
          entityType: 'motorcycle',
          action: 'add',
          brandName: 'Honda',
          modelName: 'Scoopy 110',
          proposedData: {
            brand: 'Honda',
            model: 'Scoopy 110',
            categoryId: SCOOTER_CAT_ID,
            offers: [],
          },
        } as any,
      ];
      emptyOffersPayload.reconciliationReport.entries = [
        emptyOffersPayload.reconciliationReport.entries[0],
        {
          ...emptyOffersPayload.reconciliationReport.entries[2],
          proposalItemRefs: ['add-scoopy-empty'],
        },
      ] as any;
      const res1 = await stageProposal(agentPost(emptyOffersPayload));
      expect(res1.status).toBe(400);

      // 2. Legacy reportless payload with pricingMode: 'price_on_request'
      const resLegacy = await stageProposal(
        agentPost({
          shopId: SHOP_ID,
          sourceUrl: WHEELIE_CATALOG_URL,
          agentRunId: 'run-refuse-legacy',
          items: [
            {
              entityType: 'motorcycle',
              action: 'add',
              brandName: 'Honda',
              modelName: 'Scoopy 110',
              proposedData: {
                categoryId: SCOOTER_CAT_ID,
                pricingMode: 'price_on_request',
                priceOnRequest: {
                  basis: 'quote_invitation',
                  quotePrompt: 'Contact us for quote',
                },
              },
            },
          ],
        })
      );
      expect(resLegacy.status).toBe(400);
      expect((await resLegacy.json()).error).toMatch(/Reconciliation Report/i);
    });

    it('rejects zero, negative, fabricated, placeholder, and contradictory prices alongside price_on_request', async () => {
      const makeSingleScoopy = (runId: string, proposedPatch: Record<string, unknown>) => {
        const base = buildWheelieMixedProposalPayload(runId);
        base.items = [
          {
            ...base.items[1],
            proposedData: {
              ...base.items[1].proposedData,
              ...proposedPatch,
            },
          } as any,
        ];
        base.reconciliationReport.entries = [
          base.reconciliationReport.entries[0],
          base.reconciliationReport.entries[2],
        ];
        return base;
      };

      // Contradictory numeric offer
      const resOffer = await stageProposal(
        agentPost(
          makeSingleScoopy('run-contradict-offer', {
            offers: [
              {
                offerType: 'monthly',
                amount: 1500000,
                currency: 'VND',
                billingBasis: 'per_calendar_month',
                durationUnit: 'calendar_month',
                minDuration: 1,
                maxDuration: null,
              },
            ],
          })
        )
      );
      expect(resOffer.status).toBe(400);

      // Zero daily price
      const resZero = await stageProposal(
        agentPost(makeSingleScoopy('run-zero-price', { rental_rate_per_day: 0 }))
      );
      expect(resZero.status).toBe(400);

      // Negative price
      const resNeg = await stageProposal(
        agentPost(makeSingleScoopy('run-neg-price', { dailyRate: -5 }))
      );
      expect(resNeg.status).toBe(400);

      // Placeholder string price
      const resPlaceholder = await stageProposal(
        agentPost(makeSingleScoopy('run-placeholder-price', { price: 'TBD' }))
      );
      expect(resPlaceholder.status).toBe(400);

      // Update action bundling non-pricing field with price_on_request is rejected (must be pricing-only per #268)
      const updatePayload = buildWheelieMixedProposalPayload('run-update-por');
      updatePayload.items = [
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
              quotePrompt: 'Contact us for quote',
            },
          },
        } as any,
      ];
      updatePayload.reconciliationReport.entries = [
        {
          ...updatePayload.reconciliationReport.entries[0],
          disposition: 'ready_change',
          proposalItemRefs: ['upd-pcx-por'],
          comparedAttributes: undefined,
        } as any,
      ];
      const resUpdate = await stageProposal(agentPost(updatePayload));
      expect(resUpdate.status).toBe(400);
    });

    it('rejects failed crawls, incomplete pricing checks, generic non-model-linked evidence, ambiguous matches, and conflicting evidence', async () => {
      const makeSingle = (
        runId: string,
        itemIndex: 1 | 2,
        entryIndex: 2 | 3,
        mutate: (payload: any) => void
      ) => {
        const payload = buildWheelieMixedProposalPayload(runId);
        payload.items = [payload.items[itemIndex]];
        payload.reconciliationReport.entries = [
          payload.reconciliationReport.entries[0],
          payload.reconciliationReport.entries[entryIndex],
        ];
        mutate(payload);
        return payload;
      };

      // 1. Failed crawl cannot qualify even for quote_invitation
      const resFailedCrawl = await stageProposal(
        agentPost(
          makeSingle('run-failed-crawl', 1, 2, (p) => {
            p.reconciliationReport.coverage.status = 'failed';
            p.reconciliationReport.coverage.discoveryComplete = false;
          })
        )
      );
      expect(resFailedCrawl.status).toBe(400);

      // 2. Partial crawl / incomplete check cannot qualify for complete_pricing_check
      const resPartialCheck = await stageProposal(
        agentPost(
          makeSingle('run-partial-check', 2, 3, (p) => {
            p.reconciliationReport.coverage.status = 'partial';
            p.reconciliationReport.coverage.discoveryComplete = false;
            p.reconciliationReport.coverage.pages[1].status = 'failed';
            p.reconciliationReport.coverage.pages[1].reason = 'HTTP 503 timeout';
          })
        )
      );
      expect(resPartialCheck.status).toBe(400);

      // 3. Generic shop-wide quote text without model link
      const resGeneric = await stageProposal(
        agentPost(
          makeSingle('run-generic-snippet', 1, 2, (p) => {
            p.reconciliationReport.entries[1].evidence = [
              {
                sourceUrl: WHEELIE_CATALOG_URL,
                kind: 'quote_invitation',
                snippet: 'Message our shop anytime for general rental rates.',
              },
            ];
          })
        )
      );
      expect(resGeneric.status).toBe(400);
      expect((await resGeneric.json()).error).toMatch(/model-linked/i);

      // 4. Conflicting numeric tariff in evidence observation
      const resConflictingObs = await stageProposal(
        agentPost(
          makeSingle('run-conflict-obs', 1, 2, (p) => {
            p.reconciliationReport.entries[1].evidence.push({
              sourceUrl: WHEELIE_PRICING_URL,
              kind: 'pricing_table',
              snippet: 'Honda Scoopy 110 — 150,000 VND/day found on table.',
              observation: { dailyRate: 150000 },
            });
          })
        )
      );
      expect(resConflictingObs.status).toBe(400);

      // 5. Ambiguous match flagged in evidence observation
      const resAmbiguous = await stageProposal(
        agentPost(
          makeSingle('run-ambiguous-obs', 1, 2, (p) => {
            p.reconciliationReport.entries[1].evidence[0].observation = {
              ambiguousMatch: true,
            };
          })
        )
      );
      expect(resAmbiguous.status).toBe(400);
    });
  });

  describe('Mixed staging, candidate lifecycle, rollback, approval, retry & rider verification', () => {
    it('stages mixed priced + on-request + monthly + unresolved items together, transitions candidates through rejection, failed apply + rollback, retry approval, and verifies rider display', async () => {
      const initialBikeCount = state.motorcycle_rentals.length;

      // Seed an existing open PRICE_UNVERIFIED candidate for Honda Scoopy 110 from a prior crawl
      const priorCandidateId = 'cccccccc-1111-4111-8111-111111111111';
      state.unresolved_candidates.push({
        id: priorCandidateId,
        shop_id: SHOP_ID,
        identity_key: 'honda::scoopy-110::any-single::base',
        brand_name: 'Honda',
        model_name: 'Scoopy 110',
        year: null,
        year_to: null,
        variant_label: null,
        state: 'open',
        flagged_for_review: false,
        current_issues: [{ code: 'PRICE_UNVERIFIED', detail: 'No rate posted on catalog card' }],
        latest_evidence: [],
        version: 1,
      });

      // 1. Stage Proposal #1 -> verify candidate moves open -> ready_for_proposal and ZERO public writes occur
      const stage1Res = await stageProposal(
        agentPost(buildWheelieMixedProposalPayload('wheelie-run-001', priorCandidateId))
      );
      expect(stage1Res.status).toBe(201);
      const stage1Body = await stage1Res.json();
      const proposal1Id = stage1Body.proposalId;
      expect(stage1Body.summaryCounts.add).toBe(4);
      expect(state.motorcycle_rentals).toHaveLength(initialBikeCount); // No public changes before approval!

      const scoopyCandAfterStage1 = state.unresolved_candidates.find(
        (c) => c.id === priorCandidateId
      );
      expect(scoopyCandAfterStage1?.state).toBe('ready_for_proposal');

      const leadCand = state.unresolved_candidates.find((c) => c.model_name === 'Lead 125');
      expect(leadCand?.state).toBe('open');

      // Readback via GET /api/agent/change-proposals/:id confirms linked ready_change + unresolved
      const readbackRes = await getAgentProposal(agentGet(proposal1Id), {
        params: Promise.resolve({ id: proposal1Id }),
      });
      expect(readbackRes.status).toBe(200);
      const readbackBody = await readbackRes.json();
      expect(readbackBody.entries.find((e: any) => e.entryKey === 'wheelie-scoopy-110').disposition).toBe(
        'ready_change'
      );
      expect(readbackBody.entries.find((e: any) => e.entryKey === 'wheelie-lead-unresolved').disposition).toBe(
        'unresolved'
      );

      // 2. Reject Proposal #1 -> candidate reverts ready_for_proposal -> open; no public writes
      const rejectRes = await rejectAgentProposal(
        agentReject(proposal1Id, {
          expectedVersion: 1,
          reason: 'Verify rejection reverts candidate cleanly before final approval.',
        }),
        { params: Promise.resolve({ id: proposal1Id }) }
      );
      expect(rejectRes.status).toBe(200);
      expect(
        state.unresolved_candidates.find((c) => c.id === priorCandidateId)?.state
      ).toBe('open');
      expect(state.motorcycle_rentals).toHaveLength(initialBikeCount);

      // 3. Stage Proposal #2 for approval + simulate failed persistence mid-apply -> verify rollback & candidate revert
      const stage2Res = await stageProposal(
        agentPost(buildWheelieMixedProposalPayload('wheelie-run-002', priorCandidateId))
      );
      expect(stage2Res.status).toBe(201);
      const stage2Body = await stage2Res.json();
      const proposal2Id = stage2Body.proposalId;
      expect(
        state.unresolved_candidates.find((c) => c.id === priorCandidateId)?.state
      ).toBe('ready_for_proposal');

      const proposal2Items = state.change_proposal_items.filter(
        (i) => i.proposal_id === proposal2Id
      );
      const allItemIds = proposal2Items.map((i) => i.id);

      // Inject a transient DB failure on the 4th motorcycle insert to verify full batch rollback
      const baseClient = createInMemorySupabaseClient(state);
      let insertCounter = 0;
      const failingClient = {
        ...baseClient,
        from: (table: keyof InMemoryReconciliationState) => {
          const builder = baseClient.from(table);
          if (table === 'motorcycle_rentals') {
            const origInsert = builder.insert.bind(builder);
            builder.insert = (payload: any) => {
              insertCounter += 1;
              if (insertCounter === 4) {
                return {
                  select: () => ({
                    single: async () => ({
                      data: null,
                      error: { message: 'Simulated transient DB failure on 4th add' },
                    }),
                  }),
                } as any;
              }
              return origInsert(payload);
            };
          }
          return builder;
        },
      };
      (getSupabaseAdmin as jest.Mock).mockReturnValue(failingClient);

      const failedApplyRes = await applyAdminProposal(
        adminApply(proposal2Id, {
          approvedItemIds: allItemIds,
          expectedVersion: 1,
        }),
        { params: Promise.resolve({ id: proposal2Id }) }
      );
      expect(failedApplyRes.status).toBe(500);

      // Incomplete adds rolled back cleanly: zero leaked motorcycles, offers, or tiers!
      expect(state.motorcycle_rentals).toHaveLength(initialBikeCount);
      expect(
        state.unresolved_candidates.find((c) => c.id === priorCandidateId)?.state
      ).toBe('open');
      const prop2AfterFail = state.change_proposals.find((p) => p.id === proposal2Id);
      expect(prop2AfterFail?.status).toBe('pending');
      expect(prop2AfterFail?.application_status).toBe('failed');

      // 4. Restore healthy DB client and RETRY apply on Proposal #2 -> succeeds once!
      (getSupabaseAdmin as jest.Mock).mockReturnValue(createInMemorySupabaseClient(state));
      const retryApplyRes = await applyAdminProposal(
        adminApply(proposal2Id, {
          approvedItemIds: allItemIds,
          expectedVersion: prop2AfterFail?.version ?? 2,
        }),
        { params: Promise.resolve({ id: proposal2Id }) }
      );
      expect(retryApplyRes.status).toBe(200);
      const retryBody = await retryApplyRes.json();
      expect(retryBody.appliedCount).toBe(4);
      expect(state.motorcycle_rentals).toHaveLength(initialBikeCount + 4);

      // Verify Scoopy 110 & Janus 125 published with NULL daily price and ZERO offers/extensions/tiers
      const scoopyBike = state.motorcycle_rentals.find((b) => b.model === 'Scoopy 110');
      const janusBike = state.motorcycle_rentals.find((b) => b.model === 'Janus 125');
      const nvxBike = state.motorcycle_rentals.find((b) => b.model === 'NVX 155');
      const airBladeBike = state.motorcycle_rentals.find((b) => b.model === 'Air Blade 125');

      const rentalOffers = state.rental_offers ?? [];
      expect(scoopyBike).toBeDefined();
      expect(scoopyBike.rental_rate_per_day).toBeNull();
      expect(scoopyBike.rental_rate_currency).toBeNull();
      expect(rentalOffers.filter((o) => o.motorcycle_id === scoopyBike.id)).toHaveLength(0);
      expect(state.rental_rate_tiers.filter((t) => t.motorcycle_id === scoopyBike.id)).toHaveLength(0);

      expect(janusBike).toBeDefined();
      expect(janusBike.rental_rate_per_day).toBeNull();
      expect(janusBike.rental_rate_currency).toBeNull();
      expect(rentalOffers.filter((o) => o.motorcycle_id === janusBike.id)).toHaveLength(0);
      expect(state.rental_rate_tiers.filter((t) => t.motorcycle_id === janusBike.id)).toHaveLength(0);

      // Verify monthly-only NVX 155 kept its monthly offer (not on-request!) with null daily projection
      expect(nvxBike).toBeDefined();
      expect(nvxBike.rental_rate_per_day).toBeNull();
      const nvxOffers = rentalOffers.filter((o) => o.motorcycle_id === nvxBike.id);
      expect(nvxOffers).toHaveLength(1);
      expect(nvxOffers[0].offer_type).toBe('monthly');

      // Verify priced Air Blade 125 has daily offer + daily projection
      expect(airBladeBike).toBeDefined();
      expect(airBladeBike.rental_rate_per_day).toBe(180000);

      // Verify Scoopy candidate reached resolved_applied with resolved_motorcycle_id, while unresolved Lead stays open & unpublished
      const scoopyCandResolved = state.unresolved_candidates.find(
        (c) => c.id === priorCandidateId
      );
      expect(scoopyCandResolved?.state).toBe('resolved_applied');
      expect(scoopyCandResolved?.resolved_motorcycle_id).toBe(scoopyBike.id);
      expect(state.motorcycle_rentals.find((b) => b.model === 'Lead 125')).toBeUndefined();
      expect(
        state.unresolved_candidates.find((c) => c.model_name === 'Lead 125')?.state
      ).toBe('open');

      // 5. Replaying apply on already-applied proposal is rejected and never duplicates bikes
      const appliedProp = state.change_proposals.find((p) => p.id === proposal2Id);
      const replayRes = await applyAdminProposal(
        adminApply(proposal2Id, {
          approvedItemIds: allItemIds,
          expectedVersion: appliedProp?.version ?? 3,
        }),
        { params: Promise.resolve({ id: proposal2Id }) }
      );
      expect([400, 409]).toContain(replayRes.status);
      expect(state.motorcycle_rentals).toHaveLength(initialBikeCount + 4);

      // 6. Rider-facing search, filtering, sorting & AI chat verification
      const hydratedScoopy = {
        ...scoopyBike,
        brands: { name: 'Honda' },
        categories: { name: 'Scooter' },
        rental_shops: {
          id: SHOP_ID,
          provider_name: 'Wheelie Saigon',
          slug: 'wheelie-saigon',
          cities: {
            name: 'Ho Chi Minh City',
            slug: 'ho-chi-minh-city',
            provinces: { name: 'Ho Chi Minh', countries: { name: 'Vietnam' } },
          },
        },
        rental_offers: [],
        rental_rate_tiers: [],
      };
      const hydratedNvx = {
        ...nvxBike,
        brands: { name: 'Yamaha' },
        categories: { name: 'Scooter' },
        rental_shops: hydratedScoopy.rental_shops,
        rental_offers: nvxOffers,
        rental_rate_tiers: [],
      };
      const hydratedAirBlade = {
        ...airBladeBike,
        brands: { name: 'Honda' },
        categories: { name: 'Scooter' },
        rental_shops: hydratedScoopy.rental_shops,
        rental_offers: rentalOffers.filter((o) => o.motorcycle_id === airBladeBike.id),
        rental_rate_tiers: state.rental_rate_tiers.filter(
          (t) => t.motorcycle_id === airBladeBike.id
        ),
      };

      // Headline & filter semantics
      expect(resolveListingHeadline(hydratedScoopy).headlineOffer).toBeNull();
      expect(matchesRentalOfferFilter(hydratedScoopy, { knownPriceOnly: true })).toBe(false);
      expect(matchesRentalOfferFilter(hydratedScoopy, { minPrice: 0, maxPrice: 500000 })).toBe(false);
      expect(matchesRentalOfferFilter(hydratedScoopy, {})).toBe(true);

      // Monthly-only NVX is NOT on-request: has known monthly headline & passes knownPriceOnly
      const nvxHeadline = resolveListingHeadline(hydratedNvx);
      expect(nvxHeadline.headlineOffer?.offerType).toBe('monthly');
      expect(nvxHeadline.unitLabel).toBe('/ calendar month');
      expect(matchesRentalOfferFilter(hydratedNvx, { knownPriceOnly: true })).toBe(true);

      // Sorting never treats Scoopy as $0/free: always sorts strictly last
      const sortedAsc = [hydratedScoopy, hydratedNvx, hydratedAirBlade].sort((a, b) =>
        compareMotorcyclesByPrice(a, b, 'asc')
      );
      expect(sortedAsc.map((b) => b.model)).toEqual(['Air Blade 125', 'NVX 155', 'Scoopy 110']);

      // AI Chat MCP list_motorcycles renders 'Price on request' (never free) for Scoopy and verbatim monthly rate for NVX
      (motorcycleService.getMotorcycles as jest.Mock).mockResolvedValue({
        motorcycles: [hydratedScoopy, hydratedNvx],
        total: 2,
      });
      const chatRes = (await executeTool('list_motorcycles', {})) as any;
      expect(chatRes.data.motorcycles[0].priceDisplay).toBe('Price on request');
      expect(chatRes.data.motorcycles[0].dailyRate).toBeNull();
      expect(chatRes.data.motorcycles[0].rentalOffers).toEqual([]);
      expect(chatRes.data.motorcycles[1].priceDisplay).toMatch(/2,500,000 VND per calendar month/);
      expect(chatRes.data.motorcycles[1].priceDisplay).not.toBe('Price on request');
    });
  });
});
