/**
 * @jest-environment node
 */

import { NextRequest } from 'next/server';

jest.mock('@/lib/auth/review-auth', () => ({
  isAuthorizedReviewEditor: jest.fn(),
  getReviewEditorUserId: jest.fn(),
}));

jest.mock('@/lib/cache/revalidateShopReviews', () => ({
  revalidateShopReviewCaches: jest.fn(),
}));

jest.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: jest.fn(),
}));

import {
  getReviewEditorUserId,
  isAuthorizedReviewEditor,
} from '@/lib/auth/review-auth';
import { revalidateShopReviewCaches } from '@/lib/cache/revalidateShopReviews';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { GET as listReviews, POST as createReview } from '@/app/api/admin/reviews/route';
import {
  GET as getReview,
  PATCH as updateReview,
  DELETE as deleteReview,
} from '@/app/api/admin/reviews/[id]/route';
import { POST as uploadPhoto } from '@/app/api/admin/reviews/upload-photo/route';
import { shopReviewsService } from '@/services/shop-reviews';

const SHOP_ID = '27795424-04f1-4188-aa4d-bd92340d80df';
const REVIEW_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

const mockShopRow = {
  id: SHOP_ID,
  provider_name: 'Hung Motorbike',
  slug: 'hung-motorbike',
  full_address: '17 Bat Dan, Hanoi',
  phone: '0865874740',
  website: 'https://hungmotorbike.example.com',
  cities: {
    name: 'Hanoi',
    slug: 'hanoi',
    provinces: {
      name: 'Hanoi',
      countries: { name: 'Vietnam', code: 'VN' },
    },
  },
};

function makeReviewRow(overrides: Record<string, unknown> = {}) {
  return {
    id: REVIEW_ID,
    shop_id: SHOP_ID,
    slug: 'hung-motorbike-hanoi',
    status: 'draft',
    title: 'Hung Motorbike Hanoi Review',
    verdict: 'Solid bikes and clear deposit terms.',
    body_markdown: '## Booking\nSmooth pickup in Old Quarter.',
    review_type: 'rented',
    author_name: 'Mick',
    author_title: 'Founder',
    visit_date: '2026-11-20',
    disclosure_type: 'independent',
    disclosure_note: null,
    photos: [],
    published_at: null,
    first_published_at: null,
    created_at: '2026-12-10T10:00:00Z',
    updated_at: '2026-12-10T10:00:00Z',
    rental_shops: mockShopRow,
    ...overrides,
  };
}

