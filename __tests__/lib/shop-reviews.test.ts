/**
 * @jest-environment node
 */

jest.mock('next/cache', () => ({
  revalidatePath: jest.fn(),
  revalidateTag: jest.fn(),
}));

jest.mock('@/services/shops', () => ({
  clearAllTtlCaches: jest.fn(),
}));

import { revalidatePath, revalidateTag } from 'next/cache';
import { clearAllTtlCaches } from '@/services/shops';
import {
  buildSuggestedReviewSlug,
  formatDatedPricingDisclaimer,
  getCoverPhoto,
  isValidReviewSlug,
  normalizeReviewSlug,
  parseShopReviewPhotos,
  shopReviewPayloadSchema,
  validateReviewForPublish,
} from '@/lib/shop-reviews';
import {
  getShopReviewsByShopTag,
  getShopReviewSlugTag,
  revalidateShopReviewCaches,
  SHOP_REVIEWS_SITEMAP_TAG,
  SHOP_REVIEWS_TAG,
} from '@/lib/cache/revalidateShopReviews';

describe('lib/shop-reviews', () => {
  it('normalizes accented, Vietnamese, and punctuated slugs safely', () => {
    expect(normalizeReviewSlug('Gia Hưng Motorbike Rental!')).toBe(
      'gia-hung-motorbike-rental'
    );
    expect(normalizeReviewSlug('  Đà Nẵng — Mr-Good Bikes  ')).toBe(
      'da-nang-mr-good-bikes'
    );
    expect(isValidReviewSlug('riders-corner-chiang-mai')).toBe(true);
    expect(isValidReviewSlug('a')).toBe(false);
    expect(isValidReviewSlug('Bad Slug')).toBe(false);
  });

  it('builds suggested review slugs without duplicating city name', () => {
    expect(buildSuggestedReviewSlug('riders-corner-chiang-mai', 'Riders Corner', 'Chiang Mai')).toBe(
      'riders-corner-chiang-mai'
    );
    expect(buildSuggestedReviewSlug('hung-motorbike', 'Hung Motorbike', 'Hanoi')).toBe(
      'hung-motorbike-hanoi'
    );
  });

  it('requires only title, slug, and bodyMarkdown to publish (all metadata optional)', () => {
    expect(
      validateReviewForPublish({
        title: 'Hung Motorbike Review',
        slug: 'hung-motorbike-hanoi',
        bodyMarkdown: 'Rented a Honda Air Blade for 3 days.',
      })
    ).toEqual({ valid: true, errors: [] });

    const missing = validateReviewForPublish({
      title: '   ',
      slug: '',
      bodyMarkdown: '',
    });
    expect(missing.valid).toBe(false);
    expect(missing.errors).toHaveLength(3);
  });

  it('allows all optional editorial fields to be empty/null in payload schema', () => {
    const parsed = shopReviewPayloadSchema.safeParse({
      shopId: '27795424-04f1-4188-aa4d-bd92340d80df',
      title: 'Minimal Review',
      slug: 'minimal-review',
      bodyMarkdown: 'Just the facts.',
      verdict: '',
      reviewType: null,
      authorName: '',
      authorTitle: '',
      visitDate: '',
      disclosureType: null,
      disclosureNote: '',
      photos: [],
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.verdict).toBeNull();
      expect(parsed.data.reviewType).toBeNull();
      expect(parsed.data.authorName).toBeNull();
      expect(parsed.data.visitDate).toBeNull();
      expect(parsed.data.disclosureType).toBeNull();
      expect(parsed.data.disclosureNote).toBeNull();
    }
  });

  it('parses valid photos, drops invalid URLs, and resolves cover photo', () => {
    const photos = parseShopReviewPhotos([
      { url: 'https://cdn.example.com/1.webp', alt: 'Bike', isCover: false },
      { url: 'javascript:alert(1)', alt: 'Bad' },
      { url: 'https://cdn.example.com/2.webp', alt: 'Shop front', isCover: true },
    ]);

    expect(photos).toHaveLength(2);
    expect(getCoverPhoto(photos)?.url).toBe('https://cdn.example.com/2.webp');
  });

  it('formats dated pricing disclaimer with and without visitDate', () => {
    expect(formatDatedPricingDisclaimer('2026-11-15')).toContain('November 15, 2026');
    expect(formatDatedPricingDisclaimer('2026-11-15')).toContain('dated observations');
    expect(formatDatedPricingDisclaimer(null)).toContain('dated observations');
  });
});

describe('revalidateShopReviewCaches', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('invalidates article, previous slug, shop page, sitemap, and TTL caches immediately', () => {
    revalidateShopReviewCaches({
      slug: 'riders-corner-rental',
      previousSlug: 'riders-corner-draft',
      shopId: 'shop-123',
      shopUrl: '/shop/thailand/chiang-mai/riders-corner-chiang-mai',
    });

    expect(clearAllTtlCaches).toHaveBeenCalledTimes(1);
    expect(revalidateTag).toHaveBeenCalledWith(SHOP_REVIEWS_TAG, { expire: 0 });
    expect(revalidateTag).toHaveBeenCalledWith(SHOP_REVIEWS_SITEMAP_TAG, { expire: 0 });
    expect(revalidateTag).toHaveBeenCalledWith(
      getShopReviewSlugTag('riders-corner-rental'),
      { expire: 0 }
    );
    expect(revalidateTag).toHaveBeenCalledWith(
      getShopReviewSlugTag('riders-corner-draft'),
      { expire: 0 }
    );
    expect(revalidateTag).toHaveBeenCalledWith(
      getShopReviewsByShopTag('shop-123'),
      { expire: 0 }
    );

    expect(revalidatePath).toHaveBeenCalledWith('/reviews/riders-corner-rental');
    expect(revalidatePath).toHaveBeenCalledWith('/reviews/riders-corner-draft');
    expect(revalidatePath).toHaveBeenCalledWith(
      '/shop/thailand/chiang-mai/riders-corner-chiang-mai'
    );
    expect(revalidatePath).toHaveBeenCalledWith('/reviews/sitemap.xml');
  });
});
