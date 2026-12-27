export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedTourEditor } from '@/lib/auth/tour-auth';
import { tourLeadAdminUpdateSchema } from '@/lib/validation/tour-leads';
import { TourServiceError, tourService } from '@/services/tours';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ leadId: string }> }
) {
  if (!(await isAuthorizedTourEditor(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { leadId } = await context.params;
    if (!UUID_REGEX.test(leadId)) {
      return NextResponse.json({ error: 'Invalid leadId' }, { status: 400 });
    }

    const lead = await tourService.getTourLeadById(leadId);
    if (!lead) {
      return NextResponse.json({ error: 'Tour lead not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, lead });
  } catch (error) {
    if (error instanceof TourServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error in GET /api/admin/tours/leads/[leadId]:', error);
    return NextResponse.json({ error: 'Failed to load tour lead' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ leadId: string }> }
) {
  if (!(await isAuthorizedTourEditor(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { leadId } = await context.params;
    if (!UUID_REGEX.test(leadId)) {
      return NextResponse.json({ error: 'Invalid leadId' }, { status: 400 });
    }

    const body = await request.json();
    const parsed = tourLeadAdminUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || 'Invalid lead update payload',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const lead = await tourService.updateTourLead(leadId, parsed.data);
    return NextResponse.json({ success: true, lead });
  } catch (error) {
    if (error instanceof TourServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error in PATCH /api/admin/tours/leads/[leadId]:', error);
    return NextResponse.json({ error: 'Failed to update tour lead' }, { status: 500 });
  }
}
