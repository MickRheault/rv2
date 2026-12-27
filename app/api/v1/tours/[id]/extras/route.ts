export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

import { NextRequest } from 'next/server';
import { errors, successResponse } from '@/lib/api/response';
import { requireAuth } from '@/lib/api/middleware';
import { rateLimit } from '@/lib/api/rate-limit';
import { tourExtrasArraySchema } from '@/lib/validation/tours';
import { TourServiceError, tourService } from '@/services/tours';
import { purgePublicCache } from '@/lib/cache/purgePublicCache';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * PUT /api/v1/tours/[id]/extras
 * Atomically replace tour_extras for a tour (admin only).
 */
export async function PUT(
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
    const rawExtras = Array.isArray(body) ? body : body?.extras;
    const parsed = tourExtrasArraySchema.safeParse(rawExtras);
    if (!parsed.success) {
      return errors.badRequest(
        parsed.error.issues[0]?.message || 'Invalid tour extras payload',
        { extras: parsed.error.issues.map((issue) => issue.message) }
      );
    }

    const tour = await tourService.setTourExtras(id, parsed.data);
    purgePublicCache();
    return successResponse(tour);
  } catch (error) {
    if (error instanceof TourServiceError) {
      if (error.status === 404) return errors.notFound(error.message);
      if (error.status === 409) return errors.conflict(error.message);
      return errors.badRequest(error.message);
    }
    console.error('Error setting tour extras:', error);
    return errors.internal('Failed to set tour extras');
  }
}
