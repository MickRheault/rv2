export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

import { NextRequest } from 'next/server';
import {
  errors,
  parsePaginationParams,
  successResponse,
} from '@/lib/api/response';
import { requireAuth } from '@/lib/api/middleware';
import { getRateLimitHeaders, rateLimit } from '@/lib/api/rate-limit';
import { TOUR_STATUSES, type TourStatus } from '@/lib/tours';
import { tourSaveSchema } from '@/lib/validation/tours';
import { TourServiceError, tourService } from '@/services/tours';
import { purgePublicCache } from '@/lib/cache/purgePublicCache';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/v1/tours
 * List tours with optional shopId and status filters.
 */
export async function GET(request: NextRequest) {
  const rateLimitResult = rateLimit(request, 100, 60 * 1000);
  if (!rateLimitResult.allowed) {
    return errors.rateLimited();
  }

  const auth = await requireAuth(request);
  if (!auth.authorized) {
    return errors.unauthorized();
  }

  try {
    const { searchParams } = new URL(request.url);
    const { limit, offset } = parsePaginationParams(searchParams);
    const shopId = searchParams.get('shopId')?.trim() || undefined;
    const statusParam = searchParams.get('status')?.trim();

    if (shopId && !UUID_REGEX.test(shopId)) {
      return errors.badRequest('Invalid shopId UUID');
    }

    let status: TourStatus | undefined;
    if (statusParam) {
      if (!TOUR_STATUSES.includes(statusParam as TourStatus)) {
        return errors.badRequest('Invalid status. Expected draft, active, or unavailable.');
      }
      status = statusParam as TourStatus;
    }

    const isAdmin =
      auth.apiKeyType === 'admin' ||
      (Boolean(auth.userId) && (await requireAuth(request, 'system.manage')).authorized);

    const result = await tourService.listTours({
      shopId,
      status,
      limit,
      offset,
      publicOnly: !isAdmin,
    });

    const response = successResponse(result.tours, {
      total: result.total,
      limit,
      offset,
    });
    const headers = getRateLimitHeaders(rateLimitResult.remaining, rateLimitResult.resetAt);
    Object.entries(headers).forEach(([k, v]) => response.headers.set(k, v));
    return response;
  } catch (error) {
    if (error instanceof TourServiceError) {
      return errors.badRequest(error.message);
    }
    console.error('Error fetching tours:', error);
    return errors.internal('Failed to fetch tours');
  }
}

/**
 * POST /api/v1/tours
 * Create a tour atomically with optional prices and extras (admin only).
 */
export async function POST(request: NextRequest) {
  const rateLimitResult = rateLimit(request, 50, 60 * 1000);
  if (!rateLimitResult.allowed) {
    return errors.rateLimited();
  }

  const auth = await requireAuth(request, 'system.manage');
  if (!auth.authorized) {
    return auth.error === 'Insufficient permissions'
      ? errors.forbidden()
      : errors.unauthorized();
  }

  try {
    const body = await request.json();
    const parsed = tourSaveSchema.safeParse(body);
    if (!parsed.success) {
      return errors.badRequest(
        parsed.error.issues[0]?.message || 'Invalid tour payload',
        parsed.error.flatten().fieldErrors
      );
    }

    if (!parsed.data.shop_id) {
      return errors.badRequest('shop_id is required');
    }

    const tour = await tourService.saveTourWithPricing(parsed.data);
    purgePublicCache();
    return successResponse(tour, undefined, 201);
  } catch (error) {
    if (error instanceof TourServiceError) {
      if (error.status === 404) return errors.notFound(error.message);
      if (error.status === 409) return errors.conflict(error.message);
      return errors.badRequest(error.message);
    }
    console.error('Error creating tour:', error);
    return errors.internal('Failed to create tour');
  }
}
