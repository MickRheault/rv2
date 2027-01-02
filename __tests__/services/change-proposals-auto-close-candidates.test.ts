/**
 * @jest-environment node
 */

import {
  ChangeProposalService,
  computeShopProposalReconciliationStatus,
} from '@/services/change-proposals';
import { TaskSchedulerService } from '@/services/task-scheduler';
import { buildCandidateIdentityKey } from '@/lib/reconciliation-report';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import {
  createInMemorySupabaseClient,
  createRideOnSeedState,
  InMemoryReconciliationState,
} from '../helpers/in-memory-reconciliation-db';

jest.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: jest.fn(),
}));

const RIDE_ON_SHOP_ID = '53529565-40d9-41f5-98e4-d2ed1f1d7ffd';
const RIDE_ON_PCX_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SOURCE_URL = 'https://rideon.es/flota/';

const BARCELONA_SCOPE = {
  branch: 'Barcelona',
  catalogType: 'branch' as const,
  services: ['daily_rental'],
  availabilityBasis: 'supplier_catalog_not_live_stock' as const,
};

const MADRID_SCOPE = {
  branch: 'Madrid',
  catalogType: 'branch' as const,
  services: ['daily_rental'],
  availabilityBasis: 'supplier_catalog_not_live_stock' as const,
};

const GLOBAL_SCOPE = {
  branch: 'Global',
  catalogType: 'global_catalog' as const,
  services: ['daily_rental'],
  availabilityBasis: 'supplier_catalog_not_live_stock' as const,
};

function buildCleanReportInput(options: {
  agentRunId: string;
  scope?: typeof BARCELONA_SCOPE | typeof MADRID_SCOPE | typeof GLOBAL_SCOPE;
  coverageStatus?: 'complete' | 'partial' | 'failed';
  discoveryComplete?: boolean;
  extraEntries?: any[];
}) {
  const coverageStatus = options.coverageStatus ?? 'complete';
  const discoveryComplete = options.discoveryComplete ?? (coverageStatus === 'complete');
  return {
    shopId: RIDE_ON_SHOP_ID,
    sourceUrl: SOURCE_URL,
    agentRunId: options.agentRunId,
    items: [],
    reconciliationReport: {
      schemaVersion: 1,
      scope: options.scope ?? BARCELONA_SCOPE,
      coverage: {
        status: coverageStatus,
        discoveryComplete,
        limitations: coverageStatus === 'complete' ? [] : ['Partial crawl'],
        pages: [
          {
            url: SOURCE_URL,
            role: 'catalog',
            status: 'processed',
          },
        ],
      },
      entries: [
        {
          entryKey: 'honda-pcx-125',
          brand: 'Honda',
          model: 'PCX 125',
          existingMotorcycleId: RIDE_ON_PCX_ID,
          disposition: 'unchanged',
          proposalItemRefs: [],
          comparedAttributes: ['brand', 'model', 'rates'],
          evidence: [
            {
              sourceUrl: SOURCE_URL,
              snippet: 'Honda PCX 125 — 35 EUR/day',
              kind: 'fleet_card',
            },
          ],
        },
        ...(options.extraEntries ?? []),
      ],
    },
  };
}

function seedHistoricalProposalWithReport(
  state: InMemoryReconciliationState,
  params: {
    proposalId: string;
    agentRunId: string;
    status: string;
    scope: Record<string, any>;
  }
) {
  const now = '2026-10-01T00:00:00.000Z';
  state.change_proposals.push({
    id: params.proposalId,
    shop_id: RIDE_ON_SHOP_ID,
    agent_run_id: params.agentRunId,
    source_url: SOURCE_URL,
    raw_snapshot: {},
    status: params.status,
    coverage_status: 'partial',
    reconciliation_status: 'unresolved',
    application_status: 'not_applicable',
    payload_digest: `sha256:${params.proposalId}`,
    summary_counts: { add: 0, update: 0, delist: 0, unchanged: 1, unresolved: 1, excluded: 0, duplicate: 0 },
    notes: null,
    reviewed_by: null,
    reviewed_at: null,
    applied_at: null,
    version: 1,
    created_at: now,
    updated_at: now,
  });
  state.reconciliation_reports.push({
    id: `rep-${params.proposalId}`,
    proposal_id: params.proposalId,
    shop_id: RIDE_ON_SHOP_ID,
    agent_run_id: params.agentRunId,
    schema_version: 1,
    report_version: 1,
    report_digest: `sha256:rep-${params.proposalId}`,
    scope: params.scope,
    coverage: { status: 'partial', discoveryComplete: false, limitations: [], pages: [] },
    server_counts: { unresolvedModels: 1 },
    raw_report: {},
    created_at: now,
  });
}

