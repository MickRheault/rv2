export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedTourEditor } from '@/lib/auth/tour-auth';
import { TOUR_LEAD_STATUSES, type TourLeadStatus } from '@/lib/tours';
import { TourServiceError, tourService } from '@/services/tours';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: NextRequest) {
  if (!(await isAuthorizedTourEditor(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const statusParam = searchParams.get('status')?.trim();
    const shopId = searchParams.get('shopId')?.trim() || undefined;
    const tourId = searchParams.get('tourId')?.trim() || undefined;
    const from = searchParams.get('from')?.trim() || undefined;
    const to = searchParams.get('to')?.trim() || undefined;
    const limitParam = searchParams.get('limit');
    const offsetParam = searchParams.get('offset');

    let status: TourLeadStatus | undefined;
    if (statusParam && statusParam !== 'all') {
      if (!TOUR_LEAD_STATUSES.includes(statusParam as TourLeadStatus)) {
        return NextResponse.json({ error: 'Invalid status filter' }, { status: 400 });
      }
      status = statusParam as TourLeadStatus;
    }

    if (shopId && !UUID_REGEX.test(shopId)) {
      return NextResponse.json({ error: 'Invalid shopId' }, { status: 400 });
    }
    if (tourId && !UUID_REGEX.test(tourId)) {
      return NextResponse.json({ error: 'Invalid tourId' }, { status: 400 });
    }
    if (from && !DATE_REGEX.test(from)) {
      return NextResponse.json({ error: 'Invalid from date (use YYYY-MM-DD)' }, { status: 400 });
    }
    if (to && !DATE_REGEX.test(to)) {
      return NextResponse.json({ error: 'Invalid to date (use YYYY-MM-DD)' }, { status: 400 });
    }

    const limit = limitParam ? Number.parseInt(limitParam, 10) : 100;
    const offset = offsetParam ? Number.parseInt(offsetParam, 10) : 0;

    const result = await tourService.listTourLeads({
      status,
      shopId,
      tourId,
      from,
      to,
      limit: Number.isFinite(limit) ? limit : 100,
      offset: Number.isFinite(offset) ? offset : 0,
    });

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (error) {
    if (error instanceof TourServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error in GET /api/admin/tours/leads:', error);
    return NextResponse.json({ error: 'Failed to load tour leads' }, { status: 500 });
  }
}
