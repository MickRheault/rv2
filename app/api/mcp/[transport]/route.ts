/**
 * MCP Server API Route
 * 
 * Provides Model Context Protocol endpoint for AI clients.
 * 
 * Auth via URL query param: /api/mcp?key=xxx
 * - No key: read-only tools
 * - Admin key: all tools (read + write)
 * 
 * Connect clients to: https://yourdomain.com/api/mcp
 */

import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { createMcpHandler, withMcpAuth } from 'mcp-handler';
import { z } from 'zod';
import {
    parseBrandCreatePayload,
    parseCategoryCreatePayload,
} from '@/lib/api/reference-catalog';
import {
    applyChangeProposalInputShape,
    applyChangeProposalsBatchInputShape,
    applyChangeProposalViaMcp,
    applyChangeProposalsBatchViaMcp,
} from '@/lib/mcp/change-proposal-apply';

function getApiBaseUrl(): string {
    return process.env.NEXT_PUBLIC_SITE_URL
        ? `${process.env.NEXT_PUBLIC_SITE_URL}/api/v1`
        : 'http://localhost:3000/api/v1';
}

function getMcpKeyReadOnly(): string {
    return process.env.MCP_KEY_READ_ONLY || '';
}

function getMcpKeyAdmin(): string {
    return process.env.MCP_KEY_ADMIN || '';
}

// Helper to determine access level from authInfo
function getAccessLevel(authInfo?: AuthInfo): 'admin' | 'public' {
    if (authInfo?.extra?.accessLevel === 'admin') return 'admin';
    return 'public';
}

function getApiKey(authInfo?: AuthInfo): string {
    return getAccessLevel(authInfo) === 'admin' ? getMcpKeyAdmin() : getMcpKeyReadOnly();
}


async function handleApiError(response: Response, defaultMessage: string) {
    let errorMsg = defaultMessage;
    try {
        const errorData = await response.json();
        if (errorData?.error?.message) {
            errorMsg = errorData.error.message;
            if (errorData.error.details && Object.keys(errorData.error.details).length > 0) {
                errorMsg += '\nDetails: ' + JSON.stringify(errorData.error.details, null, 2);
            }
        } else if (errorData?.message) {
            errorMsg = errorData.message;
        } else {
            errorMsg += ' - ' + JSON.stringify(errorData);
        }
    } catch (_) {
        const text = await response.text();
        if (text) errorMsg += ` - ${text}`;
    }
    throw new Error(errorMsg);
}

function withToolErrorHandling<T>(fn: (params: any, extra: any) => Promise<T>) {
    return async (params: any, extra: any): Promise<T | { content: any[], isError: boolean }> => {
        try {
            return await fn(params, extra);
        } catch (error: any) {
            return {
                content: [{ type: 'text', text: `API Error: ${error.message}` }],
                isError: true,
            };
        }
    };
}

function parseJsonArrayInput(
    raw: string,
    fieldName: string
): { value: unknown[] } | { error: { content: [{ type: 'text'; text: string }]; isError: true } } {
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
            return {
                error: {
                    content: [{ type: 'text', text: `Error: ${fieldName} must be valid JSON string array` }],
                    isError: true,
                },
            };
        }
        return { value: parsed };
    } catch {
        return {
            error: {
                content: [{ type: 'text', text: `Error: ${fieldName} must be valid JSON string array` }],
                isError: true,
            },
        };
    }
}

// API client for internal calls
async function apiGet(endpoint: string, apiKey: string, params?: Record<string, string>) {
    const url = new URL(`${getApiBaseUrl()}${endpoint}`);
    if (params) {
        Object.entries(params).forEach(([k, v]) => {
            if (v !== undefined && v !== '') url.searchParams.set(k, v);
        });
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const response = await fetch(url.toString(), { method: 'GET', headers, cache: 'no-store' });
    if (!response.ok) await handleApiError(response, `API error: ${response.status}`);
    return response.json();
}

async function apiPost(endpoint: string, apiKey: string, body: unknown) {
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
    };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const response = await fetch(`${getApiBaseUrl()}${endpoint}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        cache: 'no-store'
    });
    if (!response.ok) await handleApiError(response, `API error: ${response.status} (${response.statusText})`);
    return response.json();
}

async function apiPut(endpoint: string, apiKey: string, body: unknown) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const response = await fetch(`${getApiBaseUrl()}${endpoint}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(body),
        cache: 'no-store',
    });
    if (!response.ok) await handleApiError(response, `API error: ${response.status}`);
    return response.json();
}

async function apiDelete(endpoint: string, apiKey: string) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const response = await fetch(`${getApiBaseUrl()}${endpoint}`, { method: 'DELETE', headers, cache: 'no-store' });
    if (!response.ok) await handleApiError(response, `API error: ${response.status}`);
    return response.json();
}

