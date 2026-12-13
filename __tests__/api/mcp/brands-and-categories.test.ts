/**
 * @jest-environment node
 *
 * Regression tests for Issue #272:
 * - Admin-only MCP tools `create_brand` and `create_category`
 * - Selective MCP surface (no brand/category update/delete tools, no general REST proxy)
 * - Read-only and unauthenticated callers blocked from write tools while `list_brands`/`list_categories` keep working
 * - End-to-end forwarding to `POST /api/v1/brands` and `POST /api/v1/categories` with identical result shape and clear 409 conflict surfacing
 */

import { NextRequest } from 'next/server';
import { catalogNameKey } from '@/lib/api/reference-catalog';

const registeredTools: Record<string, { config: any; handler: Function }> = {};
let capturedVerifyToken: ((req: Request, bearerToken?: string) => Promise<any>) | null = null;

jest.mock('mcp-handler', () => ({
  createMcpHandler: (setup: (server: any) => void) => {
    const mockServer = {
      registerTool: (name: string, config: any, handler: Function) => {
        registeredTools[name] = { config, handler };
      },
    };
    setup(mockServer);
    return jest.fn();
  },
  withMcpAuth: (handler: any, verifyToken: any) => {
    capturedVerifyToken = verifyToken;
    return handler;
  },
}));

// Shared in-memory DB for end-to-end MCP -> REST handler verification
interface Row {
  id: string;
  name: string;
  description?: string | null;
  created_at: string;
  updated_at: string;
}
const db: { brands: Row[]; categories: Row[] } = { brands: [], categories: [] };
let seq = 1;

jest.mock('next/cache', () => ({
  revalidatePath: jest.fn(),
}));

jest.mock('@/lib/api/rate-limit', () => ({
  rateLimit: jest.fn().mockReturnValue({ allowed: true, remaining: 99, resetAt: 9999999999 }),
  getRateLimitHeaders: jest.fn().mockReturnValue({}),
}));

jest.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: (table: 'brands' | 'categories') => ({
      select: () => ({
        order: () =>
          Promise.resolve({
            data: [...db[table]].sort((a, b) => a.name.localeCompare(b.name)),
            error: null,
          }),
      }),
      insert: () => ({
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
      }),
    }),
  },
}));

jest.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    from: (table: 'brands' | 'categories') => ({
      select: () => Promise.resolve({ data: [...db[table]], error: null }),
      insert: (payload: { name: string; description?: string | null }) => ({
        select: () => ({
          single: async () => {
            const existing = db[table].find(
              (r) => catalogNameKey(r.name) === catalogNameKey(payload.name)
            );
            if (existing) {
              return {
                data: null,
                error: { code: '23505', message: 'duplicate key value violates unique constraint' },
              };
            }
            const now = new Date().toISOString();
            const created: Row = {
              id: `${table.slice(0, 1)}-${seq++}`,
              name: payload.name,
              ...(table === 'categories' ? { description: payload.description ?? null } : {}),
              created_at: now,
              updated_at: now,
            };
            db[table].push(created);
            return { data: created, error: null };
          },
        }),
      }),
    }),
  }),
}));

import { GET as getBrands, POST as postBrands } from '@/app/api/v1/brands/route';
import { GET as getCategories, POST as postCategories } from '@/app/api/v1/categories/route';