describe('Admin Shop Reviews API authorization & lifecycle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (isAuthorizedReviewEditor as jest.Mock).mockResolvedValue(true);
    (getReviewEditorUserId as jest.Mock).mockResolvedValue('admin-user-1');
  });

  it('rejects unauthorized callers with 401 across all admin review routes', async () => {
    (isAuthorizedReviewEditor as jest.Mock).mockResolvedValue(false);

    const getListRes = await listReviews(
      new NextRequest('http://localhost:3000/api/admin/reviews')
    );
    expect(getListRes.status).toBe(401);

    const postRes = await createReview(
      new NextRequest('http://localhost:3000/api/admin/reviews', {
        method: 'POST',
        body: JSON.stringify({ shopId: SHOP_ID, title: 'Draft' }),
      })
    );
    expect(postRes.status).toBe(401);

    const getOneRes = await getReview(
      new NextRequest(`http://localhost:3000/api/admin/reviews/${REVIEW_ID}`),
      { params: Promise.resolve({ id: REVIEW_ID }) }
    );
    expect(getOneRes.status).toBe(401);

    const patchRes = await updateReview(
      new NextRequest(`http://localhost:3000/api/admin/reviews/${REVIEW_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'published' }),
      }),
      { params: Promise.resolve({ id: REVIEW_ID }) }
    );
    expect(patchRes.status).toBe(401);

    const delRes = await deleteReview(
      new NextRequest(`http://localhost:3000/api/admin/reviews/${REVIEW_ID}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: REVIEW_ID }) }
    );
    expect(delRes.status).toBe(401);

    const uploadRes = await uploadPhoto(
      new NextRequest('http://localhost:3000/api/admin/reviews/upload-photo', {
        method: 'POST',
      })
    );
    expect(uploadRes.status).toBe(401);
  });

  it('triggers immediate warm-cache invalidation on publish and unpublish, but not on draft-only edits', async () => {
    const draftRow = makeReviewRow({ status: 'draft' });
    const publishedRow = makeReviewRow({
      status: 'published',
      published_at: '2026-12-10T12:00:00Z',
      first_published_at: '2026-12-10T12:00:00Z',
    });
    const unpublishedRow = makeReviewRow({
      status: 'draft',
      published_at: '2026-12-10T12:00:00Z',
      first_published_at: '2026-12-10T12:00:00Z',
    });

    const singleMock = jest
      .fn()
      .mockResolvedValueOnce({ data: draftRow, error: null })
      .mockResolvedValueOnce({ data: publishedRow, error: null })
      .mockResolvedValueOnce({ data: unpublishedRow, error: null });

    const maybeSingleMock = jest
      .fn()
      .mockResolvedValueOnce({ data: draftRow, error: null }) // draft -> draft
      .mockResolvedValueOnce({ data: draftRow, error: null }) // draft -> published
      .mockResolvedValueOnce({ data: publishedRow, error: null }); // published -> draft

    const updateBuilder = {
      eq: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      single: singleMock,
    };
    const selectBuilder = {
      eq: jest.fn().mockReturnThis(),
      neq: jest.fn().mockReturnThis(),
      maybeSingle: maybeSingleMock,
    };

    (getSupabaseAdmin as jest.Mock).mockReturnValue({
      from: jest.fn(() => ({
        select: jest.fn(() => selectBuilder),
        update: jest.fn(() => updateBuilder),
      })),
    });

    // 1. Draft -> Draft: no public cache purge needed
    await shopReviewsService.updateReview(REVIEW_ID, { title: 'Updated draft' }, 'admin-1');
    expect(revalidateShopReviewCaches).not.toHaveBeenCalled();

    // 2. Draft -> Published: invalidates article, shop page, and sitemap immediately
    await shopReviewsService.updateReview(REVIEW_ID, { status: 'published' }, 'admin-1');
    expect(revalidateShopReviewCaches).toHaveBeenCalledTimes(1);
    expect(revalidateShopReviewCaches).toHaveBeenCalledWith({
      slug: 'hung-motorbike-hanoi',
      previousSlug: 'hung-motorbike-hanoi',
      shopId: SHOP_ID,
      shopUrl: '/shop/vietnam/hanoi/hung-motorbike',
    });

    // 3. Published -> Draft (Unpublish): invalidates article (now 404), shop teaser, and sitemap
    await shopReviewsService.updateReview(REVIEW_ID, { status: 'draft' }, 'admin-1');
    expect(revalidateShopReviewCaches).toHaveBeenCalledTimes(2);
    expect(revalidateShopReviewCaches).toHaveBeenLastCalledWith({
      slug: 'hung-motorbike-hanoi',
      previousSlug: 'hung-motorbike-hanoi',
      shopId: SHOP_ID,
      shopUrl: '/shop/vietnam/hanoi/hung-motorbike',
    });
  });

  it('blocks slug edits once a review has been published (slugLocked)', async () => {
    const previouslyPublishedRow = makeReviewRow({
      status: 'draft',
      first_published_at: '2026-12-10T12:00:00Z',
    });

    (getSupabaseAdmin as jest.Mock).mockReturnValue({
      from: jest.fn(() => ({
        select: jest.fn(() => ({
          eq: jest.fn().mockReturnThis(),
          maybeSingle: jest.fn().mockResolvedValue({
            data: previouslyPublishedRow,
            error: null,
          }),
        })),
      })),
    });

    const patchRes = await updateReview(
      new NextRequest(`http://localhost:3000/api/admin/reviews/${REVIEW_ID}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slug: 'new-different-slug' }),
      }),
      { params: Promise.resolve({ id: REVIEW_ID }) }
    );

    expect(patchRes.status).toBe(400);
    const body = await patchRes.json();
    expect(body.error).toMatch(/locked/i);
  });

  it('validates photo upload MIME types and uploads valid compressed WebP images', async () => {
    const uploadMock = jest.fn().mockResolvedValue({ error: null });
    const getPublicUrlMock = jest.fn().mockReturnValue({
      data: { publicUrl: 'https://proj.supabase.co/storage/v1/object/public/shop-review-photos/photo.webp' },
    });

    (getSupabaseAdmin as jest.Mock).mockReturnValue({
      storage: {
        from: jest.fn(() => ({
          upload: uploadMock,
          getPublicUrl: getPublicUrlMock,
        })),
      },
    });

    // Reject non-image MIME type
    const badForm = new FormData();
    badForm.append('shopId', SHOP_ID);
    badForm.append('file', new Blob(['not an image'], { type: 'text/plain' }), 'notes.txt');
    const badRes = await uploadPhoto(
      new NextRequest('http://localhost:3000/api/admin/reviews/upload-photo', {
        method: 'POST',
        body: badForm,
      })
    );
    expect(badRes.status).toBe(400);

    // Accept valid WebP upload
    const goodForm = new FormData();
    goodForm.append('shopId', SHOP_ID);
    goodForm.append('file', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/webp' }), 'bike.webp');
    const goodRes = await uploadPhoto(
      new NextRequest('http://localhost:3000/api/admin/reviews/upload-photo', {
        method: 'POST',
        body: goodForm,
      })
    );
    expect(goodRes.status).toBe(201);
    const data = await goodRes.json();
    expect(data.url).toContain('shop-review-photos');
    expect(uploadMock).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^${SHOP_ID}/.*\\.webp$`)),
      expect.any(Buffer),
      expect.objectContaining({
        contentType: 'image/webp',
        cacheControl: '31536000',
      })
    );
  });
});
