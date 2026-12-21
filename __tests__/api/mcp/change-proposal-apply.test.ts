/** @jest-environment node */

import { z } from 'zod';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import {
  ChangeProposalService,
  ProposalVersionConflictError,
  StaleCategoryStateError,
  StaleConditionStateError,
  StaleMotorcycleStateError,
} from '@/services/change-proposals';
import { purgePublicCache } from '@/lib/cache/purgePublicCache';

type RegisteredTool = {
  config: {
    title?: string;
    description?: string;
    inputSchema?: Record<string, z.ZodTypeAny>;
  };
  handler: (params: any, extra: any) => Promise<any>;
};

jest.mock('mcp-handler', () => {
  const tools = new Map<string, RegisteredTool>();
  let verifyTokenFn:
    | ((req: Request, bearerToken?: string) => Promise<AuthInfo | undefined>)
    | null = null;

  return {
    __mockTools: tools,
    __getVerifyToken: () => verifyTokenFn,
    createMcpHandler: jest.fn((initializeServer: (server: any) => void) => {
      const mockServer = {
        registerTool: (
          name: string,
          config: RegisteredTool['config'],
          handler: RegisteredTool['handler']
        ) => {
          tools.set(name, { config, handler });
        },
      };
      initializeServer(mockServer);
      return jest.fn();
    }),
    withMcpAuth: jest.fn((baseHandler: any, verifyToken: any) => {
      verifyTokenFn = verifyToken;
      return baseHandler;
    }),
  };
});

jest.mock('@/lib/cache/purgePublicCache', () => ({
  purgePublicCache: jest.fn(),
}));

// Import route after mocks are registered so tools and verifyToken are captured.
import * as mcpHandlerMock from 'mcp-handler';
import '@/app/api/mcp/[transport]/route';
import {
  applyChangeProposalViaMcp,
  applyChangeProposalsBatchViaMcp,
  DEFAULT_MCP_APPLY_NOTES,
  MAX_MCP_BATCH_PROPOSALS,
} from '@/lib/mcp/change-proposal-apply';

const registeredTools: Map<string, RegisteredTool> = (mcpHandlerMock as any).__mockTools;
const getCapturedVerifyToken = ():
  | ((req: Request, bearerToken?: string) => Promise<AuthInfo | undefined>)
  | null => (mcpHandlerMock as any).__getVerifyToken();

const PROPOSAL_1 = '11111111-1111-4111-8111-111111111111';
const PROPOSAL_2 = '22222222-2222-4222-8222-222222222222';
const PROPOSAL_3 = '33333333-3333-4333-8333-333333333333';
const PROPOSAL_4 = '44444444-4444-4444-8444-444444444444';
const SHOP_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SHOP_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ITEM_1 = '10000000-0000-4000-8000-000000000001';
const ITEM_2 = '10000000-0000-4000-8000-000000000002';
const ITEM_3 = '10000000-0000-4000-8000-000000000003';
const ITEM_4 = '10000000-0000-4000-8000-000000000004';
const ITEM_UNCHANGED = '10000000-0000-4000-8000-000000000099';

const ADMIN_AUTH: AuthInfo = {
  token: 'test-admin-key',
  scopes: ['read', 'write'],
  clientId: 'admin',
  extra: { accessLevel: 'admin' },
};

const PUBLIC_AUTH: AuthInfo = {
  token: 'test-read-key',
  scopes: ['read'],
  clientId: 'public',
  extra: { accessLevel: 'public' },
};

function makeProposalDetail(overrides: {
  proposalId?: string;
  shopId?: string;
  status?: string;
  application_status?: string;
  coverage_status?: string;
  reconciliation_status?: string;
  version?: number;
  items?: Array<{
    id: string;
    entity_type?: string;
    action: 'add' | 'update' | 'delist' | 'unchanged';
    status?: string;
    entity_id?: string | null;
  }>;
  report?: any;
  entries?: any[];
  entriesPagination?: {
    total: number;
    limit: number;
    offset: number;
    hasMore: boolean;
    nextOffset: number | null;
  } | null;
  candidates?: any[];
} = {}) {
  const proposalId = overrides.proposalId ?? PROPOSAL_1;
  const shopId = overrides.shopId ?? SHOP_1;
  const items = (
    overrides.items ?? [
      { id: ITEM_1, entity_type: 'motorcycle', action: 'add', status: 'pending', entity_id: null },
      { id: ITEM_2, entity_type: 'motorcycle', action: 'update', status: 'pending', entity_id: SHOP_1 },
    ]
  ).map((it) => ({
    entity_type: 'motorcycle',
    status: 'pending',
    entity_id: null,
    ...it,
  }));

  const entries = overrides.entries ?? [
    {
      id: 'entry-1',
      entryIndex: 0,
      entryKey: 'honda-crf300l',
      brand: 'Honda',
      model: 'CRF300L',
      disposition: 'ready_change',
    },
    {
      id: 'entry-2',
      entryIndex: 1,
      entryKey: 'yamaha-nmax',
      brand: 'Yamaha',
      model: 'NMAX 155',
      disposition: 'unchanged',
    },
  ];

  const report =
    overrides.report !== undefined
      ? overrides.report
      : {
          id: `report-${proposalId}`,
          proposalId,
          shopId,
          coverage: {
            status: overrides.coverage_status ?? 'complete',
            discoveryComplete: true,
            limitations: [],
            pages: [],
          },
          serverCounts: {
            unresolvedModels: entries.filter((e) => e.disposition === 'unresolved').length,
            excludedModels: entries.filter((e) => e.disposition === 'excluded').length,
          },
        };

  return {
    proposal: {
      id: proposalId,
      shop_id: shopId,
      status: overrides.status ?? 'pending',
      application_status: overrides.application_status ?? 'pending',
      coverage_status: overrides.coverage_status ?? 'complete',
      reconciliation_status: overrides.reconciliation_status ?? 'complete',
      version: overrides.version ?? 1,
    },
    items,
    report,
    entries,
    entriesPagination:
      overrides.entriesPagination !== undefined
        ? overrides.entriesPagination
        : {
            total: entries.length,
            limit: 500,
            offset: 0,
            hasMore: false,
            nextOffset: null,
          },
    candidates: overrides.candidates ?? [],
  };
}