describe('External MCP Brand & Category Tools (Issue #272)', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;
  const mockFetch = jest.fn();

  beforeAll(() => {
    process.env = {
      ...originalEnv,
      MCP_KEY_ADMIN: 'sk_mcp_admin_272',
      MCP_KEY_READ_ONLY: 'pk_mcp_readonly_272',
      NEXT_PUBLIC_SITE_URL: 'http://localhost:3000',
    };
    require('@/app/api/mcp/[transport]/route');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    seq = 1;
    db.brands = [
      {
        id: 'b-0',
        name: 'Honda',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ];
    db.categories = [
      {
        id: 'c-0',
        name: 'Scooter',
        description: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ];
    global.fetch = mockFetch as any;
  });

  afterAll(() => {
    global.fetch = originalFetch;
    process.env = originalEnv;
  });

  it('registers create_brand and create_category while keeping MCP selective (no brand/category update/delete or REST proxy)', () => {
    expect(registeredTools.list_brands).toBeDefined();
    expect(registeredTools.list_categories).toBeDefined();
    expect(registeredTools.create_brand).toBeDefined();
    expect(registeredTools.create_category).toBeDefined();

    // Selective MCP surface guarantees
    expect(registeredTools.update_brand).toBeUndefined();
    expect(registeredTools.delete_brand).toBeUndefined();
    expect(registeredTools.update_category).toBeUndefined();
    expect(registeredTools.delete_category).toBeUndefined();

    const toolNames = Object.keys(registeredTools);
    expect(toolNames.some((t) => /proxy|rest|http|raw_api/i.test(t))).toBe(false);
  });

  it('verifies MCP credentials strictly (missing/invalid denied, read-only gets public, admin gets admin)', async () => {
    expect(capturedVerifyToken).toBeTruthy();

    expect(
      await capturedVerifyToken!(new Request('http://localhost:3000/api/mcp'))
    ).toBeUndefined();
    expect(
      await capturedVerifyToken!(new Request('http://localhost:3000/api/mcp?key=wrong'))
    ).toBeUndefined();

    const readOnlyAuth = await capturedVerifyToken!(
      new Request('http://localhost:3000/api/mcp?key=pk_mcp_readonly_272')
    );
    expect(readOnlyAuth?.extra?.accessLevel).toBe('public');

    const adminAuth = await capturedVerifyToken!(
      new Request('http://localhost:3000/api/mcp?key=sk_mcp_admin_272')
    );
    expect(adminAuth?.extra?.accessLevel).toBe('admin');
  });

  it('blocks read-only and unauthenticated callers from create_brand and create_category without calling REST', async () => {
    for (const extra of [{}, { authInfo: undefined }, { authInfo: { extra: { accessLevel: 'public' } } }]) {
      const brandRes = await registeredTools.create_brand.handler({ name: 'Beta' }, extra);
      expect(brandRes.isError).toBe(true);
      expect(brandRes.content[0].text).toContain('Admin access required');

      const catRes = await registeredTools.create_category.handler({ name: 'Trials' }, extra);
      expect(catRes.isError).toBe(true);
      expect(catRes.content[0].text).toContain('Admin access required');
    }

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('rejects blank names and unexpected fields in create_brand and create_category', async () => {
    const adminExtra = { authInfo: { extra: { accessLevel: 'admin' } } };

    const blankBrand = await registeredTools.create_brand.handler({ name: '   ' }, adminExtra);
    expect(blankBrand.isError).toBe(true);

    const extraBrand = await registeredTools.create_brand.handler(
      { name: 'Beta', id: 'injected' },
      adminExtra
    );
    expect(extraBrand.isError).toBe(true);
    expect(extraBrand.content[0].text).toContain('Unexpected field');

    const extraCat = await registeredTools.create_category.handler(
      { name: 'Trials', is_admin: true },
      adminExtra
    );
    expect(extraCat.isError).toBe(true);
    expect(extraCat.content[0].text).toContain('Unexpected field');

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('executes create_brand/create_category through the same REST endpoints, keeps list_brands/list_categories fresh, and surfaces 409 conflicts clearly', async () => {
    // Wire fetch directly to the real Next.js REST route handlers
    mockFetch.mockImplementation(async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      const method = (init?.method || 'GET').toUpperCase();
      const headers = new Headers(init?.headers);
      const req = new NextRequest(url.toString(), {
        method,
        headers,
        body: init?.body ? String(init.body) : undefined,
      });

      if (url.pathname === '/api/v1/brands') {
        return method === 'POST' ? postBrands(req) : getBrands(req);
      }
      if (url.pathname === '/api/v1/categories') {
        return method === 'POST' ? postCategories(req) : getCategories(req);
      }
      throw new Error(`Unexpected URL: ${url.pathname}`);
    });

    const adminExtra = { authInfo: { extra: { accessLevel: 'admin' } } };
    const readOnlyExtra = { authInfo: { extra: { accessLevel: 'public' } } };

    // 1. Create Beta via MCP create_brand
    const createBrandRes = await registeredTools.create_brand.handler({ name: 'Beta' }, adminExtra);
    expect(createBrandRes.isError).toBeUndefined();
    const createdBrandPayload = JSON.parse(createBrandRes.content[0].text);
    expect(createdBrandPayload).toMatchObject({
      success: true,
      data: { name: 'Beta' },
    });
    expect(typeof createdBrandPayload.data.id).toBe('string');

    // Verify exact REST endpoint & admin auth header were used
    expect(mockFetch).toHaveBeenCalledWith(
      'http://localhost:3000/api/v1/brands',
      expect.objectContaining({
        method: 'POST',
        cache: 'no-store',
        headers: expect.objectContaining({
          Authorization: 'Bearer sk_mcp_admin_272',
        }),
      })
    );

    // 2. Create Trials via MCP create_category
    const createCatRes = await registeredTools.create_category.handler(
      { name: 'Trials', description: 'Observed trials' },
      adminExtra
    );
    expect(createCatRes.isError).toBeUndefined();
    const createdCatPayload = JSON.parse(createCatRes.content[0].text);
    expect(createdCatPayload).toMatchObject({
      success: true,
      data: { name: 'Trials', description: 'Observed trials' },
    });

    // 3. Duplicate variant through MCP surfaces clear conflict error (not 500)
    const dupBrandRes = await registeredTools.create_brand.handler({ name: '  beta  ' }, adminExtra);
    expect(dupBrandRes.isError).toBe(true);
    expect(dupBrandRes.content[0].text).toContain('already exists');
    expect(dupBrandRes.content[0].text).not.toContain('500');

    const dupCatRes = await registeredTools.create_category.handler({ name: 'TRIALS' }, adminExtra);
    expect(dupCatRes.isError).toBe(true);
    expect(dupCatRes.content[0].text).toContain('already exists');
    expect(dupCatRes.content[0].text).not.toContain('500');

    // 4. Existing list_brands and list_categories work for read-only and admin credentials and return fresh values
    for (const extra of [readOnlyExtra, adminExtra]) {
      const listBrandsRes = await registeredTools.list_brands.handler({}, extra);
      expect(listBrandsRes.isError).toBeUndefined();
      const brandsData = JSON.parse(listBrandsRes.content[0].text);
      expect(brandsData.data.map((b: any) => b.name)).toContain('Beta');

      const listCatsRes = await registeredTools.list_categories.handler({}, extra);
      expect(listCatsRes.isError).toBeUndefined();
      const catsData = JSON.parse(listCatsRes.content[0].text);
      expect(catsData.data.map((c: any) => c.name)).toContain('Trials');
    }
  });
});
