import { revalidatePath, revalidateTag } from 'next/cache';
import { clearAllTtlCaches } from '@/services/shops';

export const TOURS_TAG = 'tours';

export function getToursByShopTag(shopId: string): string {
  return `tours:shop:${shopId}`;
}

export interface RevalidateToursInput {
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
 * Immediately invalidates warm caches for tours and the linked shop page
 * after admin tour mutations or applied tour Change Proposals.
 */
export function revalidateTourCaches({ shopId, shopUrl }: RevalidateToursInput): void {
  clearAllTtlCaches();

  safeRevalidateTag(TOURS_TAG);

  if (shopId) {
    safeRevalidateTag(getToursByShopTag(shopId));
  }

  if (shopUrl && shopUrl.startsWith('/')) {
    safeRevalidatePath(shopUrl);
  }
}