function seedCandidate(
  state: InMemoryReconciliationState,
  overrides: Record<string, any> & { id: string; brand_name: string; model_name: string }
) {
  const now = '2026-10-01T00:00:00.000Z';
  state.unresolved_candidates.push({
    shop_id: RIDE_ON_SHOP_ID,
    identity_key: buildCandidateIdentityKey({
      brand: overrides.brand_name,
      model: overrides.model_name,
      year: overrides.year ?? null,
      yearTo: overrides.year_to ?? null,
      variantLabel: overrides.variant_label ?? null,
    }),
    year: null,
    year_to: null,
    variant_label: null,
    source_identity: {},
    state: 'open',
    flagged_for_review: false,
    current_issues: [{ code: 'PRICE_UNVERIFIED', detail: 'Missing tariff' }],
    next_action: 'Verify price',
    latest_evidence: [{ sourceUrl: SOURCE_URL, snippet: overrides.model_name, kind: 'fleet_card' }],
    originating_run_id: 'old-run-1',
    originating_proposal_id: null,
    latest_run_id: 'old-run-1',
    latest_proposal_id: null,
    linked_proposal_item_id: null,
    resolved_motorcycle_id: null,
    resolution_reason: null,
    version: 1,
    created_at: now,
    updated_at: now,
    ...overrides,
  });
}