function parseToolJson(result: any) {
  expect(result).toBeDefined();
  expect(Array.isArray(result.content)).toBe(true);
  expect(result.content[0]?.type).toBe('text');
  return JSON.parse(result.content[0].text);
}

describe('MCP admin change proposal apply tools (#284)', () => {
  let getProposalByIdSpy: jest.SpyInstance;
  let applySpy: jest.SpyInstance;
  const originalAdminKey = process.env.MCP_KEY_ADMIN;
  const originalReadKey = process.env.MCP_KEY_READ_ONLY;

  beforeEach(() => {
    process.env.MCP_KEY_ADMIN = 'test-admin-key';
    process.env.MCP_KEY_READ_ONLY = 'test-read-key';
    getProposalByIdSpy = jest.spyOn(ChangeProposalService, 'getProposalById');
    applySpy = jest.spyOn(ChangeProposalService, 'apply');
    (purgePublicCache as jest.Mock).mockClear();
  });

  afterEach(() => {
    getProposalByIdSpy.mockRestore();
    applySpy.mockRestore();
    process.env.MCP_KEY_ADMIN = originalAdminKey;
    process.env.MCP_KEY_READ_ONLY = originalReadKey;
  });

  describe('tool registration & authorization', () => {
    it('registers apply_change_proposal and apply_change_proposals_batch tools with strict schemas', () => {
      const singleTool = registeredTools.get('apply_change_proposal');
      const batchTool = registeredTools.get('apply_change_proposals_batch');

      expect(singleTool).toBeDefined();
      expect(batchTool).toBeDefined();

      const singleSchema = z.object(singleTool!.config.inputSchema!);
      expect(
        singleSchema.safeParse({
          proposalId: PROPOSAL_1,
          expectedVersion: 1,
          approvedItemIds: [ITEM_1],
        }).success
      ).toBe(true);
      expect(
        singleSchema.safeParse({
          proposalId: 'not-a-uuid',
          expectedVersion: 1,
          approvedItemIds: [ITEM_1],
        }).success
      ).toBe(false);
      expect(
        singleSchema.safeParse({
          proposalId: PROPOSAL_1,
          expectedVersion: 0,
          approvedItemIds: [ITEM_1],
        }).success
      ).toBe(false);
      expect(
        singleSchema.safeParse({
          proposalId: PROPOSAL_1,
          expectedVersion: 1,
          approvedItemIds: [],
        }).success
      ).toBe(false);
      expect(
        singleSchema.strict().safeParse({
          proposalId: PROPOSAL_1,
          expectedVersion: 1,
          approvedItemIds: [ITEM_1],
          approveAll: true,
        }).success
      ).toBe(false);
    });

    it('preserves admin vs read-only vs unauthenticated token verification', async () => {
      const capturedVerifyToken = getCapturedVerifyToken();
      expect(capturedVerifyToken).toBeTruthy();

      const adminInfo = await capturedVerifyToken!(
        new Request('http://localhost:3000/api/mcp?key=test-admin-key')
      );
      expect(adminInfo?.extra?.accessLevel).toBe('admin');

      const publicInfo = await capturedVerifyToken!(
        new Request('http://localhost:3000/api/mcp?key=test-read-key')
      );
      expect(publicInfo?.extra?.accessLevel).toBe('public');

      const missingInfo = await capturedVerifyToken!(
        new Request('http://localhost:3000/api/mcp')
      );
      expect(missingInfo).toBeUndefined();

      const wrongInfo = await capturedVerifyToken!(
        new Request('http://localhost:3000/api/mcp?key=wrong-key')
      );
      expect(wrongInfo).toBeUndefined();
    });

    it('rejects unauthorized (public or missing authInfo) calls to apply_change_proposal without touching service or cache', async () => {
      const tool = registeredTools.get('apply_change_proposal')!;

      const publicRes = await tool.handler(
        {
          proposalId: PROPOSAL_1,
          expectedVersion: 1,
          approvedItemIds: [ITEM_1, ITEM_2],
        },
        { authInfo: PUBLIC_AUTH }
      );
      expect(publicRes.isError).toBe(true);
      expect(publicRes.content[0].text).toContain('Admin access required');

      const missingRes = await tool.handler(
        {
          proposalId: PROPOSAL_1,
          expectedVersion: 1,
          approvedItemIds: [ITEM_1, ITEM_2],
        },
        { authInfo: undefined }
      );
      expect(missingRes.isError).toBe(true);
      expect(missingRes.content[0].text).toContain('Admin access required');

      expect(getProposalByIdSpy).not.toHaveBeenCalled();
      expect(applySpy).not.toHaveBeenCalled();
      expect(purgePublicCache).not.toHaveBeenCalled();
    });

    it('rejects unauthorized (public or missing authInfo) calls to apply_change_proposals_batch without touching service or cache', async () => {
      const tool = registeredTools.get('apply_change_proposals_batch')!;

      const publicRes = await tool.handler(
        {
          proposals: [
            {
              proposalId: PROPOSAL_1,
              expectedVersion: 1,
              approvedItemIds: [ITEM_1, ITEM_2],
            },
          ],
        },
        { authInfo: PUBLIC_AUTH }
      );
      expect(publicRes.isError).toBe(true);
      expect(publicRes.content[0].text).toContain('Admin access required');

      const missingRes = await tool.handler(
        {
          proposals: [
            {
              proposalId: PROPOSAL_1,
              expectedVersion: 1,
              approvedItemIds: [ITEM_1, ITEM_2],
            },
          ],
        },
        { authInfo: undefined }
      );
      expect(missingRes.isError).toBe(true);
      expect(missingRes.content[0].text).toContain('Admin access required');

      expect(getProposalByIdSpy).not.toHaveBeenCalled();
      expect(applySpy).not.toHaveBeenCalled();
      expect(purgePublicCache).not.toHaveBeenCalled();
    });
  });

  describe('successful single proposal apply', () => {
    it('applies a clean reviewed proposal via ChangeProposalService.apply, verifies after apply, purges cache, and returns counts', async () => {
      const preDetail = makeProposalDetail({
        proposalId: PROPOSAL_1,
        version: 2,
        items: [
          { id: ITEM_1, action: 'add', status: 'pending' },
          { id: ITEM_2, action: 'update', status: 'pending', entity_id: SHOP_1 },
          { id: ITEM_UNCHANGED, action: 'unchanged', status: 'applied', entity_id: SHOP_2 },
        ],
      });
      const postDetail = makeProposalDetail({
        proposalId: PROPOSAL_1,
        status: 'applied',
        application_status: 'applied',
        version: 3,
        items: [
          { id: ITEM_1, action: 'add', status: 'applied', entity_id: '99999999-9999-4999-8999-999999999999' },
          { id: ITEM_2, action: 'update', status: 'applied', entity_id: SHOP_1 },
          { id: ITEM_UNCHANGED, action: 'unchanged', status: 'applied', entity_id: SHOP_2 },
        ],
      });

      getProposalByIdSpy
        .mockResolvedValueOnce(preDetail)
        .mockResolvedValueOnce(postDetail);

      applySpy.mockResolvedValueOnce({
        success: true,
        appliedCount: 2,
        status: 'applied',
        applicationStatus: 'applied',
        version: 3,
        reconciliationStatus: 'complete',
      });

      const tool = registeredTools.get('apply_change_proposal')!;
      const toolResult = await tool.handler(
        {
          proposalId: PROPOSAL_1,
          expectedVersion: 2,
          approvedItemIds: [ITEM_1, ITEM_2],
        },
        { authInfo: ADMIN_AUTH }
      );

      expect(toolResult.isError).toBeUndefined();
      const body = parseToolJson(toolResult);
      expect(body.success).toBe(true);
      expect(body.outcome).toBe('applied');
      expect(body.applied).toBe(true);
      expect(body.verified).toBe(true);
      expect(body.cachePurged).toBe(true);
      expect(body.previousVersion).toBe(2);
      expect(body.newVersion).toBe(3);
      expect(body.status).toBe('applied');
      expect(body.applicationStatus).toBe('applied');
      expect(body.counts).toMatchObject({
        totalActionableItems: 2,
        add: 1,
        update: 1,
        delist: 0,
        appliedItems: 2,
        pendingItemsRemaining: 0,
        rejectedItems: 0,
        unchangedItems: 1,
        reportEntriesScanned: 2,
        reportPagesScanned: 1,
        unresolvedReportEntries: 0,
        excludedReportEntries: 0,
      });

      expect(applySpy).toHaveBeenCalledTimes(1);
      expect(applySpy).toHaveBeenCalledWith(PROPOSAL_1, [ITEM_1, ITEM_2], {
        expectedVersion: 2,
        requirePendingApplication: true,
        notes: DEFAULT_MCP_APPLY_NOTES,
      });
      expect(getProposalByIdSpy).toHaveBeenCalledTimes(2);
      expect(purgePublicCache).toHaveBeenCalledTimes(1);
    });

    it('fails verification cleanly if post-apply readback does not confirm applied state', async () => {
      const preDetail = makeProposalDetail({
        proposalId: PROPOSAL_1,
        version: 1,
        items: [{ id: ITEM_1, action: 'add', status: 'pending' }],
      });
      const inconsistentPostDetail = makeProposalDetail({
        proposalId: PROPOSAL_1,
        status: 'partially_applied',
        application_status: 'partially_applied',
        version: 2,
        items: [{ id: ITEM_1, action: 'add', status: 'pending' }],
      });

      getProposalByIdSpy
        .mockResolvedValueOnce(preDetail)
        .mockResolvedValueOnce(inconsistentPostDetail);

      applySpy.mockResolvedValueOnce({
        success: true,
        appliedCount: 1,
        status: 'applied',
        applicationStatus: 'applied',
        version: 2,
      });

      const tool = registeredTools.get('apply_change_proposal')!;
      const toolResult = await tool.handler(
        {
          proposalId: PROPOSAL_1,
          expectedVersion: 1,
          approvedItemIds: [ITEM_1],
        },
        { authInfo: ADMIN_AUTH }
      );

      expect(toolResult.isError).toBe(true);
      const body = parseToolJson(toolResult);
      expect(body.success).toBe(false);
      expect(body.verified).toBe(false);
      expect(body.outcome).toBe('error');
      expect(body.code).toBe('POST_APPLY_VERIFICATION_FAILED');
      // Cache is still purged because apply reported mutated items
      expect(purgePublicCache).toHaveBeenCalledTimes(1);
    });
  });

  describe('excluded entries, historic flags, and excluded/partial approvedItemIds', () => {
    it('allows proposals with excluded report entries and historic shop flags when there are zero current unresolved report entries', async () => {
      const preDetail = makeProposalDetail({
        proposalId: PROPOSAL_1,
        version: 1,
        reconciliation_status: 'unresolved', // historic carryover flag at shop level
        items: [{ id: ITEM_1, action: 'update', status: 'pending', entity_id: SHOP_1 }],
        entries: [
          {
            id: 'e-1',
            entryIndex: 0,
            entryKey: 'honda-pcx',
            brand: 'Honda',
            model: 'PCX 160',
            disposition: 'ready_change',
          },
          {
            id: 'e-2',
            entryIndex: 1,
            entryKey: 'guided-tour-bundle',
            brand: 'BMW',
            model: 'R1250GS Tour',
            disposition: 'excluded',
          },
        ],
        candidates: [
          {
            id: 'hist-cand-1',
            state: 'open',
            flagged_for_review: true,
            brand_name: 'Ducati',
            model_name: 'Multistrada Historic',
          },
          {
            id: 'hist-cand-2',
            state: 'excluded',
            flagged_for_review: false,
            brand_name: 'BMW',
            model_name: 'R1250GS Tour',
          },
        ],
      });

      const postDetail = makeProposalDetail({
        proposalId: PROPOSAL_1,
        status: 'applied',
        application_status: 'applied',
        reconciliation_status: 'unresolved',
        version: 2,
        items: [{ id: ITEM_1, action: 'update', status: 'applied', entity_id: SHOP_1 }],
        entries: preDetail.entries,
        candidates: preDetail.candidates,
      });

      getProposalByIdSpy
        .mockResolvedValueOnce(preDetail)
        .mockResolvedValueOnce(postDetail);

      applySpy.mockResolvedValueOnce({
        success: true,
        appliedCount: 1,
        status: 'applied',
        applicationStatus: 'applied',
        version: 2,
        reconciliationStatus: 'unresolved',
      });

      const result = await applyChangeProposalViaMcp({
        proposalId: PROPOSAL_1,
        expectedVersion: 1,
        approvedItemIds: [ITEM_1],
      });

      expect(result.success).toBe(true);
      expect(result.outcome).toBe('applied');
      expect(result.verified).toBe(true);
      expect(result.counts.excludedReportEntries).toBe(1);
      expect(result.counts.unresolvedReportEntries).toBe(0);
      expect(applySpy).toHaveBeenCalledTimes(1);
      expect(purgePublicCache).toHaveBeenCalledTimes(1);
    });

    it('rejects partial approvedItemIds when a pending actionable item is excluded/omitted', async () => {
      getProposalByIdSpy.mockResolvedValueOnce(
        makeProposalDetail({
          proposalId: PROPOSAL_1,
          version: 1,
          items: [
            { id: ITEM_1, action: 'add', status: 'pending' },
            { id: ITEM_2, action: 'update', status: 'pending', entity_id: SHOP_1 },
          ],
        })
      );

      const tool = registeredTools.get('apply_change_proposal')!;
      const toolResult = await tool.handler(
        {
          proposalId: PROPOSAL_1,
          expectedVersion: 1,
          approvedItemIds: [ITEM_1], // ITEM_2 excluded!
        },
        { authInfo: ADMIN_AUTH }
      );

      expect(toolResult.isError).toBe(true);
      const body = parseToolJson(toolResult);
      expect(body.success).toBe(false);
      expect(body.outcome).toBe('skipped');
      expect(body.code).toBe('APPROVED_ITEM_IDS_MISMATCH');
      expect(body.details?.missingItemIds).toEqual([ITEM_2]);
      expect(applySpy).not.toHaveBeenCalled();
      expect(purgePublicCache).not.toHaveBeenCalled();
    });

    it('rejects unexpected or unchanged item IDs in approvedItemIds', async () => {
      getProposalByIdSpy.mockResolvedValueOnce(
        makeProposalDetail({
          proposalId: PROPOSAL_1,
          version: 1,
          items: [
            { id: ITEM_1, action: 'add', status: 'pending' },
            { id: ITEM_UNCHANGED, action: 'unchanged', status: 'applied' },
          ],
        })
      );

      const result = await applyChangeProposalViaMcp({
        proposalId: PROPOSAL_1,
        expectedVersion: 1,
        approvedItemIds: [ITEM_1, ITEM_UNCHANGED],
      });

      expect(result.success).toBe(false);
      expect(result.outcome).toBe('skipped');
      expect(result.code).toBe('APPROVED_ITEM_IDS_MISMATCH');
      expect(result.details?.unexpectedItemIds).toEqual([ITEM_UNCHANGED]);
      expect(applySpy).not.toHaveBeenCalled();
      expect(purgePublicCache).not.toHaveBeenCalled();
    });

    it('rejects duplicate approvedItemIds', async () => {
      const result = await applyChangeProposalViaMcp({
        proposalId: PROPOSAL_1,
        expectedVersion: 1,
        approvedItemIds: [ITEM_1, ITEM_1],
      });

      expect(result.success).toBe(false);
      expect(result.outcome).toBe('error');
      expect(result.code).toBe('INVALID_INPUT');
      expect(getProposalByIdSpy).not.toHaveBeenCalled();
      expect(applySpy).not.toHaveBeenCalled();
    });
  });

  describe('unresolved current report entries across all pages', () => {
    it('rejects when a current unresolved report entry exists on a later paginated page', async () => {
      const page1 = makeProposalDetail({
        proposalId: PROPOSAL_1,
        version: 1,
        items: [{ id: ITEM_1, action: 'add', status: 'pending' }],
        entries: [
          {
            id: 'e-1',
            entryIndex: 0,
            entryKey: 'honda-cb500x',
            brand: 'Honda',
            model: 'CB500X',
            disposition: 'ready_change',
          },
          {
            id: 'e-2',
            entryIndex: 1,
            entryKey: 'kawasaki-versys',
            brand: 'Kawasaki',
            model: 'Versys 650',
            disposition: 'excluded',
          },
        ],
        entriesPagination: {
          total: 3,
          limit: 2,
          offset: 0,
          hasMore: true,
          nextOffset: 2,
        },
        report: {
          id: 'rep-1',
          proposalId: PROPOSAL_1,
          shopId: SHOP_1,
          coverage: { status: 'complete', discoveryComplete: true, limitations: [], pages: [] },
          serverCounts: { unresolvedModels: 0, excludedModels: 1 }, // even if summary omitted/stale, page 2 scan catches it!
        },
      });

      const page2 = makeProposalDetail({
        proposalId: PROPOSAL_1,
        version: 1,
        items: [{ id: ITEM_1, action: 'add', status: 'pending' }],
        entries: [
          {
            id: 'e-3',
            entryIndex: 2,
            entryKey: 'yamaha-mt07-unresolved',
            brand: 'Yamaha',
            model: 'MT-07',
            disposition: 'unresolved',
          },
        ],
        entriesPagination: {
          total: 3,
          limit: 2,
          offset: 2,
          hasMore: false,
          nextOffset: null,
        },
        report: page1.report,
      });

      getProposalByIdSpy
        .mockResolvedValueOnce(page1)
        .mockResolvedValueOnce(page2);

      const tool = registeredTools.get('apply_change_proposal')!;
      const toolResult = await tool.handler(
        {
          proposalId: PROPOSAL_1,
          expectedVersion: 1,
          approvedItemIds: [ITEM_1],
        },
        { authInfo: ADMIN_AUTH }
      );

      expect(toolResult.isError).toBe(true);
      const body = parseToolJson(toolResult);
      expect(body.success).toBe(false);
      expect(body.outcome).toBe('skipped');
      expect(body.code).toBe('UNRESOLVED_REPORT_ENTRIES');
      expect(body.counts.reportPagesScanned).toBe(2);
      expect(body.counts.reportEntriesScanned).toBe(3);
      expect(body.counts.unresolvedReportEntries).toBe(1);
      expect(body.details?.unresolvedEntryKeys).toEqual(['yamaha-mt07-unresolved']);
      expect(getProposalByIdSpy).toHaveBeenNthCalledWith(1, PROPOSAL_1, {
        entriesLimit: 500,
        entriesOffset: 0,
        skipItemPayloadEnrichment: true,
      });
      expect(getProposalByIdSpy).toHaveBeenNthCalledWith(2, PROPOSAL_1, {
        entriesLimit: 2,
        entriesOffset: 2,
        skipItemPayloadEnrichment: true,
      });
      expect(applySpy).not.toHaveBeenCalled();
      expect(purgePublicCache).not.toHaveBeenCalled();
    });
  });

  describe('failed, partial, and non-pending proposals rejected', () => {
    it('rejects a proposal whose application_status is failed even if status is pending', async () => {
      getProposalByIdSpy.mockResolvedValueOnce(
        makeProposalDetail({
          proposalId: PROPOSAL_1,
          status: 'pending',
          application_status: 'failed',
          version: 1,
          items: [{ id: ITEM_1, action: 'add', status: 'pending' }],
        })
      );

      const result = await applyChangeProposalViaMcp({
        proposalId: PROPOSAL_1,
        expectedVersion: 1,
        approvedItemIds: [ITEM_1],
      });

      expect(result.success).toBe(false);
      expect(result.outcome).toBe('skipped');
      expect(result.code).toBe('APPLICATION_FAILED');
      expect(applySpy).not.toHaveBeenCalled();
      expect(purgePublicCache).not.toHaveBeenCalled();
    });

    it('rejects incomplete report pagination or failed coverage', async () => {
      getProposalByIdSpy.mockResolvedValueOnce(
        makeProposalDetail({
          proposalId: PROPOSAL_1,
          entriesPagination: { total: 3, limit: 500, offset: 0, hasMore: false, nextOffset: null },
          version: 1,
          items: [{ id: ITEM_1, action: 'add', status: 'pending' }],
        })
      );

      const partialRes = await applyChangeProposalViaMcp({
        proposalId: PROPOSAL_1,
        expectedVersion: 1,
        approvedItemIds: [ITEM_1],
      });
      expect(partialRes.outcome).toBe('skipped');
      expect(partialRes.code).toBe('INCOMPLETE_REPORT');

      getProposalByIdSpy.mockResolvedValueOnce(
        makeProposalDetail({
          proposalId: PROPOSAL_1,
          coverage_status: 'failed',
          version: 1,
          items: [{ id: ITEM_1, action: 'add', status: 'pending' }],
        })
      );

      const failedRes = await applyChangeProposalViaMcp({
        proposalId: PROPOSAL_1,
        expectedVersion: 1,
        approvedItemIds: [ITEM_1],
      });
      expect(failedRes.outcome).toBe('skipped');
      expect(failedRes.code).toBe('COVERAGE_FAILED');

      expect(applySpy).not.toHaveBeenCalled();
      expect(purgePublicCache).not.toHaveBeenCalled();
    });

    it('rejects a proposal with partially_applied status or mixed item statuses', async () => {
      getProposalByIdSpy.mockResolvedValueOnce(
        makeProposalDetail({
          proposalId: PROPOSAL_1,
          status: 'partially_applied',
          application_status: 'partially_applied',
          version: 2,
          items: [
            { id: ITEM_1, action: 'add', status: 'applied' },
            { id: ITEM_2, action: 'update', status: 'pending' },
          ],
        })
      );

      const partialStatusRes = await applyChangeProposalViaMcp({
        proposalId: PROPOSAL_1,
        expectedVersion: 2,
        approvedItemIds: [ITEM_2],
      });
      expect(partialStatusRes.outcome).toBe('skipped');
      expect(partialStatusRes.code).toBe('PARTIAL_PROPOSAL_REJECTED');

      getProposalByIdSpy.mockResolvedValueOnce(
        makeProposalDetail({
          proposalId: PROPOSAL_1,
          status: 'pending',
          application_status: 'pending',
          version: 1,
          items: [
            { id: ITEM_1, action: 'add', status: 'applied' },
            { id: ITEM_2, action: 'update', status: 'pending' },
          ],
        })
      );

      const mixedItemsRes = await applyChangeProposalViaMcp({
        proposalId: PROPOSAL_1,
        expectedVersion: 1,
        approvedItemIds: [ITEM_2],
      });
      expect(mixedItemsRes.outcome).toBe('skipped');
      expect(mixedItemsRes.code).toBe('NON_PENDING_ITEMS');

      expect(applySpy).not.toHaveBeenCalled();
      expect(purgePublicCache).not.toHaveBeenCalled();
    });
  });

  describe('stale checks', () => {
    it('rejects stale expectedVersion before calling ChangeProposalService.apply', async () => {
      getProposalByIdSpy.mockResolvedValueOnce(
        makeProposalDetail({
          proposalId: PROPOSAL_1,
          version: 4,
          items: [{ id: ITEM_1, action: 'add', status: 'pending' }],
        })
      );

      const result = await applyChangeProposalViaMcp({
        proposalId: PROPOSAL_1,
        expectedVersion: 3,
        approvedItemIds: [ITEM_1],
      });

      expect(result.success).toBe(false);
      expect(result.outcome).toBe('skipped');
      expect(result.code).toBe('VERSION_CONFLICT');
      expect(result.previousVersion).toBe(4);
      expect(applySpy).not.toHaveBeenCalled();
      expect(purgePublicCache).not.toHaveBeenCalled();
    });

    it('surfaces stale live-state and version conflict errors from ChangeProposalService.apply without purging cache', async () => {
      const staleErrors = [
        { err: new StaleMotorcycleStateError('Live rate diverged'), expectedCode: 'STALE_LIVE_STATE' },
        { err: new StaleConditionStateError('Live conditions diverged'), expectedCode: 'STALE_LIVE_STATE' },
        { err: new StaleCategoryStateError('Live category diverged'), expectedCode: 'STALE_LIVE_STATE' },
        { err: new ProposalVersionConflictError('Concurrent CAS conflict'), expectedCode: 'VERSION_CONFLICT' },
      ];

      for (const { err, expectedCode } of staleErrors) {
        getProposalByIdSpy.mockResolvedValueOnce(
          makeProposalDetail({
            proposalId: PROPOSAL_1,
            version: 1,
            items: [{ id: ITEM_1, action: 'update', status: 'pending', entity_id: SHOP_1 }],
          })
        );
        applySpy.mockRejectedValueOnce(err);

        const result = await applyChangeProposalViaMcp({
          proposalId: PROPOSAL_1,
          expectedVersion: 1,
          approvedItemIds: [ITEM_1],
        });

        expect(result.success).toBe(false);
        expect(result.outcome).toBe('error');
        expect(result.code).toBe(expectedCode);
        expect(result.error).toContain(err.message);
      }

      expect(purgePublicCache).not.toHaveBeenCalled();
    });
  });

  describe('no replay', () => {
    it('rejects replaying an already-applied proposal on a second apply_change_proposal call', async () => {
      const preDetail = makeProposalDetail({
        proposalId: PROPOSAL_1,
        version: 1,
        items: [{ id: ITEM_1, action: 'add', status: 'pending' }],
      });
      const appliedDetail = makeProposalDetail({
        proposalId: PROPOSAL_1,
        status: 'applied',
        application_status: 'applied',
        version: 2,
        items: [{ id: ITEM_1, action: 'add', status: 'applied' }],
      });

      // 1st call: pre-read -> apply -> post-verify read
      // 2nd call (replay): pre-read sees status='applied' and immediately rejects
      getProposalByIdSpy
        .mockResolvedValueOnce(preDetail)
        .mockResolvedValueOnce(appliedDetail)
        .mockResolvedValueOnce(appliedDetail);

      applySpy.mockResolvedValueOnce({
        success: true,
        appliedCount: 1,
        status: 'applied',
        applicationStatus: 'applied',
        version: 2,
      });

      const tool = registeredTools.get('apply_change_proposal')!;
      const firstRes = await tool.handler(
        {
          proposalId: PROPOSAL_1,
          expectedVersion: 1,
          approvedItemIds: [ITEM_1],
        },
        { authInfo: ADMIN_AUTH }
      );
      expect(firstRes.isError).toBeUndefined();
      expect(parseToolJson(firstRes).applied).toBe(true);

      const replayRes = await tool.handler(
        {
          proposalId: PROPOSAL_1,
          expectedVersion: 1,
          approvedItemIds: [ITEM_1],
        },
        { authInfo: ADMIN_AUTH }
      );
      expect(replayRes.isError).toBe(true);
      const replayBody = parseToolJson(replayRes);
      expect(replayBody.success).toBe(false);
      expect(replayBody.applied).toBe(false);
      expect(replayBody.outcome).toBe('skipped');
      expect(replayBody.code).toBe('ALREADY_APPLIED');

      expect(applySpy).toHaveBeenCalledTimes(1);
      expect(purgePublicCache).toHaveBeenCalledTimes(1);
    });

    it('rejects duplicate proposalId entries within the same batch (no intra-batch replay)', async () => {
      const preDetail = makeProposalDetail({
        proposalId: PROPOSAL_1,
        version: 1,
        items: [{ id: ITEM_1, action: 'add', status: 'pending' }],
      });
      const postDetail = makeProposalDetail({
        proposalId: PROPOSAL_1,
        status: 'applied',
        application_status: 'applied',
        version: 2,
        items: [{ id: ITEM_1, action: 'add', status: 'applied' }],
      });

      getProposalByIdSpy
        .mockResolvedValueOnce(preDetail)
        .mockResolvedValueOnce(postDetail);

      applySpy.mockResolvedValueOnce({
        success: true,
        appliedCount: 1,
        status: 'applied',
        applicationStatus: 'applied',
        version: 2,
      });

      const batch = await applyChangeProposalsBatchViaMcp({
        proposals: [
          { proposalId: PROPOSAL_1, expectedVersion: 1, approvedItemIds: [ITEM_1] },
          { proposalId: PROPOSAL_1, expectedVersion: 1, approvedItemIds: [ITEM_1] },
        ],
      });

      expect(batch.success).toBe(false);
      expect(batch.summary.appliedProposals).toBe(1);
      expect(batch.summary.skippedProposals).toBe(1);
      expect(batch.skipped).toHaveLength(1);
      expect(batch.skipped[0].code).toBe('DUPLICATE_PROPOSAL_IN_BATCH');
      expect(applySpy).toHaveBeenCalledTimes(1);
      expect(purgePublicCache).toHaveBeenCalledTimes(1);
    });
  });

  describe('batch apply (successful + mixed)', () => {
    it('applies multiple clean reviewed proposals in a batch, verifies each, returns per-proposal counts, and purges cache once', async () => {
      const p1Pre = makeProposalDetail({
        proposalId: PROPOSAL_1,
        shopId: SHOP_1,
        version: 1,
        items: [
          { id: ITEM_1, action: 'add', status: 'pending' },
          { id: ITEM_2, action: 'delist', status: 'pending', entity_id: SHOP_1 },
        ],
      });
      const p1Post = makeProposalDetail({
        proposalId: PROPOSAL_1,
        shopId: SHOP_1,
        status: 'applied',
        application_status: 'applied',
        version: 2,
        items: [
          { id: ITEM_1, action: 'add', status: 'applied' },
          { id: ITEM_2, action: 'delist', status: 'applied', entity_id: SHOP_1 },
        ],
      });

      const p2Pre = makeProposalDetail({
        proposalId: PROPOSAL_2,
        shopId: SHOP_2,
        version: 3,
        items: [{ id: ITEM_3, action: 'update', status: 'pending', entity_id: SHOP_2 }],
      });
      const p2Post = makeProposalDetail({
        proposalId: PROPOSAL_2,
        shopId: SHOP_2,
        status: 'applied',
        application_status: 'applied',
        version: 4,
        items: [{ id: ITEM_3, action: 'update', status: 'applied', entity_id: SHOP_2 }],
      });

      getProposalByIdSpy
        .mockResolvedValueOnce(p1Pre)
        .mockResolvedValueOnce(p1Post)
        .mockResolvedValueOnce(p2Pre)
        .mockResolvedValueOnce(p2Post);

      applySpy
        .mockResolvedValueOnce({
          success: true,
          appliedCount: 2,
          status: 'applied',
          applicationStatus: 'applied',
          version: 2,
        })
        .mockResolvedValueOnce({
          success: true,
          appliedCount: 1,
          status: 'applied',
          applicationStatus: 'applied',
          version: 4,
        });

      const tool = registeredTools.get('apply_change_proposals_batch')!;
      const toolResult = await tool.handler(
        {
          proposals: [
            { proposalId: PROPOSAL_1, expectedVersion: 1, approvedItemIds: [ITEM_1, ITEM_2] },
            { proposalId: PROPOSAL_2, expectedVersion: 3, approvedItemIds: [ITEM_3] },
          ],
        },
        { authInfo: ADMIN_AUTH }
      );

      expect(toolResult.isError).toBeUndefined();
      const body = parseToolJson(toolResult);
      expect(body.success).toBe(true);
      expect(body.cachePurged).toBe(true);
      expect(body.summary).toEqual({
        requestedProposals: 2,
        appliedProposals: 2,
        skippedProposals: 0,
        erroredProposals: 0,
        totalAppliedItems: 3,
        countsByAction: { add: 1, update: 1, delist: 1 },
      });
      expect(body.results).toHaveLength(2);
      expect(body.results[0]).toMatchObject({
        proposalId: PROPOSAL_1,
        outcome: 'applied',
        verified: true,
        newVersion: 2,
      });
      expect(body.results[1]).toMatchObject({
        proposalId: PROPOSAL_2,
        outcome: 'applied',
        verified: true,
        newVersion: 4,
      });
      expect(body.skipped).toEqual([]);
      expect(body.errors).toEqual([]);

      expect(applySpy).toHaveBeenNthCalledWith(1, PROPOSAL_1, [ITEM_1, ITEM_2], {
        expectedVersion: 1,
        requirePendingApplication: true,
        notes: DEFAULT_MCP_APPLY_NOTES,
      });
      expect(applySpy).toHaveBeenNthCalledWith(2, PROPOSAL_2, [ITEM_3], {
        expectedVersion: 3,
        requirePendingApplication: true,
        notes: DEFAULT_MCP_APPLY_NOTES,
      });
      expect(purgePublicCache).toHaveBeenCalledTimes(1);
    });

    it('handles a mixed batch (applied + unresolved + stale live error + already-applied replay) with accurate skips/errors and per-proposal counts', async () => {
      // 1) PROPOSAL_1: clean (with excluded report entry & historic flag) -> succeeds
      const p1Pre = makeProposalDetail({
        proposalId: PROPOSAL_1,
        shopId: SHOP_1,
        version: 1,
        reconciliation_status: 'unresolved',
        items: [{ id: ITEM_1, action: 'add', status: 'pending' }],
        entries: [
          { id: 'e1', entryIndex: 0, entryKey: 'k1', disposition: 'ready_change' },
          { id: 'e2', entryIndex: 1, entryKey: 'k2', disposition: 'excluded' },
        ],
        candidates: [{ id: 'hist-1', state: 'open', flagged_for_review: true }],
      });
      const p1Post = makeProposalDetail({
        proposalId: PROPOSAL_1,
        shopId: SHOP_1,
        status: 'applied',
        application_status: 'applied',
        reconciliation_status: 'unresolved',
        version: 2,
        items: [{ id: ITEM_1, action: 'add', status: 'applied' }],
        entries: p1Pre.entries,
        candidates: p1Pre.candidates,
      });

      // 2) PROPOSAL_2: has unresolved current report entry -> skipped
      const p2Unresolved = makeProposalDetail({
        proposalId: PROPOSAL_2,
        shopId: SHOP_2,
        version: 1,
        items: [{ id: ITEM_2, action: 'update', status: 'pending' }],
        entries: [
          { id: 'e3', entryIndex: 0, entryKey: 'k3', disposition: 'unresolved' },
        ],
      });

      // 3) PROPOSAL_3: passes pre-check but hits stale motorcycle error in apply -> error
      const p3Stale = makeProposalDetail({
        proposalId: PROPOSAL_3,
        shopId: SHOP_1,
        version: 2,
        items: [{ id: ITEM_3, action: 'update', status: 'pending', entity_id: SHOP_1 }],
      });

      // 4) PROPOSAL_4: already applied (replay) -> skipped
      const p4Applied = makeProposalDetail({
        proposalId: PROPOSAL_4,
        shopId: SHOP_2,
        status: 'applied',
        application_status: 'applied',
        version: 5,
        items: [{ id: ITEM_4, action: 'delist', status: 'applied', entity_id: SHOP_2 }],
      });

      getProposalByIdSpy
        .mockResolvedValueOnce(p1Pre)
        .mockResolvedValueOnce(p1Post)
        .mockResolvedValueOnce(p2Unresolved)
        .mockResolvedValueOnce(p3Stale)
        .mockResolvedValueOnce(p4Applied);

      applySpy
        .mockResolvedValueOnce({
          success: true,
          appliedCount: 1,
          status: 'applied',
          applicationStatus: 'applied',
          version: 2,
        })
        .mockRejectedValueOnce(
          new StaleMotorcycleStateError('Live motorcycle price changed concurrently')
        );

      const tool = registeredTools.get('apply_change_proposals_batch')!;
      const toolResult = await tool.handler(
        {
          proposals: [
            { proposalId: PROPOSAL_1, expectedVersion: 1, approvedItemIds: [ITEM_1] },
            { proposalId: PROPOSAL_2, expectedVersion: 1, approvedItemIds: [ITEM_2] },
            { proposalId: PROPOSAL_3, expectedVersion: 2, approvedItemIds: [ITEM_3] },
            { proposalId: PROPOSAL_4, expectedVersion: 4, approvedItemIds: [ITEM_4] },
          ],
        },
        { authInfo: ADMIN_AUTH }
      );

      expect(toolResult.isError).toBeUndefined();
      const body = parseToolJson(toolResult);
      expect(body.success).toBe(false);
      expect(body.cachePurged).toBe(true);
      expect(body.summary).toEqual({
        requestedProposals: 4,
        appliedProposals: 1,
        skippedProposals: 2,
        erroredProposals: 1,
        totalAppliedItems: 1,
        countsByAction: { add: 1, update: 0, delist: 0 },
      });
      expect(body.results.map((r: any) => [r.proposalId, r.outcome, r.code ?? null])).toEqual([
        [PROPOSAL_1, 'applied', null],
        [PROPOSAL_2, 'skipped', 'UNRESOLVED_REPORT_ENTRIES'],
        [PROPOSAL_3, 'error', 'STALE_LIVE_STATE'],
        [PROPOSAL_4, 'skipped', 'ALREADY_APPLIED'],
      ]);
      expect(body.skipped).toHaveLength(2);
      expect(body.errors).toHaveLength(1);
      expect(applySpy).toHaveBeenCalledTimes(2);
      expect(purgePublicCache).toHaveBeenCalledTimes(1);
    });

    it('sets isError=true and does not purge cache when every proposal in a batch is skipped/errored', async () => {
      getProposalByIdSpy.mockResolvedValueOnce(
        makeProposalDetail({
          proposalId: PROPOSAL_1,
          status: 'applied',
          application_status: 'applied',
          version: 2,
          items: [{ id: ITEM_1, action: 'add', status: 'applied' }],
        })
      );

      const tool = registeredTools.get('apply_change_proposals_batch')!;
      const toolResult = await tool.handler(
        {
          proposals: [{ proposalId: PROPOSAL_1, expectedVersion: 1, approvedItemIds: [ITEM_1] }],
        },
        { authInfo: ADMIN_AUTH }
      );

      expect(toolResult.isError).toBe(true);
      const body = parseToolJson(toolResult);
      expect(body.success).toBe(false);
      expect(body.cachePurged).toBe(false);
      expect(body.summary.appliedProposals).toBe(0);
      expect(body.summary.skippedProposals).toBe(1);
      expect(purgePublicCache).not.toHaveBeenCalled();
    });

    it('rejects oversized batches exceeding MAX_MCP_BATCH_PROPOSALS', async () => {
      const tooMany = Array.from({ length: MAX_MCP_BATCH_PROPOSALS + 1 }, (_, i) => ({
        proposalId: `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`,
        expectedVersion: 1,
        approvedItemIds: [ITEM_1],
      }));

      await expect(
        applyChangeProposalsBatchViaMcp({ proposals: tooMany })
      ).rejects.toThrow(/cannot exceed/i);
      expect(getProposalByIdSpy).not.toHaveBeenCalled();
      expect(applySpy).not.toHaveBeenCalled();
    });
  });
});