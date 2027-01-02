/**
 * @jest-environment node
 */

import {
  buildCandidateIdentityKey,
  NormalizedReconciliationEntry,
  planCandidateOperations,
  ReconciliationCoverage,
  ReconciliationScope,
} from '@/lib/reconciliation-report';

class TestValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TestValidationError';
  }
}

const SOURCE_URL = 'https://example-shop.com/fleet/';

const BRANCH_SCOPE: ReconciliationScope = {
  branch: 'Barcelona',
  catalogType: 'branch',
  services: ['daily_rental'],
  availabilityBasis: 'supplier_catalog_not_live_stock',
};

const OTHER_BRANCH_SCOPE: ReconciliationScope = {
  branch: 'Madrid',
  catalogType: 'branch',
  services: ['daily_rental'],
  availabilityBasis: 'supplier_catalog_not_live_stock',
};

const GLOBAL_SCOPE: ReconciliationScope = {
  branch: 'Global',
  catalogType: 'global_catalog',
  services: ['daily_rental'],
  availabilityBasis: 'supplier_catalog_not_live_stock',
};

const COMPLETE_COVERAGE: ReconciliationCoverage = {
  status: 'complete',
  discoveryComplete: true,
  limitations: [],
  pages: [
    {
      url: SOURCE_URL,
      role: 'catalog',
      required: true,
      status: 'processed',
      reason: null,
    },
  ],
};

function makeUnchangedEntry(
  overrides: Partial<NormalizedReconciliationEntry> = {}
): NormalizedReconciliationEntry {
  return {
    entryIndex: 0,
    entryKey: 'honda-pcx-125',
    brandName: 'Honda',
    modelName: 'PCX 125',
    year: null,
    yearTo: null,
    variantLabel: null,
    existingMotorcycleId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    candidateId: null,
    disposition: 'unchanged',
    proposalItemRefs: [],
    comparedAttributes: ['brand', 'model', 'rates'],
    issues: null,
    nextAction: null,
    reason: null,
    duplicateOfEntryKey: null,
    duplicateOfMotorcycleId: null,
    evidence: [
      {
        sourceUrl: SOURCE_URL,
        snippet: 'Honda PCX 125 35 EUR/day',
        kind: 'fleet_card',
        linkedUrl: null,
        observedAt: null,
        contentHash: null,
      },
    ],
    ...overrides,
  };
}

function makeCandidate(overrides: Record<string, any> = {}) {
  const brand = overrides.brand_name ?? 'BMW';
  const model = overrides.model_name ?? 'R 1250 GS';
  return {
    id: '11111111-1111-4111-8111-111111111111',
    shop_id: '53529565-40d9-41f5-98e4-d2ed1f1d7ffd',
    identity_key: buildCandidateIdentityKey({ brand, model }),
    brand_name: brand,
    model_name: model,
    year: null,
    year_to: null,
    variant_label: null,
    state: 'open',
    flagged_for_review: true,
    current_issues: [{ code: 'PRICE_UNVERIFIED', detail: 'No price found' }],
    next_action: 'Verify pricing',
    latest_evidence: [],
    originating_run_id: 'run-old-1',
    originating_proposal_id: 'prop-old-1',
    latest_run_id: 'run-old-1',
    latest_proposal_id: 'prop-old-1',
    linked_proposal_item_id: 'item-old-1',
    resolved_motorcycle_id: null,
    resolution_reason: null,
    version: 2,
    ...overrides,
  };
}

