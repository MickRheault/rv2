export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedTourEditor } from '@/lib/auth/tour-auth';
import { TOUR_LEAD_STATUSES, type TourLeadStatus } from '@/lib/tours';
import { TourServiceError, tourService } from '@/services/tours';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const EXPORT_PAGE_SIZE = 500;
const MAX_EXPORT_ROWS = 10_000;

export async function GET(request: NextRequest) {
  if (!(await isAuthorizedTourEditor(request))) {
    return NextResponse.json(
      { error: 'Unauthorized' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const statusParam = searchParams.get('status')?.trim();
    const shopId = searchParams.get('shopId')?.trim() || undefined;
    const tourId = searchParams.get('tourId')?.trim() || undefined;
    const from = searchParams.get('from')?.trim() || undefined;
    const to = searchParams.get('to')?.trim() || undefined;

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

    const firstPage = await tourService.listTourLeads({
      status,
      shopId,
      tourId,
      from,
      to,
      limit: EXPORT_PAGE_SIZE,
      offset: 0,
    });

    if (firstPage.total > MAX_EXPORT_ROWS) {
      return NextResponse.json(
        {
          error: `Export exceeds the maximum of ${MAX_EXPORT_ROWS.toLocaleString()} matching leads (${firstPage.total.toLocaleString()} found). Narrow your filters before exporting.`,
        },
        { status: 422, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const allLeads = [...firstPage.leads];
    let offset = firstPage.leads.length;

    while (allLeads.length < firstPage.total && firstPage.leads.length > 0) {
      const nextPage = await tourService.listTourLeads({
        status,
        shopId,
        tourId,
        from,
        to,
        limit: EXPORT_PAGE_SIZE,
        offset,
      });

      if (nextPage.leads.length === 0) {
        break;
      }

      allLeads.push(...nextPage.leads);
      offset += nextPage.leads.length;

      if (allLeads.length > MAX_EXPORT_ROWS) {
        return NextResponse.json(
          {
            error: `Export exceeded the maximum of ${MAX_EXPORT_ROWS.toLocaleString()} leads while paginating. Narrow your filters before exporting.`,
          },
          { status: 422, headers: { 'Cache-Control': 'no-store' } }
        );
      }
    }

    const csv = tourService.formatTourLeadsCsv(allLeads);
    const filename = `gmr-tour-leads-${new Date().toISOString().slice(0, 10)}.csv`;

    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store, max-age=0',
      },
    });
  } catch (error) {
    if (error instanceof TourServiceError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    console.error('Error in GET /api/admin/tours/leads/export:', error);
    return NextResponse.json(
      { error: 'Failed to export tour leads CSV' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
