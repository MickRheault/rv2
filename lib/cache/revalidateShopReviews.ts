import { revalidatePath, revalidateTag } from 'next/cache';
import { clearAllTtlCaches } from '@/services/shops';

export const SHOP_REVIEWS_TAG = 'shop-reviews';
export const SHOP_REVIEWS_SITEMAP_TAG = 'shop-reviews-sitemap';

export function getShopReviewSlugTag(slug: string): string {
  return `shop-review:${slug}`;
}

export function getShopReviewsByShopTag(shopId: string): string {
  return `shop-reviews:shop:${shopId}`;
}

export interface RevalidateShopReviewInput {
  slug: string;
  previousSlug?: string | null;
  shopId?: string | null;
  shopUrl?: string | null;
}

function safeRevalidateTag(tag: string): void {
  try {
    revalidateTag(tag, { expire: 0 });
  } catch {
    // Safe no-op outside Next.js request/cache context (e.g., Jest unit tests)
  }
}

function safeRevalidatePath(path: string): void {
  try {
    revalidatePath(path);
  } catch {
    // Safe no-op outside Next.js request/cache context (e.g., Jest unit tests)
  }
}

/**
 * Immediately invalidates warm caches for a review article, its linked shop page,
 * and the dynamic /reviews/sitemap.xml feed so publish/unpublish/edit transitions
 * take effect without redeploying or waiting for 24h ISR expiry.
 */
export function revalidateShopReviewCaches({
  slug,
  previousSlug,
  shopId,
  shopUrl,
}: RevalidateShopReviewInput): void {
  clearAllTtlCaches();

  safeRevalidateTag(SHOP_REVIEWS_TAG);
  safeRevalidateTag(SHOP_REVIEWS_SITEMAP_TAG);

  if (slug) {
    safeRevalidateTag(getShopReviewSlugTag(slug));
    safeRevalidatePath(`/reviews/${slug}`);
  }

  if (previousSlug && previousSlug !== slug) {
    safeRevalidateTag(getShopReviewSlugTag(previousSlug));
    safeRevalidatePath(`/reviews/${previousSlug}`);
  }

  if (shopId) {
    safeRevalidateTag(getShopReviewsByShopTag(shopId));
  }

  if (shopUrl && shopUrl.startsWith('/')) {
    safeRevalidatePath(shopUrl);
  }

  safeRevalidatePath('/reviews/sitemap.xml');
}
