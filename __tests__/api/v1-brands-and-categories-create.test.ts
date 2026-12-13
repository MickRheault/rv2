/**
 * @jest-environment node
 *
 * Regression tests for Issue #272:
 * - Admin brand & category creation in REST (`POST /api/v1/brands`, `POST /api/v1/categories`)
 * - Server-only admin write path (avoiding RLS 42501 on anon client)
 * - Auth enforcement (missing, invalid, read-only, non-admin, admin)
 * - Strict input validation, whitespace normalization, and unexpected-field rejection
 * - Case/whitespace duplicate detection, retries, and concurrent 23505 race handling
 * - Cache invalidation, fresh REST lists, Agent tasks canonical catalog, and pending Change Proposal integration
 *
 * Note: "Beta" and "Trials" are used as test examples only (not production seed data).
 */

import { NextRequest } from 'next/server';
import { catalogNameKey } from '@/lib/api/reference-catalog';

const originalEnv = process.env;

interface MockBrandRow {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

interface MockCategoryRow {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
}

interface MockStore {
  brands: MockBrandRow[];
  categories: MockCategoryRow[];
  proposals: any[];
  proposalItems: any[];
  motorcycleRentals: any[];
  simulateNextInsertRaceOn: Set<'brands' | 'categories'>;
}

let store: MockStore;
let idCounter = 1;
const mockRevalidatePath = jest.fn();
const mockAnonInsertSpy = jest.fn();
const mockAdminInsertSpy = jest.fn();

function nextUuid(prefix: string): string {
  const n = String(idCounter++).padStart(12, '0');
  return `00000000-0000-4000-8${prefix}00-${n}`;
}

function resetStore() {
  idCounter = 1;
  store = {
    brands: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Honda',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
    categories: [
      {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Scooter',
        description: 'Automatic city scooters',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
    proposals: [],
    proposalItems: [],
    motorcycleRentals: [],
    simulateNextInsertRaceOn: new Set(),
  };
}

function createMockAdminClient() {
  return {
    from: (table: string) => {
      if (table === 'brands') {
        return {
          select: (_cols?: string) => {
            const rows = [...store.brands].sort((a, b) => a.name.localeCompare(b.name));
            const result = Promise.resolve({ data: rows, error: null });
            return Object.assign(result, {
              order: () => Promise.resolve({ data: rows, error: null }),
              ilike: (_col: string, val: string) => {
                const matched = store.brands.filter(
                  (b) => b.name.toLowerCase() === val.toLowerCase()
                );
                return {
                  limit: () => Promise.resolve({ data: matched, error: null }),
                  maybeSingle: () =>
                    Promise.resolve({ data: matched[0] ?? null, error: null }),
                };
              },
            });
          },
          insert: (payload: { name: string }) => {
            mockAdminInsertSpy('brands', payload);
            return {
              select: () => ({
                single: async () => {
                  const key = catalogNameKey(payload.name);
                  const conflict = store.brands.find((b) => catalogNameKey(b.name) === key);
                  if (conflict) {
                    return {
                      data: null,
                      error: {
                        code: '23505',
                        message:
                          'duplicate key value violates unique constraint "brands_name_normalized_unique_idx"',
                      },
                    };
                  }
                  const now = new Date().toISOString();
                  const created: MockBrandRow = {
                    id: nextUuid('b'),
                    name: payload.name,
                    created_at: now,
                    updated_at: now,
                  };
                  store.brands.push(created);
                  return { data: created, error: null };
                },
              }),
            };
          },
        };
      }

      if (table === 'categories') {
        return {
          select: (_cols?: string) => {
            const rows = [...store.categories].sort((a, b) => a.name.localeCompare(b.name));
            const result = Promise.resolve({ data: rows, error: null });
            return Object.assign(result, {
              order: () => Promise.resolve({ data: rows, error: null }),
              in: (_col: string, ids: string[]) =>
                Promise.resolve({
                  data: store.categories.filter((c) => ids.includes(c.id)),
                  error: null,
                }),
            });
          },
          insert: (payload: { name: string; description?: string | null }) => {
            mockAdminInsertSpy('categories', payload);
            return {
              select: () => ({
                single: async () => {
                  const key = catalogNameKey(payload.name);
                  const conflict = store.categories.find((c) => catalogNameKey(c.name) === key);
                  if (conflict) {
                    return {
                      data: null,
                      error: {
                        code: '23505',
                        message:
                          'duplicate key value violates unique constraint "categories_name_normalized_unique_idx"',
                      },
                    };
                  }
                  const now = new Date().toISOString();
                  const created: MockCategoryRow = {
                    id: nextUuid('c'),
                    name: payload.name,
                    description: payload.description ?? null,
                    created_at: now,
                    updated_at: now,
                  };
                  store.categories.push(created);
                  return { data: created, error: null };
                },
              }),
            };
          },
        };
      }

      if (table === 'shop_agent_configs') {
        return {
          select: () => ({
            eq: () =>
              Promise.resolve({
                data: [
                  {
                    id: 'cfg-1',
                    shop_id: 'shop-1',
                    tier: 'high',
                    is_active: true,
                    last_run_at: null,
                    created_at: '2026-01-01T00:00:00.000Z',
                    source_url: 'https://example-shop.test/fleet',
                    extraction_hints: null,
                    consecutive_errors: 0,
                    rental_shops: {
                      id: 'shop-1',
                      provider_name: 'Alpine Moto',
                      website: 'https://example-shop.test',
                      phone: null,
                      business_description: null,
                      business_status_id: 1,
                      business_statuses: { id: 1, status_code: 'OPERATIONAL' },
                    },
                  },
                ],
                error: null,
              }),
          }),
          update: () => ({
            eq: () => ({
              select: () => ({
                maybeSingle: () => Promise.resolve({ data: { id: 'cfg-1' }, error: null }),
              }),
            }),
          }),
        };
      }

      if (table === 'motorcycle_rentals') {
        return {
          select: () => ({
            in: () => ({
              or: () => Promise.resolve({ data: store.motorcycleRentals, error: null }),
            }),
            eq: () => Promise.resolve({ data: store.motorcycleRentals, error: null }),
          }),
          insert: (row: any) => {
            store.motorcycleRentals.push(row);
            return Promise.resolve({ data: row, error: null });
          },
        };
      }

      if (
        table === 'rental_shop_inclusions' ||
        table === 'rental_shop_conditions' ||
        table === 'condition_types' ||
        table === 'reconciliation_candidates'
      ) {
        return {
          select: () => ({
            in: () => Promise.resolve({ data: [], error: null }),
            eq: () => ({
              in: () => ({
                order: () => ({
                  range: () => Promise.resolve({ data: [], error: null }),
                }),
              }),
            }),
            order: () => Promise.resolve({ data: [], error: null }),
          }),
        };
      }

      if (table === 'rental_shops') {
        return {
          select: () => ({
            eq: (_col: string, shopId: string) => ({
              single: () =>
                Promise.resolve({
                  data: {
                    id: shopId,
                    provider_name: 'Alpine Moto',
                    business_status_id: 1,
                    business_statuses: { id: 1, status_code: 'OPERATIONAL' },
                  },
                  error: null,
                }),
              maybeSingle: () =>
                Promise.resolve({
                  data: {
                    id: shopId,
                    provider_name: 'Alpine Moto',
                    business_status_id: 1,
                    business_statuses: { id: 1, status_code: 'OPERATIONAL' },
                  },
                  error: null,
                }),
            }),
          }),
        };
      }

      if (table === 'change_proposals') {
        return {
          insert: (row: any) => ({
            select: () => ({
              single: () => {
                const created = {
                  id: nextUuid('p'),
                  ...row,
                  status: row.status ?? 'pending',
                  created_at: new Date().toISOString(),
                };
                store.proposals.push(created);
                return Promise.resolve({ data: created, error: null });
              },
            }),
          }),
        };
      }

      if (table === 'change_proposal_items') {
        return {
          insert: (rows: any[]) => {
            const created = rows.map((r) => ({ id: nextUuid('i'), ...r }));
            store.proposalItems.push(...created);
            return Object.assign(Promise.resolve({ data: created, error: null }), {
              select: () => Promise.resolve({ data: created, error: null }),
            });
          },
        };
      }

      return {
        select: () => Promise.resolve({ data: [], error: null }),
      };
    },
  };
}

// Mock next/cache so purgePublicCache tracks revalidatePath calls
jest.mock('next/cache', () => ({
  revalidatePath: (...args: any[]) => mockRevalidatePath(...args),
}));

// Mock the anon client: reads succeed (RLS allows public SELECT), writes fail with RLS 42501!
jest.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: (table: string) => ({
      select: () => ({
        order: () => {
          if (table === 'brands') {
            return Promise.resolve({
              data: [...store.brands].sort((a, b) => a.name.localeCompare(b.name)),
              error: null,
            });
          }
          if (table === 'categories') {
            return Promise.resolve({
              data: [...store.categories].sort((a, b) => a.name.localeCompare(b.name)),
              error: null,
            });
          }
          return Promise.resolve({ data: [], error: null });
        },
      }),
      insert: (payload: unknown) => {
        mockAnonInsertSpy(table, payload);
        return {
          select: () => ({
            single: () =>
              Promise.resolve({
                data: null,
                error: {
                  code: '42501',
                  message: `new row violates row-level security policy for table "${table}"`,
                },
              }),
          }),
        };
      },
    }),
  },
}));