// Create base handler with tools registered
const handler = createMcpHandler(
    (server) => {
        // ============================================
        // READ-ONLY TOOLS (always available)
        // ============================================

        server.registerTool(
            'search_motorcycles',
            {
                title: 'Search Motorcycles',
                description: 'Search for motorcycle rentals with optional filters',
                inputSchema: {
                    countryCode: z.string().optional().describe('Country code (e.g., "TH", "VN")'),
                    cityId: z.string().optional().describe('City ID'),
                    brandId: z.string().optional().describe('Brand ID'),
                    categoryId: z.string().optional().describe('Category ID'),
                    minPrice: z.number().optional().describe('Minimum daily price (excludes calendar-restricted offers)'),
                    maxPrice: z.number().optional().describe('Maximum daily price (excludes calendar-restricted offers)'),
                    query: z.string().optional().describe('Search query'),
                    limit: z.number().optional().default(20).describe('Number of results'),
                    offset: z.number().optional().default(0).describe('Pagination offset'),
                    availabilityStatus: z.string().optional().describe('Availability status (e.g., "AVAILABLE")'),
                },
            },
            withToolErrorHandling(async (params, extra) => {
                const apiKey = getApiKey(extra.authInfo);
                const queryParams: Record<string, string> = {};
                for (const [k, v] of Object.entries(params)) {
                    if (v !== undefined && v !== null) queryParams[k] = String(v);
                }
                const result = await apiGet('/motorcycles', apiKey, queryParams);
                if (result && Array.isArray(result.data)) {
                    result.data = result.data.map((m: any) => ({
                        ...m,
                        year_to: m.year_to ?? null,
                    }));
                }
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'get_motorcycle',
            {
                title: 'Get Motorcycle',
                description: 'Get detailed information about a specific motorcycle',
                inputSchema: {
                    id: z.string().describe('Motorcycle ID'),
                },
            },
            withToolErrorHandling(async ({ id }, extra) => {
                const apiKey = getApiKey(extra.authInfo);
                const result = await apiGet(`/motorcycles/${id}`, apiKey);
                if (result && result.data && typeof result.data === 'object') {
                    result.data = {
                        ...result.data,
                        year_to: result.data.year_to ?? null,
                    };
                }
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'list_shops',
            {
                title: 'List Shops',
                description: 'List rental shops with optional filters',
                inputSchema: {
                    countryCode: z.string().optional().describe('Country code (e.g., "TH", "VN")'),
                    cityId: z.string().optional().describe('City ID'),
                    provinceId: z.string().optional().describe('Province ID'),
                    query: z.string().optional().describe('Search query'),
                    limit: z.number().optional().default(20).describe('Number of results'),
                    offset: z.number().optional().default(0).describe('Pagination offset'),
                },
            },
            withToolErrorHandling(async (params, extra) => {
                const apiKey = getApiKey(extra.authInfo);
                const queryParams: Record<string, string> = {};
                for (const [k, v] of Object.entries(params)) {
                    if (v !== undefined && v !== null) queryParams[k] = String(v);
                }
                const result = await apiGet('/shops', apiKey, queryParams);
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'get_shop',
            {
                title: 'Get Shop',
                description: 'Get detailed information about a specific shop',
                inputSchema: {
                    id: z.string().describe('Shop ID'),
                },
            },
            withToolErrorHandling(async ({ id }, extra) => {
                const apiKey = getApiKey(extra.authInfo);
                const result = await apiGet(`/shops/${id}`, apiKey);
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'list_tours',
            {
                title: 'List Tours',
                description: 'List motorcycle tours with optional shopId and status filters',
                inputSchema: {
                    shopId: z.string().optional().describe('Shop UUID filter'),
                    status: z.enum(['draft', 'active', 'unavailable']).optional().describe('Tour status filter (admin key sees all statuses)'),
                    limit: z.number().optional().default(50).describe('Number of results'),
                    offset: z.number().optional().default(0).describe('Pagination offset'),
                },
            },
            withToolErrorHandling(async (params, extra) => {
                const apiKey = getApiKey(extra.authInfo);
                const queryParams: Record<string, string> = {};
                if (params.shopId) queryParams.shopId = params.shopId;
                if (params.status) queryParams.status = params.status;
                if (params.limit !== undefined) queryParams.limit = String(params.limit);
                if (params.offset !== undefined) queryParams.offset = String(params.offset);
                const result = await apiGet('/tours', apiKey, queryParams);
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'get_tour',
            {
                title: 'Get Tour',
                description: 'Get detailed information about a specific tour by UUID or slug',
                inputSchema: {
                    id: z.string().optional().describe('Tour UUID'),
                    slug: z.string().optional().describe('Tour slug'),
                },
            },
            withToolErrorHandling(async ({ id, slug }, extra) => {
                const idOrSlug = (id || slug || '').trim();
                if (!idOrSlug) {
                    return {
                        content: [{ type: 'text', text: 'Error: Either id or slug is required' }],
                        isError: true,
                    };
                }
                const apiKey = getApiKey(extra.authInfo);
                const result = await apiGet(`/tours/${encodeURIComponent(idOrSlug)}`, apiKey);
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'list_brands',
            {
                title: 'List Brands',
                description: 'List all motorcycle brands',
                inputSchema: {},
            },
            withToolErrorHandling(async (_params, extra) => {
                const apiKey = getApiKey(extra.authInfo);
                const result = await apiGet('/brands', apiKey, { nocache: '1' });
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'list_categories',
            {
                title: 'List Categories',
                description: 'List all motorcycle categories',
                inputSchema: {},
            },
            withToolErrorHandling(async (_params, extra) => {
                const apiKey = getApiKey(extra.authInfo);
                const result = await apiGet('/categories', apiKey, { nocache: '1' });
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'list_locations',
            {
                title: 'List Locations',
                description: 'List available locations. Use type="cities" to get city IDs needed for creating shops. Use type="countries" for country info, type="provinces" for provinces, or type="search" to find a location by name.',
                inputSchema: {
                    type: z.enum(['countries', 'provinces', 'cities', 'search']).optional().default('countries').describe('Type of locations to list (default: "countries"). Use "cities" to get city IDs.'),
                    countryCode: z.string().optional().describe('Filter provinces or cities by country code (e.g., "TH", "VN")'),
                    provinceId: z.string().optional().describe('Filter cities by province ID'),
                    search: z.string().optional().describe('Search query (required when type="search")'),
                },
            },
            withToolErrorHandling(async (params, extra) => {
                const apiKey = getApiKey(extra.authInfo);
                const queryParams: Record<string, string> = {};
                if (params.type) queryParams.type = params.type;
                if (params.countryCode) queryParams.countryCode = params.countryCode;
                if (params.provinceId) queryParams.provinceId = params.provinceId;
                if (params.search) queryParams.search = params.search;
                const result = await apiGet('/locations', apiKey, queryParams);
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        // ============================================
        // REFERENCE DATA TOOLS (read-only)
        // ============================================

        server.registerTool(
            'list_condition_types',
            {
                title: 'List Condition Types',
                description: 'List all condition types (used for shop and motorcycle conditions)',
                inputSchema: {},
            },
            withToolErrorHandling(async (_params, _extra) => {
                const result = await apiGet('/condition-types', getMcpKeyReadOnly());
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'list_features',
            {
                title: 'List Features',
                description: 'List all motorcycle features (used for motorcycle feature assignments)',
                inputSchema: {},
            },
            withToolErrorHandling(async (_params, _extra) => {
                const result = await apiGet('/features', getMcpKeyReadOnly());
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        // ============================================
        // ADMIN-ONLY TOOLS
        // Note: These check authInfo at runtime
        // ============================================

        server.registerTool(
            'create_brand',
            {
                title: 'Create Brand',
                description: 'Create a new canonical motorcycle brand in reference data (requires admin key). Does not publish inventory or bypass Change Proposal review.',
                inputSchema: {
                    name: z.string().describe('Canonical motorcycle brand name (e.g., "Honda", "Beta")'),
                },
            },
            withToolErrorHandling(async (params, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }

                const payload = parseBrandCreatePayload(params);
                const result = await apiPost('/brands', getMcpKeyAdmin(), payload);
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'create_category',
            {
                title: 'Create Category',
                description: 'Create a new canonical motorcycle category in reference data (requires admin key). Does not publish inventory or bypass Change Proposal review.',
                inputSchema: {
                    name: z.string().describe('Canonical motorcycle category name (e.g., "Scooter", "Trials")'),
                    description: z.string().nullable().optional().describe('Optional category description'),
                },
            },
            withToolErrorHandling(async (params, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }

                const payload = parseCategoryCreatePayload(params);
                const result = await apiPost('/categories', getMcpKeyAdmin(), payload);
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'create_motorcycle',
            {
                title: 'Create Motorcycle',
                description: 'Create a new motorcycle listing (requires admin key)',
                inputSchema: {
                    model: z.string().describe('Motorcycle model name'),
                    shop_id: z.string().describe('Shop ID'),
                    brand_id: z.string().optional().describe('Brand ID'),
                    category_id: z.string().optional().describe('Category ID'),
                    engine_capacity: z.number().optional().describe('Engine capacity in CC'),
                    daily_rate: z.number().optional().describe('Daily rental rate'),
                    year: z.number().optional().describe('Model year'),
                    year_to: z.number().optional().nullable().describe('End model year for a generation range (e.g. 2020 for 2015-2020)'),
                    rental_rate_currency: z.string().optional().describe('Currency code (e.g., "USD", "THB")'),
                    availability_status: z.string().optional().describe('Availability status'),
                    source_url: z.string().optional().describe('Source URL'),
                    conditions_details: z.string().optional().describe('Legacy conditions details as JSON string'),
                    specifications_details: z.string().optional().describe('Specifications details as JSON string'),
                    conditions: z.string().optional().describe('Structured conditions as JSON string: [{"condition_type_id": "...", "notes": "..."}]'),
                    feature_ids: z.array(z.string()).optional().describe('Array of feature IDs to assign'),
                    rental_rate_tiers: z.string().optional().describe('Legacy daily pricing tiers as JSON string array: [{"min_days": 1, "max_days": 6, "rate_per_day": 100, "currency": "USD"}]'),
                    rental_offers: z.string().optional().describe('Canonical flexible rental offers as JSON string array supporting daily, package, hourly, monthly, optional calendarEligibility ({ kind: "weekend", startDay: "saturday", endDay: "sunday", startTime: null | "HH:MM", endTime: null | "HH:MM", timezoneBasis: "shop_local" }), overlapPolicy ("unknown" | "alternative" | "replaces_standard" | null), and nested extensions[]'),
                },
            },
            withToolErrorHandling(async (params, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }

                const { daily_rate, engine_capacity, conditions_details, specifications_details, conditions, feature_ids, rental_rate_tiers, rental_offers, ...rest } = params as any;
                const body: Record<string, any> = { ...rest };

                if (daily_rate !== undefined) body.rental_rate_per_day = daily_rate;
                if (engine_capacity !== undefined) body.engine_capacity_cc = engine_capacity;
                if (conditions_details) {
                    try {
                        body.conditions_details = JSON.parse(conditions_details);
                    } catch (e) {
                        return { content: [{ type: 'text', text: 'Error: conditions_details must be valid JSON string' }], isError: true };
                    }
                }
                if (specifications_details) {
                    try {
                        body.specifications_details = JSON.parse(specifications_details);
                    } catch (e) {
                        return { content: [{ type: 'text', text: 'Error: specifications_details must be valid JSON string' }], isError: true };
                    }
                }
                if (rental_rate_tiers) {
                    try {
                        body.rental_rate_tiers = JSON.parse(rental_rate_tiers);
                    } catch (e) {
                        return { content: [{ type: 'text', text: 'Error: rental_rate_tiers must be valid JSON string array' }], isError: true };
                    }
                }
                if (rental_offers) {
                    const parsed = parseJsonArrayInput(rental_offers, 'rental_offers');
                    if ('error' in parsed) return parsed.error;
                    body.rental_offers = parsed.value;
                }

                const result = await apiPost('/motorcycles', getMcpKeyAdmin(), body);
                const motorcycleId = result?.data?.id;

                // Set structured conditions if provided
                if (conditions && motorcycleId) {
                    try {
                        const parsed = JSON.parse(conditions);
                        await apiPut(`/motorcycles/${motorcycleId}/conditions`, getMcpKeyAdmin(), { conditions: parsed });
                    } catch (e: any) {
                        return { content: [{ type: 'text', text: `Motorcycle created but conditions failed: ${e.message}` }], isError: true };
                    }
                }

                // Set features if provided
                if (feature_ids && feature_ids.length > 0 && motorcycleId) {
                    try {
                        await apiPut(`/motorcycles/${motorcycleId}/features`, getMcpKeyAdmin(), { feature_ids });
                    } catch (e: any) {
                        return { content: [{ type: 'text', text: `Motorcycle created but features failed: ${e.message}` }], isError: true };
                    }
                }

                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'update_motorcycle',
            {
                title: 'Update Motorcycle',
                description: 'Update an existing motorcycle (requires admin key)',
                inputSchema: {
                    id: z.string().describe('Motorcycle ID'),
                    model: z.string().optional().describe('Motorcycle model name'),
                    shop_id: z.string().optional().describe('Shop ID'),
                    brand_id: z.string().optional().describe('Brand ID'),
                    category_id: z.string().optional().describe('Category ID'),
                    engine_capacity: z.number().optional().describe('Engine capacity in CC'),
                    daily_rate: z.number().optional().describe('Daily rental rate'),
                    year: z.number().optional().describe('Model year'),
                    year_to: z.number().optional().nullable().describe('End model year for a generation range (e.g. 2020 for 2015-2020)'),
                    rental_rate_currency: z.string().optional().describe('Currency code (e.g., "USD", "THB")'),
                    availability_status: z.string().optional().describe('Availability status'),
                    source_url: z.string().optional().describe('Source URL'),
                    conditions_details: z.string().optional().describe('Legacy conditions details as JSON string'),
                    specifications_details: z.string().optional().describe('Specifications details as JSON string'),
                    conditions: z.string().optional().describe('Structured conditions as JSON string: [{"condition_type_id": "...", "notes": "..."}]'),
                    feature_ids: z.array(z.string()).optional().describe('Array of feature IDs to assign'),
                    rental_rate_tiers: z.string().optional().describe('Legacy daily pricing tiers as JSON string array: [{"min_days": 1, "max_days": 6, "rate_per_day": 100, "currency": "USD"}]'),
                    rental_offers: z.string().optional().describe('Canonical flexible rental offers as JSON string array supporting daily, package, hourly, monthly, optional calendarEligibility ({ kind: "weekend", startDay: "saturday", endDay: "sunday", startTime: null | "HH:MM", endTime: null | "HH:MM", timezoneBasis: "shop_local" }), overlapPolicy ("unknown" | "alternative" | "replaces_standard" | null), and nested extensions[]'),
                },
            },
            withToolErrorHandling(async ({ id, ...data }, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }

                const { daily_rate, engine_capacity, conditions_details, specifications_details, conditions, feature_ids, rental_rate_tiers, rental_offers, ...rest } = data as any;
                const body: Record<string, any> = { ...rest };

                if (daily_rate !== undefined) body.rental_rate_per_day = daily_rate;
                if (engine_capacity !== undefined) body.engine_capacity_cc = engine_capacity;
                if (conditions_details) {
                    try {
                        body.conditions_details = JSON.parse(conditions_details);
                    } catch (e) {
                        return { content: [{ type: 'text', text: 'Error: conditions_details must be valid JSON string' }], isError: true };
                    }
                }
                if (specifications_details) {
                    try {
                        body.specifications_details = JSON.parse(specifications_details);
                    } catch (e) {
                        return { content: [{ type: 'text', text: 'Error: specifications_details must be valid JSON string' }], isError: true };
                    }
                }
                if (rental_rate_tiers) {
                    try {
                        body.rental_rate_tiers = JSON.parse(rental_rate_tiers);
                    } catch (e) {
                        return { content: [{ type: 'text', text: 'Error: rental_rate_tiers must be valid JSON string array' }], isError: true };
                    }
                }
                if (rental_offers) {
                    const parsed = parseJsonArrayInput(rental_offers, 'rental_offers');
                    if ('error' in parsed) return parsed.error;
                    body.rental_offers = parsed.value;
                }

                const result = await apiPut(`/motorcycles/${id}`, getMcpKeyAdmin(), body);

                // Set structured conditions if provided
                if (conditions) {
                    try {
                        const parsed = JSON.parse(conditions);
                        await apiPut(`/motorcycles/${id}/conditions`, getMcpKeyAdmin(), { conditions: parsed });
                    } catch (e: any) {
                        return { content: [{ type: 'text', text: `Motorcycle updated but conditions failed: ${e.message}` }], isError: true };
                    }
                }

                // Set features if provided
                if (feature_ids && feature_ids.length > 0) {
                    try {
                        await apiPut(`/motorcycles/${id}/features`, getMcpKeyAdmin(), { feature_ids });
                    } catch (e: any) {
                        return { content: [{ type: 'text', text: `Motorcycle updated but features failed: ${e.message}` }], isError: true };
                    }
                }

                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'delete_motorcycle',
            {
                title: 'Delete Motorcycle',
                description: 'Delete a motorcycle listing (requires admin key)',
                inputSchema: {
                    id: z.string().describe('Motorcycle ID'),
                },
            },
            withToolErrorHandling(async ({ id }, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }
                const result = await apiDelete(`/motorcycles/${id}`, getMcpKeyAdmin());
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'create_shop',
            {
                title: 'Create Shop',
                description: 'Create a new rental shop (requires admin key)',
                inputSchema: {
                    provider_name: z.string().describe('Shop/provider name'),
                    city_id: z.string().describe('City ID'),
                    address: z.string().optional().describe('Street address'),
                    phone: z.string().optional().describe('Phone number'),
                    website: z.string().optional().describe('Website URL'),
                    google_maps_url: z.string().optional().describe('Google Maps URL'),
                    business_description: z.string().optional().describe('Business description'),
                    business_status_id: z.number().optional().describe('Business Status ID'),
                    location_name: z.string().optional().describe('Location Name'),
                    place_id: z.string().optional().describe('Google Place ID'),
                    latitude: z.number().optional().describe('Latitude'),
                    longitude: z.number().optional().describe('Longitude'),
                    rating: z.number().optional().describe('Rating (1-5)'),
                    review_count: z.number().optional().describe('Review count'),
                    slug: z.string().optional().describe('Slug (URL friendly name)'),
                    inclusions: z.array(z.string()).optional().describe('Array of inclusion texts (e.g., ["Helmet", "Rain poncho"])'),
                    conditions: z.string().optional().describe('Conditions as JSON string: [{"condition_type_id": "...", "condition_value": "...", "notes": "..."}]'),
                },
            },
            withToolErrorHandling(async (params, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }

                // Map address to full_address for API compatibility
                const { address, inclusions, conditions, ...rest } = params as any;
                const body: Record<string, any> = {
                    ...rest,
                };
                if (address) body.full_address = address;

                const result = await apiPost('/shops', getMcpKeyAdmin(), body);
                const shopId = result?.data?.id;

                // Set inclusions if provided
                if (inclusions && inclusions.length > 0 && shopId) {
                    try {
                        await apiPut(`/shops/${shopId}/inclusions`, getMcpKeyAdmin(), { inclusions });
                    } catch (e: any) {
                        return { content: [{ type: 'text', text: `Shop created but inclusions failed: ${e.message}` }], isError: true };
                    }
                }

                // Set conditions if provided
                if (conditions && shopId) {
                    try {
                        const parsed = JSON.parse(conditions);
                        await apiPut(`/shops/${shopId}/conditions`, getMcpKeyAdmin(), { conditions: parsed });
                    } catch (e: any) {
                        return { content: [{ type: 'text', text: `Shop created but conditions failed: ${e.message}` }], isError: true };
                    }
                }

                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'update_shop',
            {
                title: 'Update Shop',
                description: 'Update an existing shop (requires admin key)',
                inputSchema: {
                    id: z.string().describe('Shop ID'),
                    provider_name: z.string().optional().describe('Shop/provider name'),
                    city_id: z.string().optional().describe('City ID'),
                    address: z.string().optional().describe('Street address'),
                    phone: z.string().optional().describe('Phone number'),
                    website: z.string().optional().describe('Website URL'),
                    google_maps_url: z.string().optional().describe('Google Maps URL'),
                    business_description: z.string().optional().describe('Business description'),
                    business_status_id: z.number().optional().describe('Business Status ID'),
                    location_name: z.string().optional().describe('Location Name'),
                    place_id: z.string().optional().describe('Google Place ID'),
                    latitude: z.number().optional().describe('Latitude'),
                    longitude: z.number().optional().describe('Longitude'),
                    rating: z.number().optional().describe('Rating (1-5)'),
                    review_count: z.number().optional().describe('Review count'),
                    slug: z.string().optional().describe('Slug (URL friendly name)'),
                    inclusions: z.array(z.string()).optional().describe('Array of inclusion texts — replaces all existing (e.g., ["Helmet", "Rain poncho"])'),
                    conditions: z.string().optional().describe('Conditions as JSON string — replaces all existing: [{"condition_type_id": "...", "condition_value": "...", "notes": "..."}]'),
                },
            },
            withToolErrorHandling(async ({ id, ...data }, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }

                // Map address to full_address for API compatibility
                const { address, inclusions, conditions, ...rest } = data as any;
                const body: Record<string, any> = { ...rest };
                if (address !== undefined) body.full_address = address;

                const result = await apiPut(`/shops/${id}`, getMcpKeyAdmin(), body);

                // Replace inclusions if provided
                if (inclusions) {
                    try {
                        await apiPut(`/shops/${id}/inclusions`, getMcpKeyAdmin(), { inclusions });
                    } catch (e: any) {
                        return { content: [{ type: 'text', text: `Shop updated but inclusions failed: ${e.message}` }], isError: true };
                    }
                }

                // Replace conditions if provided
                if (conditions) {
                    try {
                        const parsed = JSON.parse(conditions);
                        await apiPut(`/shops/${id}/conditions`, getMcpKeyAdmin(), { conditions: parsed });
                    } catch (e: any) {
                        return { content: [{ type: 'text', text: `Shop updated but conditions failed: ${e.message}` }], isError: true };
                    }
                }

                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'delete_shop',
            {
                title: 'Delete Shop',
                description: 'Delete a rental shop (requires admin key)',
                inputSchema: {
                    id: z.string().describe('Shop ID'),
                },
            },
            withToolErrorHandling(async ({ id }, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }
                const result = await apiDelete(`/shops/${id}`, getMcpKeyAdmin());
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );
        // ============================================
        // STANDALONE SUB-ENTITY TOOLS (admin)
        // ============================================

        server.registerTool(
            'set_shop_inclusions',
            {
                title: 'Set Shop Inclusions',
                description: 'Bulk-set "What\'s Included" for a shop (replaces all existing inclusions)',
                inputSchema: {
                    shop_id: z.string().describe('Shop ID'),
                    inclusions: z.array(z.string()).describe('Array of inclusion texts (e.g., ["Helmet", "Rain poncho", "Lock"])'),
                },
            },
            withToolErrorHandling(async ({ shop_id, inclusions }, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }
                const result = await apiPut(`/shops/${shop_id}/inclusions`, getMcpKeyAdmin(), { inclusions });
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'set_shop_conditions',
            {
                title: 'Set Shop Conditions',
                description: 'Bulk-set rental conditions for a shop (replaces all existing conditions)',
                inputSchema: {
                    shop_id: z.string().describe('Shop ID'),
                    conditions: z.string().describe('JSON string array: [{"condition_type_id": "...", "condition_value": "...", "notes": "optional"}]'),
                },
            },
            withToolErrorHandling(async ({ shop_id, conditions }, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }
                try {
                    const parsed = JSON.parse(conditions);
                    const result = await apiPut(`/shops/${shop_id}/conditions`, getMcpKeyAdmin(), { conditions: parsed });
                    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
                } catch (e: any) {
                    return { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true };
                }
            })
        );

        server.registerTool(
            'set_motorcycle_conditions',
            {
                title: 'Set Motorcycle Conditions',
                description: 'Bulk-set rental conditions for a motorcycle (replaces all existing conditions)',
                inputSchema: {
                    motorcycle_id: z.string().describe('Motorcycle ID'),
                    conditions: z.string().describe('JSON string array: [{"condition_type_id": "...", "notes": "optional"}]'),
                },
            },
            withToolErrorHandling(async ({ motorcycle_id, conditions }, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }
                try {
                    const parsed = JSON.parse(conditions);
                    const result = await apiPut(`/motorcycles/${motorcycle_id}/conditions`, getMcpKeyAdmin(), { conditions: parsed });
                    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
                } catch (e: any) {
                    return { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true };
                }
            })
        );

        server.registerTool(
            'set_motorcycle_offers',
            {
                title: 'Set Motorcycle Rental Offers',
                description: 'Bulk-set canonical flexible rental offers (daily, package, hourly, monthly + nested extensions) with optional calendarEligibility (e.g. Saturday–Sunday weekend packages) and overlapPolicy for a motorcycle',
                inputSchema: {
                    motorcycle_id: z.string().describe('Motorcycle ID'),
                    offers: z.string().describe('JSON string array of RentalOfferInput objects with optional calendarEligibility ({ kind: "weekend", startDay: "saturday", endDay: "sunday", startTime: null | "HH:MM", endTime: null | "HH:MM", timezoneBasis: "shop_local" }), overlapPolicy ("unknown" | "alternative" | "replaces_standard" | null), and nested extensions[]'),
                },
            },
            withToolErrorHandling(async ({ motorcycle_id, offers }, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }
                const parsed = parseJsonArrayInput(offers, 'offers');
                if ('error' in parsed) return parsed.error;
                const result = await apiPut(`/motorcycles/${motorcycle_id}/offers`, getMcpKeyAdmin(), { offers: parsed.value });
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'set_motorcycle_rate_tiers',
            {
                title: 'Set Motorcycle Rate Tiers',
                description: 'Bulk-set legacy daily pricing rate tiers for a daily-only unrestricted motorcycle (returns 409 Conflict if non-daily, calendar-restricted, or extension offers exist; use set_motorcycle_offers instead)',
                inputSchema: {
                    motorcycle_id: z.string().describe('Motorcycle ID'),
                    rate_tiers: z.string().describe('JSON string array: [{"min_days": 1, "max_days": 6, "rate_per_day": 100, "currency": "USD"}]'),
                },
            },
            withToolErrorHandling(async ({ motorcycle_id, rate_tiers }, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }
                try {
                    const parsed = JSON.parse(rate_tiers);
                    const result = await apiPut(`/motorcycles/${motorcycle_id}/rate-tiers`, getMcpKeyAdmin(), { rate_tiers: parsed });
                    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
                } catch (e: any) {
                    return { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true };
                }
            })
        );

        server.registerTool(
            'set_motorcycle_features',
            {
                title: 'Set Motorcycle Features',
                description: 'Bulk-set features for a motorcycle (replaces all existing feature assignments)',
                inputSchema: {
                    motorcycle_id: z.string().describe('Motorcycle ID'),
                    feature_ids: z.array(z.string()).describe('Array of feature IDs to assign'),
                },
            },
            withToolErrorHandling(async ({ motorcycle_id, feature_ids }, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }
                const result = await apiPut(`/motorcycles/${motorcycle_id}/features`, getMcpKeyAdmin(), { feature_ids });
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        // ============================================
        // TOUR MANAGEMENT TOOLS (admin)
        // ============================================

        server.registerTool(
            'create_tour',
            {
                title: 'Create Tour',
                description: 'Create a structured Tour with optional verbatim Tour Prices and extras (requires admin key)',
                inputSchema: {
                    shop_id: z.string().describe('Rental shop UUID'),
                    name: z.string().describe('Tour name'),
                    slug: z.string().optional().describe('Optional URL slug'),
                    summary: z.string().nullable().optional().describe('Factual summary'),
                    description: z.string().nullable().optional().describe('Full description'),
                    status: z.enum(['draft', 'active', 'unavailable']).optional().default('draft'),
                    source_url: z.string().nullable().optional(),
                    source_name: z.string().nullable().optional(),
                    bike_included: z.boolean().nullable().optional(),
                    tour_type: z.enum(['guided', 'self_guided', 'rider_training']).nullable().optional(),
                    riding: z.enum(['on_road', 'off_road', 'mixed']).nullable().optional(),
                    style: z.enum(['day_trip', 'multi_day', 'loop', 'enduro', 'scooter']).nullable().optional(),
                    duration_days: z.number().int().positive().nullable().optional(),
                    duration_nights: z.number().int().min(0).nullable().optional(),
                    duration_hours: z.number().int().positive().nullable().optional(),
                    duration_text: z.string().nullable().optional(),
                    distance_km: z.number().positive().nullable().optional(),
                    group_min: z.number().int().positive().nullable().optional(),
                    group_max: z.number().int().positive().nullable().optional(),
                    difficulty: z.number().int().min(1).max(5).nullable().optional(),
                    booking_mode: z.enum(['request_form', 'outbound_link', 'contact_only']).optional().default('request_form'),
                    booking_url: z.string().nullable().optional(),
                    price_note: z.string().nullable().optional(),
                    prices: z.string().optional().describe('Optional JSON string array of TourPriceInput rows'),
                    extras: z.string().optional().describe('Optional JSON string array of TourExtraInput rows'),
                },
            },
            withToolErrorHandling(async (params, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }
                const { prices, extras, ...rest } = params;
                const payload: Record<string, unknown> = { ...rest };
                if (prices !== undefined) {
                    const parsedPrices = parseJsonArrayInput(prices, 'prices');
                    if ('error' in parsedPrices) return parsedPrices.error;
                    payload.prices = parsedPrices.value;
                }
                if (extras !== undefined) {
                    const parsedExtras = parseJsonArrayInput(extras, 'extras');
                    if ('error' in parsedExtras) return parsedExtras.error;
                    payload.extras = parsedExtras.value;
                }
                const result = await apiPost('/tours', getMcpKeyAdmin(), payload);
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'update_tour',
            {
                title: 'Update Tour',
                description: 'Update an existing Tour and optionally replace its prices or extras (requires admin key)',
                inputSchema: {
                    id: z.string().describe('Tour UUID'),
                    name: z.string().optional(),
                    slug: z.string().optional(),
                    summary: z.string().nullable().optional(),
                    description: z.string().nullable().optional(),
                    status: z.enum(['draft', 'active', 'unavailable']).optional(),
                    source_url: z.string().nullable().optional(),
                    source_name: z.string().nullable().optional(),
                    bike_included: z.boolean().nullable().optional(),
                    tour_type: z.enum(['guided', 'self_guided', 'rider_training']).nullable().optional(),
                    riding: z.enum(['on_road', 'off_road', 'mixed']).nullable().optional(),
                    style: z.enum(['day_trip', 'multi_day', 'loop', 'enduro', 'scooter']).nullable().optional(),
                    duration_days: z.number().int().positive().nullable().optional(),
                    duration_nights: z.number().int().min(0).nullable().optional(),
                    duration_hours: z.number().int().positive().nullable().optional(),
                    duration_text: z.string().nullable().optional(),
                    distance_km: z.number().positive().nullable().optional(),
                    group_min: z.number().int().positive().nullable().optional(),
                    group_max: z.number().int().positive().nullable().optional(),
                    difficulty: z.number().int().min(1).max(5).nullable().optional(),
                    booking_mode: z.enum(['request_form', 'outbound_link', 'contact_only']).optional(),
                    booking_url: z.string().nullable().optional(),
                    price_note: z.string().nullable().optional(),
                    prices: z.string().optional().describe('Optional JSON string array of TourPriceInput rows'),
                    extras: z.string().optional().describe('Optional JSON string array of TourExtraInput rows'),
                },
            },
            withToolErrorHandling(async (params, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }
                const { id, prices, extras, ...rest } = params;
                const payload: Record<string, unknown> = { ...rest };
                if (prices !== undefined) {
                    const parsedPrices = parseJsonArrayInput(prices, 'prices');
                    if ('error' in parsedPrices) return parsedPrices.error;
                    payload.prices = parsedPrices.value;
                }
                if (extras !== undefined) {
                    const parsedExtras = parseJsonArrayInput(extras, 'extras');
                    if ('error' in parsedExtras) return parsedExtras.error;
                    payload.extras = parsedExtras.value;
                }
                const result = await apiPut(`/tours/${encodeURIComponent(id)}`, getMcpKeyAdmin(), payload);
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'delete_tour',
            {
                title: 'Delete Tour',
                description: 'Delete a Tour by UUID (requires admin key)',
                inputSchema: {
                    id: z.string().describe('Tour UUID'),
                },
            },
            withToolErrorHandling(async ({ id }, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }
                const result = await apiDelete(`/tours/${encodeURIComponent(id)}`, getMcpKeyAdmin());
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'set_tour_prices',
            {
                title: 'Set Tour Prices',
                description: 'Atomically replace verbatim tour_prices rows for a Tour (requires admin key)',
                inputSchema: {
                    tour_id: z.string().describe('Tour UUID'),
                    prices: z.string().describe('JSON string array of TourPriceInput rows'),
                },
            },
            withToolErrorHandling(async ({ tour_id, prices }, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }
                const parsed = parseJsonArrayInput(prices, 'prices');
                if ('error' in parsed) return parsed.error;
                const result = await apiPut(
                    `/tours/${encodeURIComponent(tour_id)}/prices`,
                    getMcpKeyAdmin(),
                    { prices: parsed.value }
                );
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'set_tour_extras',
            {
                title: 'Set Tour Extras',
                description: 'Atomically replace tour_extras rows for a Tour (requires admin key)',
                inputSchema: {
                    tour_id: z.string().describe('Tour UUID'),
                    extras: z.string().describe('JSON string array of TourExtraInput rows'),
                },
            },
            withToolErrorHandling(async ({ tour_id, extras }, extra) => {
                if (getAccessLevel(extra.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }
                const parsed = parseJsonArrayInput(extras, 'extras');
                if ('error' in parsed) return parsed.error;
                const result = await apiPut(
                    `/tours/${encodeURIComponent(tour_id)}/extras`,
                    getMcpKeyAdmin(),
                    { extras: parsed.value }
                );
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        // ============================================
        // CHANGE PROPOSAL APPROVAL TOOLS (admin)
        // ============================================

        server.registerTool(
            'apply_change_proposal',
            {
                title: 'Apply Change Proposal',
                description:
                    'Apply a single explicitly reviewed Change Proposal (requires admin key). Requires explicit proposalId, expectedVersion, and the exact complete list of all pending actionable approvedItemIds. Rejects non-pending, failed, or partial proposals, any current unresolved reconciliation report entries across all pages (ignoring historic shop flags), and replays. Verifies persisted state after apply and purges public cache.',
                inputSchema: applyChangeProposalInputShape,
            },
            withToolErrorHandling(async (params, extra) => {
                if (getAccessLevel(extra?.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }

                const result = await applyChangeProposalViaMcp(params);
                if (!result.success) {
                    return {
                        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
                        isError: true,
                    };
                }
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );

        server.registerTool(
            'apply_change_proposals_batch',
            {
                title: 'Apply Change Proposals Batch',
                description:
                    'Sequentially apply a batch of explicitly reviewed Change Proposals (requires admin key). Each proposal must supply proposalId, expectedVersion, and the exact complete list of all pending actionable approvedItemIds. Enforces all pending/clean/non-unresolved/no-replay guardrails per proposal, verifies each after apply, returns per-proposal counts, skips, and errors, and purges public cache once when any proposal applies.',
                inputSchema: applyChangeProposalsBatchInputShape,
            },
            withToolErrorHandling(async (params, extra) => {
                if (getAccessLevel(extra?.authInfo) !== 'admin') {
                    return { content: [{ type: 'text', text: 'Error: Admin access required' }], isError: true };
                }

                const result = await applyChangeProposalsBatchViaMcp(params);
                if (result.summary.appliedProposals === 0) {
                    return {
                        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
                        isError: true,
                    };
                }
                return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
            })
        );
    },
    {},
    {
        basePath: '/api/mcp',
        maxDuration: 60,
        verboseLogs: process.env.NODE_ENV === 'development',
    }
);

// Token verification: extract key from query param or Bearer token
const verifyToken = async (
    req: Request,
    bearerToken?: string
): Promise<AuthInfo | undefined> => {
    // Check URL query param first (e.g., /api/mcp?key=xxx)
    const url = new URL(req.url);
    const keyFromUrl = url.searchParams.get('key');
    const key = keyFromUrl || bearerToken;

    if (!key) {
        // No key - deny access
        return undefined;
    }

    const adminKey = getMcpKeyAdmin();
    const readOnlyKey = getMcpKeyReadOnly();

    // Check if it's the admin key
    if (adminKey && key === adminKey) {
        return {
            token: key,
            scopes: ['read', 'write'],
            clientId: 'admin',
            extra: { accessLevel: 'admin' },
        };
    }

    // Check if it's the public key (treat as read-only)
    if (readOnlyKey && key === readOnlyKey) {
        return {
            token: key,
            scopes: ['read'],
            clientId: 'public',
            extra: { accessLevel: 'public' },
        };
    }

    // Invalid key - deny access
    return undefined;
};

// Wrap with auth
const authHandler = withMcpAuth(handler, verifyToken, {
    required: true, // Require authentication (no anonymous access)
});

export { authHandler as GET, authHandler as POST, authHandler as DELETE };
