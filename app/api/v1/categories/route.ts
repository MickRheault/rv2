export const dynamic = 'force-dynamic';

import { NextRequest } from 'next/server';
import { successResponse, errors } from '@/lib/api/response';
import { requireAuth } from '@/lib/api/middleware';
import { rateLimit, getRateLimitHeaders } from '@/lib/api/rate-limit';
import { categoryService } from '@/services/categories';
import { purgePublicCache, PUBLIC_EDGE_CACHE_CONTROL } from '@/lib/cache/purgePublicCache';
import {
    createCategoryAsAdmin,
    isForbiddenAuthResult,
    parseCategoryCreatePayload,
    ReferenceCatalogConflictError,
    ReferenceCatalogValidationError,
} from '@/lib/api/reference-catalog';

/**
 * GET /api/v1/categories
 * List all categories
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
        const categories = await categoryService.getCategories();

        const response = successResponse(categories, {
            total: categories.length,
        });

        // Add rate limit headers
        const headers = getRateLimitHeaders(rateLimitResult.remaining, rateLimitResult.resetAt);
        Object.entries(headers).forEach(([key, value]) => {
            response.headers.set(key, value);
        });

        // Bypass edge cache for admin callers or explicit cache-bust requests;
        // otherwise cache read-only categories for 24 hours at edge.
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
        console.error('Error fetching categories:', {
            message: error instanceof Error ? error.message : 'Unknown error',
        });
        return errors.internal('Failed to fetch categories');
    }
}

/**
 * POST /api/v1/categories
 * Create a new category (admin only)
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
        const payload = parseCategoryCreatePayload(rawBody);
        const category = await createCategoryAsAdmin(payload);
        purgePublicCache();

        const response = successResponse(category, undefined, 201);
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
        console.error('Error creating category:', {
            code: safeError?.code,
            message: safeError?.message ?? 'Unknown error',
        });
        return errors.internal('Failed to create category');
    }
}
