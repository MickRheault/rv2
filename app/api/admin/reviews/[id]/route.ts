export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import {
  getReviewEditorUserId,
  isAuthorizedReviewEditor,
} from '@/lib/auth/review-auth';
import { shopReviewPayloadSchema } from '@/lib/shop-reviews';
import { ShopReviewError, shopReviewsService } from '@/services/shop-reviews';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthorizedReviewEditor(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    if (!UUID_REGEX.test(id)) {
      return NextResponse.json({ error: 'Invalid review ID' }, { status: 400 });
    }

    const review = await shopReviewsService.getReviewByIdForAdmin(id);
    if (!review) {
      return NextResponse.json({ error: 'Review not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, review });
  } catch (error) {
    if (error instanceof ShopReviewError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error fetching admin shop review:', error);
    return NextResponse.json(
      { error: 'Failed to fetch shop review' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthorizedReviewEditor(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    if (!UUID_REGEX.test(id)) {
      return NextResponse.json({ error: 'Invalid review ID' }, { status: 400 });
    }

    const body = await request.json();
    const parsed = shopReviewPayloadSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Invalid review update payload',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const actorId = await getReviewEditorUserId();
    const review = await shopReviewsService.updateReview(
      id,
      {
        slug: parsed.data.slug,
        status: parsed.data.status,
        title: parsed.data.title,
        verdict: parsed.data.verdict,
        bodyMarkdown: parsed.data.bodyMarkdown,
        reviewType: parsed.data.reviewType,
        authorName: parsed.data.authorName,
        authorTitle: parsed.data.authorTitle,
        visitDate: parsed.data.visitDate,
        disclosureType: parsed.data.disclosureType,
        disclosureNote: parsed.data.disclosureNote,
        photos: parsed.data.photos,
      },
      actorId
    );

    return NextResponse.json({ success: true, review });
  } catch (error) {
    if (error instanceof ShopReviewError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error updating admin shop review:', error);
    return NextResponse.json(
      { error: 'Failed to update shop review' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthorizedReviewEditor(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    if (!UUID_REGEX.test(id)) {
      return NextResponse.json({ error: 'Invalid review ID' }, { status: 400 });
    }

    const result = await shopReviewsService.deleteReview(id);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof ShopReviewError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error deleting admin shop review:', error);
    return NextResponse.json(
      { error: 'Failed to delete shop review' },
      { status: 500 }
    );
  }
}
