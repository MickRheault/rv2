export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedTourEditor } from '@/lib/auth/tour-auth';
import { tourSaveSchema } from '@/lib/validation/tours';
import { TourServiceError, tourService } from '@/services/tours';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ shopId: string }> }
) {
  if (!(await isAuthorizedTourEditor(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { shopId } = await context.params;
    if (!UUID_REGEX.test(shopId)) {
      return NextResponse.json({ error: 'Invalid shopId' }, { status: 400 });
    }

    const { shop, tours } = await tourService.getAdminToursForShop(shopId);
    if (!shop) {
      return NextResponse.json({ error: 'Shop not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, shop, tours });
  } catch (error) {
    if (error instanceof TourServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error in GET /api/admin/shops/[shopId]/tours:', error);
    return NextResponse.json({ error: 'Failed to load shop tours' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ shopId: string }> }
) {
  if (!(await isAuthorizedTourEditor(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { shopId } = await context.params;
    if (!UUID_REGEX.test(shopId)) {
      return NextResponse.json({ error: 'Invalid shopId' }, { status: 400 });
    }

    const body = await request.json();
    const parsed = tourSaveSchema.safeParse({
      ...body,
      shop_id: shopId,
    });

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || 'Invalid tour payload',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const tour = await tourService.saveTourWithPricing({
      ...parsed.data,
      shop_id: shopId,
    });

    return NextResponse.json({ success: true, tour }, { status: 201 });
  } catch (error) {
    if (error instanceof TourServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error in POST /api/admin/shops/[shopId]/tours:', error);
    return NextResponse.json({ error: 'Failed to create tour' }, { status: 500 });
  }
}
