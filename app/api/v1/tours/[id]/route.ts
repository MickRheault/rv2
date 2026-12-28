export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

import { NextRequest } from 'next/server';
import { errors, successResponse } from '@/lib/api/response';
import { requireAuth } from '@/lib/api/middleware';
import { rateLimit } from '@/lib/api/rate-limit';
import { tourPatchSchema } from '@/lib/validation/tours';
import { TourServiceError, tourService } from '@/services/tours';
import { purgePublicCache } from '@/lib/cache/purgePublicCache';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/v1/tours/[id]
 * Get a tour by UUID or slug.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const rateLimitResult = rateLimit(request, 100, 60 * 1000);
  if (!rateLimitResult.allowed) {
    return errors.rateLimited();
  }

  const auth = await requireAuth(request);
  if (!auth.authorized) {
    return errors.unauthorized();
  }

  try {
    const { id } = await context.params;
    const isAdmin =
      auth.apiKeyType === 'admin' ||
      (Boolean(auth.userId) && (await requireAuth(request, 'system.manage')).authorized);

    const tour = await tourService.getTourByIdOrSlug(id, { publicOnly: !isAdmin });
    if (!tour) {
      return errors.notFound('Tour not found');
    }

    return successResponse(tour);
  } catch (error) {
    if (error instanceof TourServiceError) {
      return errors.badRequest(error.message);
    }
    console.error('Error fetching tour:', error);
    return errors.internal('Failed to fetch tour');
  }
}

async function handleUpdate(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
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
    const { id } = await context.params;
    if (!UUID_REGEX.test(id)) {
      return errors.badRequest('Tour ID must be a valid UUID');
    }

    const body = await request.json();
    const parsed = tourPatchSchema.safeParse(body);
    if (!parsed.success) {
      return errors.badRequest(
        parsed.error.issues[0]?.message || 'Invalid tour update payload',
        parsed.error.flatten().fieldErrors
      );
    }

    const tour = await tourService.saveTourWithPricing({
      ...parsed.data,
      id,
    });
    purgePublicCache();
    return successResponse(tour);
  } catch (error) {
    if (error instanceof TourServiceError) {
      if (error.status === 404) return errors.notFound(error.message);
      if (error.status === 409) return errors.conflict(error.message);
      return errors.badRequest(error.message);
    }
    console.error('Error updating tour:', error);
    return errors.internal('Failed to update tour');
  }
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return handleUpdate(request, context);
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return handleUpdate(request, context);
}

/**
 * DELETE /api/v1/tours/[id]
 * Delete a tour (admin only).
 */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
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
    const { id } = await context.params;
    if (!UUID_REGEX.test(id)) {
      return errors.badRequest('Tour ID must be a valid UUID');
    }

    const result = await tourService.deleteTour(id);
    purgePublicCache();
    return successResponse(result);
  } catch (error) {
    if (error instanceof TourServiceError) {
      if (error.status === 404) return errors.notFound(error.message);
      return errors.badRequest(error.message);
    }
    console.error('Error deleting tour:', error);
    return errors.internal('Failed to delete tour');
  }
}