describe('planCandidateOperations — auto-close stale unresolved candidates (#298)', () => {
  it('auto-closes a stale open candidate in matching scope on a complete + discoveryComplete report', () => {
    const staleCand = makeCandidate();
    const result = planCandidateOperations({
      entries: [makeUnchangedEntry()],
      items: [],
      existingCandidates: [staleCand],
      coverage: COMPLETE_COVERAGE,
      sourceUrl: SOURCE_URL,
      validationErrorCtor: TestValidationError,
      scope: BRANCH_SCOPE,
      proposalScopesById: new Map([['prop-old-1', BRANCH_SCOPE]]),
      agentRunId: 'run-complete-42',
    });

    expect(result.remainingOpenOrPendingCount).toBe(0);
    expect(result.operations).toHaveLength(1);
    expect(result.operations[0]).toEqual(
      expect.objectContaining({
        mode: 'update',
        candidateId: staleCand.id,
        previousState: 'open',
        newState: 'excluded',
        flaggedForReview: false,
        clearLinkedItem: true,
        resolutionReason: 'Not re-detected by complete run run-complete-42',
        actorType: 'system',
        eventType: 'auto_superseded',
        reason: 'Not re-detected by complete run run-complete-42',
      })
    );
  });

  it('leaves stale open candidates untouched on partial, failed, or discoveryComplete=false coverage', () => {
    const staleCand = makeCandidate();
    const incompleteCoverages: ReconciliationCoverage[] = [
      { ...COMPLETE_COVERAGE, status: 'partial', discoveryComplete: true },
      { ...COMPLETE_COVERAGE, status: 'partial', discoveryComplete: false },
      { ...COMPLETE_COVERAGE, status: 'failed', discoveryComplete: false },
      { ...COMPLETE_COVERAGE, status: 'complete', discoveryComplete: false },
    ];

    for (const coverage of incompleteCoverages) {
      const result = planCandidateOperations({
        entries: [makeUnchangedEntry()],
        items: [],
        existingCandidates: [staleCand],
        coverage,
        sourceUrl: SOURCE_URL,
        validationErrorCtor: TestValidationError,
        scope: BRANCH_SCOPE,
        proposalScopesById: new Map([['prop-old-1', BRANCH_SCOPE]]),
        agentRunId: 'run-partial-1',
      });

      expect(result.operations).toHaveLength(0);
      expect(result.remainingOpenOrPendingCount).toBe(1);
    }
  });

  it('does not auto-close an open candidate re-referenced by candidateId, resolved_motorcycle_id, or identity_key', () => {
    const byCandidateId = makeCandidate({
      id: '11111111-1111-4111-8111-111111111111',
      brand_name: 'Ducati',
      model_name: 'Multistrada V4',
      identity_key: buildCandidateIdentityKey({ brand: 'Ducati', model: 'Multistrada V4' }),
    });
    const byResolvedBikeId = makeCandidate({
      id: '22222222-2222-4222-8222-222222222222',
      brand_name: 'Yamaha',
      model_name: 'Tenere 700 Old Label',
      identity_key: buildCandidateIdentityKey({ brand: 'Yamaha', model: 'Tenere 700 Old Label' }),
      resolved_motorcycle_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    });
    const byIdentityKey = makeCandidate({
      id: '33333333-3333-4333-8333-333333333333',
      brand_name: 'Honda',
      model_name: 'PCX 125',
      identity_key: buildCandidateIdentityKey({ brand: 'Honda', model: 'PCX 125' }),
    });
    const unreferencedStale = makeCandidate({
      id: '44444444-4444-4444-8444-444444444444',
      brand_name: 'Suzuki',
      model_name: 'V-Strom 650',
      identity_key: buildCandidateIdentityKey({ brand: 'Suzuki', model: 'V-Strom 650' }),
    });

    const result = planCandidateOperations({
      entries: [
        makeUnchangedEntry({
          entryIndex: 0,
          entryKey: 'honda-pcx-125',
          brandName: 'Honda',
          modelName: 'PCX 125',
          existingMotorcycleId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        }),
        makeUnchangedEntry({
          entryIndex: 1,
          entryKey: 'yamaha-tenere',
          brandName: 'Yamaha',
          modelName: 'Tenere 700',
          existingMotorcycleId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        }),
        {
          ...makeUnchangedEntry({
            entryIndex: 2,
            entryKey: 'ducati-multistrada',
            brandName: 'Ducati',
            modelName: 'Multistrada V4',
            existingMotorcycleId: null,
            candidateId: byCandidateId.id,
            disposition: 'unresolved',
            comparedAttributes: null,
            issues: [{ code: 'PRICE_UNVERIFIED', detail: 'Still missing price' }],
            nextAction: 'Contact shop',
          }),
        },
      ],
      items: [],
      existingCandidates: [byCandidateId, byResolvedBikeId, byIdentityKey, unreferencedStale],
      coverage: COMPLETE_COVERAGE,
      sourceUrl: SOURCE_URL,
      validationErrorCtor: TestValidationError,
      scope: BRANCH_SCOPE,
      proposalScopesById: new Map([['prop-old-1', BRANCH_SCOPE]]),
      agentRunId: 'run-complete-ref-check',
    });

    const autoSupersededOps = result.operations.filter((op) => op.eventType === 'auto_superseded');
    expect(autoSupersededOps).toHaveLength(1);
    expect(autoSupersededOps[0].candidateId).toBe(unreferencedStale.id);

    // byCandidateId received candidate_observed and stays open; byResolvedBikeId and byIdentityKey stay open untouched
    const observedOp = result.operations.find((op) => op.candidateId === byCandidateId.id);
    expect(observedOp?.eventType).toBe('candidate_observed');
    expect(observedOp?.newState).toBe('open');
    expect(result.operations.find((op) => op.candidateId === byResolvedBikeId.id)).toBeUndefined();
    expect(result.operations.find((op) => op.candidateId === byIdentityKey.id)).toBeUndefined();
    expect(result.remainingOpenOrPendingCount).toBe(3);
  });

  it('never touches dismissed, excluded, or resolved_applied candidates', () => {
    const dismissedCand = makeCandidate({
      id: '11111111-1111-4111-8111-111111111111',
      state: 'dismissed',
      resolution_reason: 'Admin dismissed',
    });
    const excludedCand = makeCandidate({
      id: '22222222-2222-4222-8222-222222222222',
      brand_name: 'Vespa',
      model_name: 'Primavera 50',
      identity_key: buildCandidateIdentityKey({ brand: 'Vespa', model: 'Primavera 50' }),
      state: 'excluded',
      resolution_reason: '50cc excluded by admin',
    });
    const resolvedCand = makeCandidate({
      id: '33333333-3333-4333-8333-333333333333',
      brand_name: 'Kawasaki',
      model_name: 'Z650',
      identity_key: buildCandidateIdentityKey({ brand: 'Kawasaki', model: 'Z650' }),
      state: 'resolved_applied',
      resolved_motorcycle_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    });

    const result = planCandidateOperations({
      entries: [makeUnchangedEntry()],
      items: [],
      existingCandidates: [dismissedCand, excludedCand, resolvedCand],
      coverage: COMPLETE_COVERAGE,
      sourceUrl: SOURCE_URL,
      validationErrorCtor: TestValidationError,
      scope: BRANCH_SCOPE,
      proposalScopesById: new Map([['prop-old-1', BRANCH_SCOPE]]),
      agentRunId: 'run-complete-terminal',
    });

    expect(result.operations).toHaveLength(0);
    expect(result.remainingOpenOrPendingCount).toBe(0);
  });

  it('never touches ready_for_proposal candidates belonging to a different non-superseded pending proposal', () => {
    const otherPendingCand = makeCandidate({
      id: '11111111-1111-4111-8111-111111111111',
      state: 'ready_for_proposal',
      latest_proposal_id: 'prop-madrid-pending',
      linked_proposal_item_id: 'item-madrid-1',
    });

    const result = planCandidateOperations({
      entries: [makeUnchangedEntry()],
      items: [],
      existingCandidates: [otherPendingCand],
      coverage: COMPLETE_COVERAGE,
      sourceUrl: SOURCE_URL,
      validationErrorCtor: TestValidationError,
      scope: BRANCH_SCOPE,
      proposalScopesById: new Map([['prop-madrid-pending', OTHER_BRANCH_SCOPE]]),
      agentRunId: 'run-barcelona-complete',
    });

    expect(result.operations).toHaveLength(0);
    expect(result.remainingOpenOrPendingCount).toBe(1);
  });

  it('respects scope matching rules: other-scope, uncomparable scope, and null latest_proposal_id', () => {
    const otherScopeCand = makeCandidate({
      id: '11111111-1111-4111-8111-111111111111',
      brand_name: 'BMW',
      model_name: 'F 750 GS',
      identity_key: buildCandidateIdentityKey({ brand: 'BMW', model: 'F 750 GS' }),
      latest_proposal_id: 'prop-madrid-1',
    });
    const uncomparableCand = makeCandidate({
      id: '22222222-2222-4222-8222-222222222222',
      brand_name: 'KTM',
      model_name: '390 Adventure',
      identity_key: buildCandidateIdentityKey({ brand: 'KTM', model: '390 Adventure' }),
      latest_proposal_id: 'prop-missing-report',
    });
    const nullProposalCand = makeCandidate({
      id: '33333333-3333-4333-8333-333333333333',
      brand_name: 'Triumph',
      model_name: 'Tiger 900',
      identity_key: buildCandidateIdentityKey({ brand: 'Triumph', model: 'Tiger 900' }),
      latest_proposal_id: null,
    });

    const scopeMap = new Map([['prop-madrid-1', OTHER_BRANCH_SCOPE]]);

    // Branch-scoped complete run leaves all three untouched (other branch, missing scope, null latest_proposal_id)
    const branchRun = planCandidateOperations({
      entries: [makeUnchangedEntry()],
      items: [],
      existingCandidates: [otherScopeCand, uncomparableCand, nullProposalCand],
      coverage: COMPLETE_COVERAGE,
      sourceUrl: SOURCE_URL,
      validationErrorCtor: TestValidationError,
      scope: BRANCH_SCOPE,
      proposalScopesById: scopeMap,
      agentRunId: 'run-branch-complete',
    });
    expect(branchRun.operations).toHaveLength(0);
    expect(branchRun.remainingOpenOrPendingCount).toBe(3);

    // Global-catalog complete run auto-closes ONLY the null latest_proposal_id candidate;
    // leaves other-branch and uncomparable-scope candidates untouched
    const globalRun = planCandidateOperations({
      entries: [makeUnchangedEntry()],
      items: [],
      existingCandidates: [otherScopeCand, uncomparableCand, nullProposalCand],
      coverage: COMPLETE_COVERAGE,
      sourceUrl: SOURCE_URL,
      validationErrorCtor: TestValidationError,
      scope: GLOBAL_SCOPE,
      proposalScopesById: scopeMap,
      agentRunId: 'run-global-complete',
    });
    expect(globalRun.operations).toHaveLength(1);
    expect(globalRun.operations[0].candidateId).toBe(nullProposalCand.id);
    expect(globalRun.operations[0].newState).toBe('excluded');
    expect(globalRun.operations[0].eventType).toBe('auto_superseded');
    expect(globalRun.remainingOpenOrPendingCount).toBe(2);
  });

  it('is idempotent on replay: already-closed (excluded) rows emit no new operation or event', () => {
    const alreadyAutoClosed = makeCandidate({
      state: 'excluded',
      flagged_for_review: false,
      linked_proposal_item_id: null,
      resolution_reason: 'Not re-detected by complete run run-complete-42',
      version: 3,
    });

    const result = planCandidateOperations({
      entries: [makeUnchangedEntry()],
      items: [],
      existingCandidates: [alreadyAutoClosed],
      coverage: COMPLETE_COVERAGE,
      sourceUrl: SOURCE_URL,
      validationErrorCtor: TestValidationError,
      scope: BRANCH_SCOPE,
      proposalScopesById: new Map([['prop-old-1', BRANCH_SCOPE]]),
      agentRunId: 'run-complete-43',
    });

    expect(result.operations).toHaveLength(0);
    expect(result.remainingOpenOrPendingCount).toBe(0);
  });
});