describe('ChangeProposalService auto-close stale unresolved candidates (#298)', () => {
  let state: InMemoryReconciliationState;

  beforeEach(() => {
    jest.clearAllMocks();
    state = createRideOnSeedState();
    (getSupabaseAdmin as jest.Mock).mockReturnValue(createInMemorySupabaseClient(state));
  });

  it('auto-closes 13 stale open candidates across 3 earlier runs, reaches reconciliationStatus=complete, records system audit events, is idempotent on replay, and reflects closed state in tasks & proposals readback', async () => {
    const priorProposals = [
      { id: '10000000-0000-4000-8000-000000000001', runId: 'hist-run-1', status: 'superseded' },
      { id: '10000000-0000-4000-8000-000000000002', runId: 'hist-run-2', status: 'rejected' },
      { id: '10000000-0000-4000-8000-000000000003', runId: 'hist-run-3', status: 'pending' },
    ];
    for (const p of priorProposals) {
      seedHistoricalProposalWithReport(state, {
        proposalId: p.id,
        agentRunId: p.runId,
        status: p.status,
        scope: BARCELONA_SCOPE,
      });
    }

    // Seed 13 stale open candidates across the 3 runs (including some with flagged_for_review=true and a ready_for_proposal item on the superseded pending proposal)
    for (let i = 1; i <= 13; i++) {
      const sourceProp = i === 13 ? priorProposals[2] : priorProposals[(i - 1) % 3];
      seedCandidate(state, {
        id: `20000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        brand_name: 'BMW',
        model_name: `Stale Model ${i}`,
        state: i === 13 ? 'ready_for_proposal' : 'open',
        flagged_for_review: i % 2 === 0,
        originating_run_id: sourceProp.runId,
        originating_proposal_id: sourceProp.id,
        latest_run_id: sourceProp.runId,
        latest_proposal_id: sourceProp.id,
        linked_proposal_item_id:
          i === 13 ? '30000000-0000-4000-8000-000000000013' : null,
        version: 1,
      });
    }

    // Also seed terminal rows (admin dismissed, admin excluded, resolved_applied) that MUST remain untouched
    seedCandidate(state, {
      id: '20000000-0000-4000-8000-000000000101',
      brand_name: 'Vespa',
      model_name: 'Dismissed Bike',
      state: 'dismissed',
      latest_proposal_id: priorProposals[0].id,
      resolution_reason: 'Admin dismissed manually',
      version: 4,
    });
    seedCandidate(state, {
      id: '20000000-0000-4000-8000-000000000102',
      brand_name: 'Vespa',
      model_name: 'Admin Excluded Bike',
      state: 'excluded',
      latest_proposal_id: priorProposals[0].id,
      resolution_reason: 'Admin excluded 50cc',
      version: 5,
    });
    seedCandidate(state, {
      id: '20000000-0000-4000-8000-000000000103',
      brand_name: 'Honda',
      model_name: 'Resolved Bike',
      state: 'resolved_applied',
      latest_proposal_id: priorProposals[0].id,
      resolved_motorcycle_id: RIDE_ON_PCX_ID,
      version: 6,
    });

    const input = buildCleanReportInput({ agentRunId: 'run-complete-298' });
    const staged = await ChangeProposalService.stageProposalWithReconciliationReport(input);

    expect(staged.replayed).toBe(false);
    expect(staged.reconciliationStatus).toBe('complete');
    expect(staged.coverageStatus).toBe('complete');
    expect(staged.summaryCounts.unresolved).toBe(0);
    expect(staged.proposalStatus).toBe('acknowledged');

    // Prior pending same-scope proposal was superseded
    expect(
      state.change_proposals.find((p) => p.id === priorProposals[2].id)?.status
    ).toBe('superseded');

    const expectedReason = 'Not re-detected by complete run run-complete-298';
    for (let i = 1; i <= 13; i++) {
      const candId = `20000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      const row = state.unresolved_candidates.find((c) => c.id === candId)!;
      expect(row.state).toBe('excluded');
      expect(row.resolution_reason).toBe(expectedReason);
      expect(row.linked_proposal_item_id).toBeNull();
      expect(row.flagged_for_review).toBe(false);
      // Row 13 was ready_for_proposal on superseded pending proposal: bumped once on proposal_superseded, once on auto_superseded
      expect(row.version).toBe(i === 13 ? 3 : 2);

      const autoEvents = state.unresolved_candidate_events.filter(
        (e) => e.candidate_id === candId && e.event_type === 'auto_superseded'
      );
      expect(autoEvents).toHaveLength(1);
      expect(autoEvents[0]).toEqual(
        expect.objectContaining({
          actor_type: 'system',
          agent_run_id: 'run-complete-298',
          proposal_id: staged.proposalId,
          previous_state: 'open',
          new_state: 'excluded',
          reason: expectedReason,
        })
      );
    }

    // Terminal rows completely untouched (same state, resolution_reason, version, zero new events)
    for (const [id, stateVal, reason, version] of [
      ['20000000-0000-4000-8000-000000000101', 'dismissed', 'Admin dismissed manually', 4],
      ['20000000-0000-4000-8000-000000000102', 'excluded', 'Admin excluded 50cc', 5],
      ['20000000-0000-4000-8000-000000000103', 'resolved_applied', null, 6],
    ] as const) {
      const row = state.unresolved_candidates.find((c) => c.id === id)!;
      expect(row.state).toBe(stateVal);
      expect(row.resolution_reason).toBe(reason);
      expect(row.version).toBe(version);
      expect(state.unresolved_candidate_events.filter((e) => e.candidate_id === id)).toHaveLength(0);
    }

    // Exact replay (same agentRunId) is idempotent: no second event, no version bump
    const eventCountAfterFirst = state.unresolved_candidate_events.length;
    const replay = await ChangeProposalService.stageProposalWithReconciliationReport(input);
    expect(replay.replayed).toBe(true);
    expect(replay.proposalId).toBe(staged.proposalId);
    expect(state.unresolved_candidate_events).toHaveLength(eventCountAfterFirst);

    // Subsequent identical complete run (new agentRunId) is also idempotent on already-closed rows
    const secondRun = await ChangeProposalService.stageProposalWithReconciliationReport(
      buildCleanReportInput({ agentRunId: 'run-complete-298-second' })
    );
    expect(secondRun.replayed).toBe(false);
    expect(secondRun.reconciliationStatus).toBe('complete');
    expect(state.unresolved_candidate_events).toHaveLength(eventCountAfterFirst);
    expect(
      state.unresolved_candidates.find((c) => c.id === '20000000-0000-4000-8000-000000000001')
        ?.version
    ).toBe(2);

    // GET /api/agent/tasks?shopId=... readback shows closed ('excluded') state & resolutionReason
    const dueTasks = await TaskSchedulerService.getDueTasks({ shopId: RIDE_ON_SHOP_ID });
    expect(dueTasks).toHaveLength(1);
    const taskCand1 = dueTasks[0].unresolvedCandidates.items.find(
      (c) => c.candidateId === '20000000-0000-4000-8000-000000000001'
    );
    expect(taskCand1?.state).toBe('excluded');
    expect(taskCand1?.resolutionReason).toBe(expectedReason);

    // Proposal list badge readback shows reconciliationStatus = 'complete'
    const proposalsList = await ChangeProposalService.getProposals({
      shopId: RIDE_ON_SHOP_ID,
    });
    const stagedInList = proposalsList.proposals.find((p: any) => p.id === staged.proposalId);
    expect(stagedInList?.reconciliationStatus).toBe('complete');
  });

  it('keeps re-referenced open candidates open (not auto-closed) when a complete report references them', async () => {
    const oldPropId = '10000000-0000-4000-8000-000000000040';
    seedHistoricalProposalWithReport(state, {
      proposalId: oldPropId,
      agentRunId: 'hist-run-reref',
      status: 'rejected',
      scope: BARCELONA_SCOPE,
    });
    const stillUnresolvedId = '20000000-0000-4000-8000-000000000501';
    const staleAbsentId = '20000000-0000-4000-8000-000000000502';
    seedCandidate(state, {
      id: stillUnresolvedId,
      brand_name: 'Ducati',
      model_name: 'DesertX',
      state: 'open',
      latest_proposal_id: oldPropId,
      version: 1,
    });
    seedCandidate(state, {
      id: staleAbsentId,
      brand_name: 'Kawasaki',
      model_name: 'Versys 650',
      state: 'open',
      latest_proposal_id: oldPropId,
      version: 1,
    });

    const staged = await ChangeProposalService.stageProposalWithReconciliationReport(
      buildCleanReportInput({
        agentRunId: 'run-complete-reref',
        extraEntries: [
          {
            entryKey: 'ducati-desertx',
            brand: 'Ducati',
            model: 'DesertX',
            existingMotorcycleId: null,
            candidateId: stillUnresolvedId,
            disposition: 'unresolved',
            proposalItemRefs: [],
            issues: [{ code: 'PRICE_UNVERIFIED', detail: 'Still no tariff' }],
            nextAction: 'Contact shop',
            evidence: [{ sourceUrl: SOURCE_URL, snippet: 'Ducati DesertX', kind: 'fleet_card' }],
          },
        ],
      })
    );

    expect(staged.reconciliationStatus).toBe('unresolved');
    const keptRow = state.unresolved_candidates.find((c) => c.id === stillUnresolvedId)!;
    expect(keptRow.state).toBe('open');
    expect(keptRow.resolution_reason).toBeNull();
    const closedRow = state.unresolved_candidates.find((c) => c.id === staleAbsentId)!;
    expect(closedRow.state).toBe('excluded');
    expect(closedRow.resolution_reason).toBe('Not re-detected by complete run run-complete-reref');
  });

  it('leaves every existing candidate untouched on partial or incomplete coverage', async () => {
    const oldPropId = '10000000-0000-4000-8000-000000000010';
    seedHistoricalProposalWithReport(state, {
      proposalId: oldPropId,
      agentRunId: 'hist-run-partial-base',
      status: 'rejected',
      scope: BARCELONA_SCOPE,
    });
    seedCandidate(state, {
      id: '20000000-0000-4000-8000-000000000201',
      brand_name: 'BMW',
      model_name: 'R 1250 GS',
      state: 'open',
      latest_proposal_id: oldPropId,
      version: 2,
    });

    const partialResult = await ChangeProposalService.stageProposalWithReconciliationReport(
      buildCleanReportInput({
        agentRunId: 'run-partial-298',
        coverageStatus: 'partial',
        discoveryComplete: false,
      })
    );

    expect(partialResult.reconciliationStatus).toBe('unresolved');
    const cand = state.unresolved_candidates[0];
    expect(cand.state).toBe('open');
    expect(cand.version).toBe(2);
    expect(cand.resolution_reason).toBeNull();
    expect(state.unresolved_candidate_events).toHaveLength(0);
  });

  it('preserves candidates tied to a different non-superseded pending branch proposal and enforces global_catalog for null latest_proposal_id', async () => {
    const madridPropId = '10000000-0000-4000-8000-000000000020';
    seedHistoricalProposalWithReport(state, {
      proposalId: madridPropId,
      agentRunId: 'madrid-run-1',
      status: 'pending',
      scope: MADRID_SCOPE,
    });
    seedCandidate(state, {
      id: '20000000-0000-4000-8000-000000000301',
      brand_name: 'Ducati',
      model_name: 'Scrambler 800',
      state: 'ready_for_proposal',
      latest_proposal_id: madridPropId,
      linked_proposal_item_id: '30000000-0000-4000-8000-000000000301',
      version: 2,
    });
    seedCandidate(state, {
      id: '20000000-0000-4000-8000-000000000302',
      brand_name: 'Triumph',
      model_name: 'Bonneville T120',
      state: 'open',
      latest_proposal_id: null,
      version: 1,
    });

    // Barcelona branch complete run: neither Madrid ready_for_proposal nor null-proposal candidate is closed
    await ChangeProposalService.stageProposalWithReconciliationReport(
      buildCleanReportInput({
        agentRunId: 'barcelona-complete-1',
        scope: BARCELONA_SCOPE,
      })
    );

    expect(state.change_proposals.find((p) => p.id === madridPropId)?.status).toBe('pending');
    const madridCand = state.unresolved_candidates.find(
      (c) => c.id === '20000000-0000-4000-8000-000000000301'
    )!;
    expect(madridCand.state).toBe('ready_for_proposal');
    expect(madridCand.version).toBe(2);

    const nullPropCand = state.unresolved_candidates.find(
      (c) => c.id === '20000000-0000-4000-8000-000000000302'
    )!;
    expect(nullPropCand.state).toBe('open');
    expect(nullPropCand.version).toBe(1);

    // Global catalog complete run: auto-closes the null-proposal candidate, STILL leaves Madrid ready_for_proposal untouched
    await ChangeProposalService.stageProposalWithReconciliationReport(
      buildCleanReportInput({
        agentRunId: 'global-complete-1',
        scope: GLOBAL_SCOPE,
      })
    );

    expect(madridCand.state).toBe('ready_for_proposal');
    expect(madridCand.version).toBe(2);
    expect(nullPropCand.state).toBe('excluded');
    expect(nullPropCand.resolution_reason).toBe('Not re-detected by complete run global-complete-1');
    expect(nullPropCand.version).toBe(2);
  });

  it('computeShopProposalReconciliationStatus ignores candidates auto-closed by an earlier complete run', async () => {
    const oldPropId = '10000000-0000-4000-8000-000000000030';
    seedHistoricalProposalWithReport(state, {
      proposalId: oldPropId,
      agentRunId: 'hist-run-reg',
      status: 'rejected',
      scope: BARCELONA_SCOPE,
    });
    seedCandidate(state, {
      id: '20000000-0000-4000-8000-000000000401',
      brand_name: 'Suzuki',
      model_name: 'SV650',
      state: 'open',
      latest_proposal_id: oldPropId,
      version: 1,
    });

    const staged = await ChangeProposalService.stageProposalWithReconciliationReport(
      buildCleanReportInput({ agentRunId: 'run-complete-reg' })
    );
    expect(staged.reconciliationStatus).toBe('complete');

    const supabase = createInMemorySupabaseClient(state);
    const proposalRow = state.change_proposals.find((p) => p.id === staged.proposalId)!;
    const recomputed = await computeShopProposalReconciliationStatus(supabase, proposalRow);
    expect(recomputed).toBe('complete');
  });
});
