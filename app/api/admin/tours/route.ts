export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedTourEditor } from '@/lib/auth/tour-auth';
import { TOUR_STATUSES, type TourStatus } from '@/lib/tours';
import { TourServiceError, tourService } from '@/services/tours';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  if (!(await isAuthorizedTourEditor(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const countsForShopIdsParam = searchParams.get('countsForShopIds');

    if (countsForShopIdsParam !== null) {
      const shopIds = countsForShopIdsParam
        .split(',')
        .map((id) => id.trim())
        .filter((id) => UUID_REGEX.test(id));
      const counts = await tourService.getTourCountsByShopIds(shopIds);
      return NextResponse.json({ success: true, counts });
    }

    const shopId = searchParams.get('shopId')?.trim() || undefined;
    if (shopId && !UUID_REGEX.test(shopId)) {
      return NextResponse.json({ error: 'Invalid shopId' }, { status: 400 });
    }

    const statusParam = searchParams.get('status')?.trim();
    let status: TourStatus | undefined;
    if (statusParam && statusParam !== 'all') {
      if (!TOUR_STATUSES.includes(statusParam as TourStatus)) {
        return NextResponse.json({ error: 'Invalid status filter' }, { status: 400 });
      }
      status = statusParam as TourStatus;
    }

    const result = await tourService.listTours({ shopId, status, publicOnly: false });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof TourServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error in GET /api/admin/tours:', error);
    return NextResponse.json({ error: 'Failed to load tours' }, { status: 500 });
  }
}