// Mock server-only admin client
jest.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => createMockAdminClient(),
}));

// Allow rate limiter in tests
jest.mock('@/lib/api/rate-limit', () => ({
  rateLimit: jest.fn().mockReturnValue({ allowed: true, remaining: 99, resetAt: 9999999999 }),
  getRateLimitHeaders: jest.fn().mockReturnValue({}),
}));

// Mock Supabase SSR cookies/auth for non-API-key bearer tokens
const mockGetUser = jest.fn();
const mockRpc = jest.fn();
jest.mock('next/headers', () => ({
  cookies: jest.fn().mockResolvedValue({
    get: () => undefined,
    set: () => {},
  }),
}));
jest.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: { getUser: mockGetUser },
    rpc: mockRpc,
  }),
}));

import { GET as getBrands, POST as postBrands } from '@/app/api/v1/brands/route';
import { GET as getCategories, POST as postCategories } from '@/app/api/v1/categories/route';
import { createTtlListCache } from '@/services/shops';
import { TaskSchedulerService } from '@/services/task-scheduler';
import { ChangeProposalService } from '@/services/change-proposals';

const TEST_ADMIN_KEY = 'sk_test_super_secret_admin_key_272';
const TEST_READ_ONLY_KEY = 'pk_test_read_only_key_272';
const TEST_SERVICE_ROLE_SECRET = 'eyJ_fake_service_role_secret_never_leak';

