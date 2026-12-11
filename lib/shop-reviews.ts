import { z } from 'zod';

export const SHOP_REVIEW_TYPES = ['rented', 'guided_tour', 'visited'] as const;
export type ShopReviewType = (typeof SHOP_REVIEW_TYPES)[number];

export const SHOP_REVIEW_STATUSES = ['draft', 'published'] as const;
export type ShopReviewStatus = (typeof SHOP_REVIEW_STATUSES)[number];

export const SHOP_REVIEW_DISCLOSURE_TYPES = [
  'independent',
  'discounted',
  'comped',
  'shop_arranged',
  'sponsored',
] as const;
export type ShopReviewDisclosureType = (typeof SHOP_REVIEW_DISCLOSURE_TYPES)[number];

export const SHOP_REVIEW_STORAGE_BUCKET = 'shop-review-photos';
export const SHOP_REVIEW_MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB
export const SHOP_REVIEW_ALLOWED_IMAGE_MIME_TYPES = [
  'image/webp',
  'image/jpeg',
  'image/png',
  'image/avif',
] as const;

export interface ShopReviewPhoto {
  url: string;
  storagePath?: string | null;
  alt: string;
  caption?: string | null;
  isCover?: boolean;
}

export const REVIEW_TYPE_LABELS: Record<ShopReviewType, string> = {
  rented: 'Rented & ridden by GMR',
  guided_tour: 'Guided tour with GMR',
  visited: 'Visited by GMR — no rental',
};

export const REVIEW_TYPE_SHORT_LABELS: Record<ShopReviewType, string> = {
  rented: 'Motorcycle rental',
  guided_tour: 'Guided tour',
  visited: 'Shop visit',
};

export const DISCLOSURE_TYPE_LABELS: Record<ShopReviewDisclosureType, string> = {
  independent: 'Independent — paid standard public rate / self-funded',
  discounted: 'Discounted rate',
  comped: 'Comped / free rental or tour',
  shop_arranged: 'Shop-arranged visit',
  sponsored: 'Sponsored relationship',
};

export const DISCLOSURE_TYPE_SHORT_LABELS: Record<ShopReviewDisclosureType, string> = {
  independent: 'Self-funded',
  discounted: 'Discounted',
  comped: 'Comped',
  shop_arranged: 'Shop-arranged',
  sponsored: 'Sponsored',
};

export const STARTER_REVIEW_OUTLINE = `## Booking & Communication

How we booked, response speed, and clarity of terms before arrival.

## Bike & Gear Condition

Model ridden or inspected, mileage/tires/brakes, and helmet or gear quality.

## Pickup & Return

Handover process, inspection photos, paperwork, and return check.

## Fees & Deposit

Rates, deposit amount/method, fuel policy, and any extra charges observed during our visit.

## What Worked

Standout positives from our experience.

## What Didn't

Friction points, caveats, or anything riders should double-check.

## Who This Shop Suits

Type of rider and trip this shop fits best.
`;

export const REVIEW_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeReviewSlug(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120);
}

export function isValidReviewSlug(slug: string): boolean {
  return slug.length >= 2 && slug.length <= 120 && REVIEW_SLUG_REGEX.test(slug);
}

export function buildSuggestedReviewSlug(
  shopSlug?: string | null,
  shopName?: string | null,
  cityName?: string | null
): string {
  const base = normalizeReviewSlug(shopSlug || shopName || '');
  const city = normalizeReviewSlug(cityName || '');

  if (!base) {
    return city ? `shop-review-${city}` : 'shop-review';
  }

  if (city && !base.includes(city)) {
    return normalizeReviewSlug(`${base}-${city}`);
  }

  return base;
}

export function getReviewUrl(slug: string): string {
  return `/reviews/${slug}`;
}

export function formatReviewDate(dateStr?: string | null): string | null {
  if (!dateStr) return null;
  const trimmed = dateStr.trim();
  if (!trimmed) return null;

  const isoMatch = ISO_DATE_REGEX.exec(trimmed);
  const parsed = isoMatch
    ? new Date(`${trimmed}T00:00:00Z`)
    : new Date(trimmed);

  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(parsed);
}

