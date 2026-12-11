export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedReviewEditor } from '@/lib/auth/review-auth';
import {
  SHOP_REVIEW_ALLOWED_IMAGE_MIME_TYPES,
  SHOP_REVIEW_MAX_PHOTO_BYTES,
} from '@/lib/shop-reviews';
import { ShopReviewError, shopReviewsService } from '@/services/shop-reviews';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  if (!(await isAuthorizedReviewEditor(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const shopIdRaw = formData.get('shopId');

    if (typeof shopIdRaw !== 'string' || !UUID_REGEX.test(shopIdRaw.trim())) {
      return NextResponse.json({ error: 'Valid shopId is required' }, { status: 400 });
    }

    if (!(file instanceof Blob)) {
      return NextResponse.json({ error: 'Image file is required' }, { status: 400 });
    }

    if (
      !SHOP_REVIEW_ALLOWED_IMAGE_MIME_TYPES.includes(
        file.type as (typeof SHOP_REVIEW_ALLOWED_IMAGE_MIME_TYPES)[number]
      )
    ) {
      return NextResponse.json(
        { error: 'Unsupported image format. Use WebP, JPEG, PNG, or AVIF.' },
        { status: 400 }
      );
    }

    if (file.size <= 0 || file.size > SHOP_REVIEW_MAX_PHOTO_BYTES) {
      return NextResponse.json(
        { error: 'Image must be non-empty and under 5 MB.' },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const result = await shopReviewsService.uploadReviewPhoto({
      fileBuffer: Buffer.from(arrayBuffer),
      contentType: file.type,
      shopId: shopIdRaw.trim(),
    });

    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    if (error instanceof ShopReviewError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error uploading review photo:', error);
    return NextResponse.json(
      { error: 'Failed to upload review photo' },
      { status: 500 }
    );
  }
}
