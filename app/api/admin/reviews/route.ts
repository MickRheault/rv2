export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import {
  getReviewEditorUserId,
  isAuthorizedReviewEditor,
} from '@/lib/auth/review-auth';
import {
  SHOP_REVIEW_STATUSES,
  shopReviewPayloadSchema,
  type ShopReviewStatus,
} from '@/lib/shop-reviews';
import { ShopReviewError, shopReviewsService } from '@/services/shop-reviews';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  if (!(await isAuthorizedReviewEditor(request))) {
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
      const counts = await shopReviewsService.getReviewCountsByShopIds(shopIds);
      return NextResponse.json({ success: true, counts });
    }

    const shopId = searchParams.get('shopId')?.trim() || undefined;
    if (shopId && !UUID_REGEX.test(shopId)) {
      return NextResponse.json({ error: 'Invalid shopId' }, { status: 400 });
    }

    const statusParam = searchParams.get('status')?.trim();
    let status: ShopReviewStatus | undefined;
    if (statusParam && statusParam !== 'all') {
      if (!SHOP_REVIEW_STATUSES.includes(statusParam as ShopReviewStatus)) {
        return NextResponse.json({ error: 'Invalid status filter' }, { status: 400 });
      }
      status = statusParam as ShopReviewStatus;
    }

    const [reviews, shop] = await Promise.all([
      shopReviewsService.listReviewsForAdmin({ shopId, status }),
      shopId ? shopReviewsService.getShopSummaryForReview(shopId) : Promise.resolve(null),
    ]);

    return NextResponse.json({
      success: true,
      reviews,
      ...(shopId ? { shop } : {}),
    });
  } catch (error) {
    if (error instanceof ShopReviewError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error fetching admin shop reviews:', error);
    return NextResponse.json(
      { error: 'Failed to fetch shop reviews' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  if (!(await isAuthorizedReviewEditor(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = shopReviewPayloadSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Invalid review payload',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    if (!parsed.data.shopId) {
      return NextResponse.json(
        { error: 'shopId is required to create a review' },
        { status: 400 }
      );
    }

    const actorId = await getReviewEditorUserId();
    const review = await shopReviewsService.createReview(
      {
        shopId: parsed.data.shopId,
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

    return NextResponse.json({ success: true, review }, { status: 201 });
  } catch (error) {
    if (error instanceof ShopReviewError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error creating admin shop review:', error);
    return NextResponse.json(
      { error: 'Failed to create shop review' },
      { status: 500 }
    );
  }
}