export function formatDatedPricingDisclaimer(visitDate?: string | null): string {
  const formatted = formatReviewDate(visitDate);
  if (formatted) {
    return `Fees, deposits, and rental terms mentioned in this review reflect our visit on ${formatted}. Treat them as dated observations, not current quotes—confirm current rates on the shop page or directly with the shop.`;
  }
  return 'Fees, deposits, and rental terms mentioned in this review are dated observations from our visit, not current quotes—confirm current rates on the shop page or directly with the shop.';
}

const optionalTrimmedString = (maxLength: number) =>
  z
    .string()
    .max(maxLength)
    .transform((v) => v.trim())
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional();

export const shopReviewPhotoSchema = z.object({
  url: z
    .string()
    .trim()
    .url('Photo URL must be a valid URL')
    .refine(
      (url) => url.startsWith('https://') || url.startsWith('http://') || url.startsWith('/'),
      'Photo URL must use http(s) or a relative path'
    ),
  storagePath: z.string().trim().max(500).nullable().optional(),
  alt: z.string().trim().max(240).default(''),
  caption: z
    .string()
    .max(400)
    .transform((v) => v.trim())
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional(),
  isCover: z.boolean().optional(),
});

export const shopReviewPayloadSchema = z.object({
  shopId: z.string().uuid('Valid shopId is required').optional(),
  slug: z.string().trim().max(140).optional(),
  status: z.enum(SHOP_REVIEW_STATUSES).optional(),
  title: z.string().max(200).optional(),
  verdict: optionalTrimmedString(600),
  bodyMarkdown: z.string().max(100000).optional(),
  reviewType: z.enum(SHOP_REVIEW_TYPES).nullable().optional(),
  authorName: optionalTrimmedString(120),
  authorTitle: optionalTrimmedString(120),
  visitDate: z
    .string()
    .transform((v) => v.trim())
    .transform((v) => (v.length === 0 ? null : v))
    .refine((v) => v === null || ISO_DATE_REGEX.test(v), 'Visit date must be YYYY-MM-DD')
    .nullable()
    .optional(),
  disclosureType: z.enum(SHOP_REVIEW_DISCLOSURE_TYPES).nullable().optional(),
  disclosureNote: optionalTrimmedString(600),
  photos: z.array(shopReviewPhotoSchema).max(24).optional(),
});

export type ShopReviewPayloadInput = z.infer<typeof shopReviewPayloadSchema>;

export function parseShopReviewPhotos(raw: unknown): ShopReviewPhoto[] {
  if (!Array.isArray(raw)) return [];
  const parsed: ShopReviewPhoto[] = [];
  for (const item of raw) {
    const result = shopReviewPhotoSchema.safeParse(item);
    if (result.success) {
      parsed.push({
        url: result.data.url,
        storagePath: result.data.storagePath ?? null,
        alt: result.data.alt,
        caption: result.data.caption ?? null,
        isCover: Boolean(result.data.isCover),
      });
    }
  }
  return parsed;
}

export function getCoverPhoto(photos: ShopReviewPhoto[]): ShopReviewPhoto | null {
  if (photos.length === 0) return null;
  return photos.find((photo) => photo.isCover) ?? photos[0];
}

export interface PublishReadinessResult {
  valid: boolean;
  errors: string[];
}

/**
 * Only title, slug, and markdown body are required to publish.
 * All editorial metadata (reviewType, verdict, author, visitDate, disclosure, photos) is optional.
 */
export function validateReviewForPublish(input: {
  title?: string | null;
  slug?: string | null;
  bodyMarkdown?: string | null;
}): PublishReadinessResult {
  const errors: string[] = [];
  const title = (input.title ?? '').trim();
  const slug = normalizeReviewSlug(input.slug ?? '');
  const body = (input.bodyMarkdown ?? '').trim();

  if (!title) {
    errors.push('Title is required before publishing.');
  }
  if (!isValidReviewSlug(slug)) {
    errors.push('A valid URL slug (lowercase letters, numbers, and hyphens) is required before publishing.');
  }
  if (!body) {
    errors.push('Review body (Markdown) is required before publishing.');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