function makeJsonRequest(url: string, body: unknown, authHeader?: string): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (authHeader) headers.authorization = authHeader;
  return new NextRequest(url, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('REST Admin Brand & Category Creation (Issue #272)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetStore();
    process.env = {
      ...originalEnv,
      MCP_KEY_ADMIN: TEST_ADMIN_KEY,
      MCP_KEY_READ_ONLY: TEST_READ_ONLY_KEY,
      NEXT_PUBLIC_SUPABASE_URL: 'https://test.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
      SUPABASE_SERVICE_ROLE_KEY: TEST_SERVICE_ROLE_SECRET,
    };
    mockGetUser.mockResolvedValue({ data: { user: null }, error: { message: 'Invalid JWT' } });
    mockRpc.mockResolvedValue({ data: false, error: null });
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('Original RLS 42501 regression path & server-only admin write', () => {
    it('creates brand "Beta" via server-only admin client without touching anon insert (avoids RLS 42501)', async () => {
      const req = makeJsonRequest(
        'http://localhost:3000/api/v1/brands',
        { name: 'Beta' },
        `Bearer ${TEST_ADMIN_KEY}`
      );
      const res = await postBrands(req);
      const json = await res.json();

      expect(res.status).toBe(201);
      expect(json.success).toBe(true);
      expect(json.data).toMatchObject({ name: 'Beta' });
      expect(typeof json.data.id).toBe('string');

      // Critical regression check: anon client insert (which throws 42501 under RLS) was NEVER called
      expect(mockAnonInsertSpy).not.toHaveBeenCalled();
      expect(mockAdminInsertSpy).toHaveBeenCalledTimes(1);
      expect(mockAdminInsertSpy).toHaveBeenCalledWith('brands', { name: 'Beta' });
    });

    it('creates category "Trials" via server-only admin client without touching anon insert (avoids RLS 42501)', async () => {
      const req = makeJsonRequest(
        'http://localhost:3000/api/v1/categories',
        { name: 'Trials', description: 'Observed trials motorcycles' },
        `Bearer ${TEST_ADMIN_KEY}`
      );
      const res = await postCategories(req);
      const json = await res.json();

      expect(res.status).toBe(201);
      expect(json.success).toBe(true);
      expect(json.data).toMatchObject({
        name: 'Trials',
        description: 'Observed trials motorcycles',
      });
      expect(typeof json.data.id).toBe('string');

      expect(mockAnonInsertSpy).not.toHaveBeenCalled();
      expect(mockAdminInsertSpy).toHaveBeenCalledTimes(1);
      expect(mockAdminInsertSpy).toHaveBeenCalledWith('categories', {
        name: 'Trials',
        description: 'Observed trials motorcycles',
      });
    });

    it('never leaks privileged credentials in responses or error logs', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      const res = await postBrands(
        makeJsonRequest(
          'http://localhost:3000/api/v1/brands',
          { name: 'Beta' },
          `Bearer ${TEST_ADMIN_KEY}`
        )
      );
      const text = await res.text();
      expect(text).not.toContain(TEST_ADMIN_KEY);
      expect(text).not.toContain(TEST_SERVICE_ROLE_SECRET);

      for (const call of errorSpy.mock.calls) {
        const serialized = JSON.stringify(call);
        expect(serialized).not.toContain(TEST_ADMIN_KEY);
        expect(serialized).not.toContain(TEST_SERVICE_ROLE_SECRET);
      }
      errorSpy.mockRestore();
    });
  });

  describe('Authentication & Authorization enforcement', () => {
    it.each([
      ['POST /api/v1/brands', postBrands, 'http://localhost:3000/api/v1/brands', { name: 'Beta' }],
      [
        'POST /api/v1/categories',
        postCategories,
        'http://localhost:3000/api/v1/categories',
        { name: 'Trials' },
      ],
    ])('%s rejects missing, invalid, read-only, and non-admin credentials', async (_, handler, url, body) => {
      // Missing token -> 401
      const noAuthRes = await handler(makeJsonRequest(url, body));
      expect(noAuthRes.status).toBe(401);

      // Invalid token -> 401
      const invalidRes = await handler(makeJsonRequest(url, body, 'Bearer invalid_token'));
      expect(invalidRes.status).toBe(401);

      // Read-only API key -> 403
      const readOnlyRes = await handler(
        makeJsonRequest(url, body, `Bearer ${TEST_READ_ONLY_KEY}`)
      );
      expect(readOnlyRes.status).toBe(403);

      // Authenticated Supabase user without system.manage -> 403
      mockGetUser.mockResolvedValueOnce({
        data: { user: { id: 'user-1', email: 'viewer@example.com' } },
        error: null,
      });
      mockRpc.mockResolvedValueOnce({ data: false, error: null });
      const nonAdminUserRes = await handler(
        makeJsonRequest(url, body, 'Bearer valid_non_admin_jwt')
      );
      expect(nonAdminUserRes.status).toBe(403);

      // Zero writes performed
      expect(mockAdminInsertSpy).not.toHaveBeenCalled();
      expect(mockAnonInsertSpy).not.toHaveBeenCalled();
    });
  });

  describe('Validation & strict allowlist', () => {
    it('rejects malformed JSON, non-objects, blank/malformed names, and unexpected fields for brands', async () => {
      const invalidPayloads: Array<[string, unknown]> = [
        ['malformed JSON', '{bad-json'],
        ['array body', ['Beta']],
        ['blank name', { name: '' }],
        ['whitespace-only name', { name: '   \t  ' }],
        ['non-string name', { name: 123 }],
        ['control chars', { name: 'Beta\x00' }],
        ['too long name', { name: 'B'.repeat(101) }],
        ['unexpected field id', { name: 'Beta', id: 'custom-id' }],
        ['unexpected field extra', { name: 'Beta', description: 'not allowed on brand' }],
      ];

      for (const [, payload] of invalidPayloads) {
        const res = await postBrands(
          makeJsonRequest(
            'http://localhost:3000/api/v1/brands',
            payload,
            `Bearer ${TEST_ADMIN_KEY}`
          )
        );
        expect(res.status).toBe(400);
        const json = await res.json();
        expect(json.success).toBe(false);
        expect(json.error.code).toBe('BAD_REQUEST');
      }

      expect(mockAdminInsertSpy).not.toHaveBeenCalled();
    });

    it('rejects blank/malformed names, invalid description, and unexpected fields for categories', async () => {
      const invalidPayloads: Array<[string, unknown]> = [
        ['malformed JSON', '{bad-json'],
        ['blank name', { name: '   ' }],
        ['non-string name', { name: true }],
        ['non-string description', { name: 'Trials', description: 42 }],
        ['too long description', { name: 'Trials', description: 'x'.repeat(501) }],
        ['unexpected field', { name: 'Trials', is_admin: true, id: 'custom-id' }],
      ];

      for (const [, payload] of invalidPayloads) {
        const res = await postCategories(
          makeJsonRequest(
            'http://localhost:3000/api/v1/categories',
            payload,
            `Bearer ${TEST_ADMIN_KEY}`
          )
        );
        expect(res.status).toBe(400);
      }

      expect(mockAdminInsertSpy).not.toHaveBeenCalled();
    });

    it('normalizes surrounding and repeated internal whitespace on creation', async () => {
      const brandRes = await postBrands(
        makeJsonRequest(
          'http://localhost:3000/api/v1/brands',
          { name: '  Beta   Motor  ' },
          `Bearer ${TEST_ADMIN_KEY}`
        )
      );
      expect(brandRes.status).toBe(201);
      expect((await brandRes.json()).data.name).toBe('Beta Motor');

      const catRes = await postCategories(
        makeJsonRequest(
          'http://localhost:3000/api/v1/categories',
          { name: '  Observed   Trials  ', description: '   ' },
          `Bearer ${TEST_ADMIN_KEY}`
        )
      );
      expect(catRes.status).toBe(201);
      const catJson = await catRes.json();
      expect(catJson.data.name).toBe('Observed Trials');
      expect(catJson.data.description).toBeNull();
    });
  });

  describe('Duplicate handling, retries, and simultaneous requests', () => {
    it('returns 409 Conflict for exact retries and case/whitespace variants on brands and categories', async () => {
      // Create Beta and Trials once
      expect(
        (
          await postBrands(
            makeJsonRequest(
              'http://localhost:3000/api/v1/brands',
              { name: 'Beta' },
              `Bearer ${TEST_ADMIN_KEY}`
            )
          )
        ).status
      ).toBe(201);

      expect(
        (
          await postCategories(
            makeJsonRequest(
              'http://localhost:3000/api/v1/categories',
              { name: 'Trials' },
              `Bearer ${TEST_ADMIN_KEY}`
            )
          )
        ).status
      ).toBe(201);

      // Retries & variants must return 409 Conflict (never 500)
      for (const variant of ['Beta', 'beta', '  BETA  ', '  BeTa ']) {
        const res = await postBrands(
          makeJsonRequest(
            'http://localhost:3000/api/v1/brands',
            { name: variant },
            `Bearer ${TEST_ADMIN_KEY}`
          )
        );
        expect(res.status).toBe(409);
        const json = await res.json();
        expect(json.error.code).toBe('CONFLICT');
        expect(json.error.message).toContain('Beta');
      }

      for (const variant of ['Trials', 'trials', '  TRIALS  ', '  TrIaLs ']) {
        const res = await postCategories(
          makeJsonRequest(
            'http://localhost:3000/api/v1/categories',
            { name: variant },
            `Bearer ${TEST_ADMIN_KEY}`
          )
        );
        expect(res.status).toBe(409);
        const json = await res.json();
        expect(json.error.code).toBe('CONFLICT');
        expect(json.error.message).toContain('Trials');
      }

      // Confirm no duplicate rows created
      expect(store.brands.filter((b) => catalogNameKey(b.name) === 'beta')).toHaveLength(1);
      expect(store.categories.filter((c) => catalogNameKey(c.name) === 'trials')).toHaveLength(1);
    });

    it('handles simultaneous concurrent creation races cleanly (one 201, one 409, zero duplicates)', async () => {
      // Launch concurrent requests for case/whitespace variants at the exact same tick
      const [b1, b2] = await Promise.all([
        postBrands(
          makeJsonRequest(
            'http://localhost:3000/api/v1/brands',
            { name: 'Beta' },
            `Bearer ${TEST_ADMIN_KEY}`
          )
        ),
        postBrands(
          makeJsonRequest(
            'http://localhost:3000/api/v1/brands',
            { name: '  beta  ' },
            `Bearer ${TEST_ADMIN_KEY}`
          )
        ),
      ]);

      const brandStatuses = [b1.status, b2.status].sort((a, b) => a - b);
      expect(brandStatuses).toEqual([201, 409]);
      expect(store.brands.filter((b) => catalogNameKey(b.name) === 'beta')).toHaveLength(1);

      const [c1, c2] = await Promise.all([
        postCategories(
          makeJsonRequest(
            'http://localhost:3000/api/v1/categories',
            { name: 'Trials' },
            `Bearer ${TEST_ADMIN_KEY}`
          )
        ),
        postCategories(
          makeJsonRequest(
            'http://localhost:3000/api/v1/categories',
            { name: '  TRIALS ' },
            `Bearer ${TEST_ADMIN_KEY}`
          )
        ),
      ]);

      const categoryStatuses = [c1.status, c2.status].sort((a, b) => a - b);
      expect(categoryStatuses).toEqual([201, 409]);
      expect(store.categories.filter((c) => catalogNameKey(c.name) === 'trials')).toHaveLength(1);
    });
  });

  describe('Cache invalidation, list freshness, Agent tasks, and pending Change Proposal integration', () => {
    it('purges caches, exposes Beta & Trials in REST lists and Agent tasks, and stages a pending Change Proposal without publishing inventory', async () => {
      // Prime an in-memory TTL reference cache to verify purgePublicCache clears it
      const testTtlCache = createTtlListCache<string>();
      let loaderCalls = 0;
      const loadNames = () =>
        testTtlCache.getOrLoad(async () => {
          loaderCalls += 1;
          return store.brands.map((b) => b.name);
        });

      expect(await loadNames()).toEqual(['Honda']);
      expect(loaderCalls).toBe(1);

      // Create Beta brand & Trials category
      const brandCreateRes = await postBrands(
        makeJsonRequest(
          'http://localhost:3000/api/v1/brands',
          { name: 'Beta' },
          `Bearer ${TEST_ADMIN_KEY}`
        )
      );
      expect(brandCreateRes.status).toBe(201);
      const createdBrand = (await brandCreateRes.json()).data;

      const catCreateRes = await postCategories(
        makeJsonRequest(
          'http://localhost:3000/api/v1/categories',
          { name: 'Trials' },
          `Bearer ${TEST_ADMIN_KEY}`
        )
      );
      expect(catCreateRes.status).toBe(201);
      const createdCategory = (await catCreateRes.json()).data;

      // In-memory TTL cache was cleared and re-loads fresh data
      expect(await loadNames()).toEqual(['Honda', 'Beta']);
      expect(loaderCalls).toBe(2);

      // Next.js revalidation was triggered for layout and v1 brand/category endpoints
      expect(mockRevalidatePath).toHaveBeenCalledWith('/', 'layout');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/api/v1/brands');
      expect(mockRevalidatePath).toHaveBeenCalledWith('/api/v1/categories');

      // REST GET lists return Beta and Trials immediately with no-store for admin
      const getBrandsRes = await getBrands(
        new NextRequest('http://localhost:3000/api/v1/brands', {
          headers: { authorization: `Bearer ${TEST_ADMIN_KEY}` },
        })
      );
      expect(getBrandsRes.status).toBe(200);
      expect(getBrandsRes.headers.get('Cache-Control')).toBe('no-store');
      const brandsList = (await getBrandsRes.json()).data;
      expect(brandsList.map((b: any) => b.name)).toContain('Beta');

      const getCategoriesRes = await getCategories(
        new NextRequest('http://localhost:3000/api/v1/categories', {
          headers: { authorization: `Bearer ${TEST_ADMIN_KEY}` },
        })
      );
      expect(getCategoriesRes.status).toBe(200);
      expect(getCategoriesRes.headers.get('Cache-Control')).toBe('no-store');
      const categoriesList = (await getCategoriesRes.json()).data;
      expect(categoriesList.map((c: any) => c.name)).toContain('Trials');

      // Next Agent task includes Beta in canonicalBrands and Trials in categories
      const tasks = await TaskSchedulerService.getDueTasks({ limit: 5 });
      expect(tasks).toHaveLength(1);
      expect(tasks[0].canonicalBrands).toContain('Beta');
      expect(tasks[0].categories).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: createdCategory.id, name: 'Trials' }),
        ])
      );

      // Stage a Change Proposal referencing Beta + Trials; it must remain pending and not publish inventory
      const staged = await ChangeProposalService.createProposalFromItems({
        shopId: 'shop-1',
        sourceUrl: 'https://example-shop.test/fleet',
        items: [
          {
            entityType: 'motorcycle',
            action: 'add',
            proposedData: {
              brand: createdBrand.name,
              model: 'Evo 300',
              categoryId: createdCategory.id,
              engine_capacity_cc: 300,
              rental_rate_per_day: 1800,
              rental_rate_currency: 'THB',
            },
          },
        ],
      });

      expect(staged.proposal.status).toBe('pending');
      expect(store.proposals).toHaveLength(1);
      expect(store.proposals[0].status).toBe('pending');
      expect(store.proposalItems).toHaveLength(1);
      expect(store.proposalItems[0].proposed_data).toMatchObject({
        brand: 'Beta',
        model: 'Evo 300',
        categoryId: createdCategory.id,
        categoryName: 'Trials',
      });
      // Creating reference data + staging proposal must NEVER directly publish live inventory
      expect(store.motorcycleRentals).toHaveLength(0);
    });
  });
});
