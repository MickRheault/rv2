export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedTourEditor } from '@/lib/auth/tour-auth';
import { tourPatchSchema } from '@/lib/validation/tours';
import { TourServiceError, tourService } from '@/services/tours';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ tourId: string }> }
) {
  if (!(await isAuthorizedTourEditor(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { tourId } = await context.params;
    if (!UUID_REGEX.test(tourId)) {
      return NextResponse.json({ error: 'Invalid tourId' }, { status: 400 });
    }

    const tour = await tourService.getAdminTourById(tourId);
    if (!tour) {
      return NextResponse.json({ error: 'Tour not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, tour });
  } catch (error) {
    if (error instanceof TourServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error in GET /api/admin/tours/[tourId]:', error);
    return NextResponse.json({ error: 'Failed to load tour' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ tourId: string }> }
) {
  if (!(await isAuthorizedTourEditor(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { tourId } = await context.params;
    if (!UUID_REGEX.test(tourId)) {
      return NextResponse.json({ error: 'Invalid tourId' }, { status: 400 });
    }

    const body = await request.json();
    const parsed = tourPatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || 'Invalid tour update payload',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const tour = await tourService.saveTourWithPricing({
      ...parsed.data,
      id: tourId,
    });

    return NextResponse.json({ success: true, tour });
  } catch (error) {
    if (error instanceof TourServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error in PATCH /api/admin/tours/[tourId]:', error);
    return NextResponse.json({ error: 'Failed to update tour' }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ tourId: string }> }
) {
  if (!(await isAuthorizedTourEditor(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { tourId } = await context.params;
    if (!UUID_REGEX.test(tourId)) {
      return NextResponse.json({ error: 'Invalid tourId' }, { status: 400 });
    }

    const result = await tourService.deleteTour(tourId);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof TourServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error in DELETE /api/admin/tours/[tourId]:', error);
    return NextResponse.json({ error: 'Failed to delete tour' }, { status: 500 });
  }
}
