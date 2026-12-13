export const dynamic = 'force-dynamic';

import { NextRequest } from 'next/server';
import { successResponse, errors } from '@/lib/api/response';
import { requireAuth } from '@/lib/api/middleware';
import { rateLimit, getRateLimitHeaders } from '@/lib/api/rate-limit';
import { brandService } from '@/services/brands';
import { purgePublicCache, PUBLIC_EDGE_CACHE_CONTROL } from '@/lib/cache/purgePublicCache';
import {
    createBrandAsAdmin,
    isForbiddenAuthResult,
    parseBrandCreatePayload,
    ReferenceCatalogConflictError,
    ReferenceCatalogValidationError,
} from '@/lib/api/reference-catalog';

/**
 * GET /api/v1/brands
 * List all brands
 */
export async function GET(request: NextRequest) {
    // Rate limiting
    const rateLimitResult = rateLimit(request, 100, 60 * 1000);
    if (!rateLimitResult.allowed) {
        return errors.rateLimited();
    }

    // Auth check - require authentication
    const auth = await requireAuth(request);
    if (!auth.authorized) {
        return errors.unauthorized();
    }

    try {
        const brands = await brandService.getBrands();

        const response = successResponse(brands, {
            total: brands.length,
        });

        // Add rate limit headers
        const headers = getRateLimitHeaders(rateLimitResult.remaining, rateLimitResult.resetAt);
        Object.entries(headers).forEach(([key, value]) => {
            response.headers.set(key, value);
        });

        // Bypass edge cache for admin callers or explicit cache-bust requests;
        // otherwise cache read-only brands for 24 hours at edge.
        const bypassEdgeCache =
            auth.apiKeyType === 'admin' ||
            request.nextUrl.searchParams.get('nocache') === '1' ||
            Boolean(request.headers.get('cache-control')?.toLowerCase().includes('no-cache'));

        response.headers.set(
            'Cache-Control',
            bypassEdgeCache ? 'no-store' : PUBLIC_EDGE_CACHE_CONTROL
        );
        response.headers.set('Vary', 'Authorization');

        return response;
    } catch (error) {
        console.error('Error fetching brands:', {
            message: error instanceof Error ? error.message : 'Unknown error',
        });
        return errors.internal('Failed to fetch brands');
    }
}

/**
 * POST /api/v1/brands
 * Create a new brand (admin only)
 */
export async function POST(request: NextRequest) {
    // Rate limiting
    const rateLimitResult = rateLimit(request, 50, 60 * 1000);
    if (!rateLimitResult.allowed) {
        return errors.rateLimited();
    }

    // Auth check - require admin permission
    const auth = await requireAuth(request, 'system.manage');
    if (!auth.authorized) {
        return isForbiddenAuthResult(auth) ? errors.forbidden() : errors.unauthorized();
    }

    let rawBody: unknown;
    try {
        rawBody = await request.json();
    } catch {
        return errors.badRequest('Invalid JSON request body');
    }

    try {
        const payload = parseBrandCreatePayload(rawBody);
        const brand = await createBrandAsAdmin(payload);
        purgePublicCache();

        const response = successResponse(brand, undefined, 201);
        response.headers.set('Cache-Control', 'no-store');
        return response;
    } catch (error) {
        if (error instanceof ReferenceCatalogValidationError) {
            return errors.badRequest(error.message, error.details);
        }
        if (error instanceof ReferenceCatalogConflictError) {
            return errors.conflict(error.message, error.details);
        }

        const safeError = error as { code?: string; message?: string } | null;
        console.error('Error creating brand:', {
            code: safeError?.code,
            message: safeError?.message ?? 'Unknown error',
        });
        return errors.internal('Failed to create brand');
    }
}
