import { randomUUID } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase/client';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import type { Database, Json } from '@/lib/supabase/database.types';
import { getOptionalShopUrl, getShopUrl } from '@/lib/utils/urls';
import {
  buildSuggestedReviewSlug,
  isValidReviewSlug,
  normalizeReviewSlug,
  parseShopReviewPhotos,
  SHOP_REVIEW_ALLOWED_IMAGE_MIME_TYPES,
  SHOP_REVIEW_MAX_PHOTO_BYTES,
  SHOP_REVIEW_STORAGE_BUCKET,
  validateReviewForPublish,
  type ShopReviewDisclosureType,
  type ShopReviewPhoto,
  type ShopReviewStatus,
  type ShopReviewType,
} from '@/lib/shop-reviews';
import { revalidateShopReviewCaches } from '@/lib/cache/revalidateShopReviews';

const publicSupabase = supabase as unknown as SupabaseClient<Database>;

type ShopReviewRow = Database['public']['Tables']['shop_reviews']['Row'];

export interface ShopReviewLinkedShop {
  id: string;
  provider_name: string;
  slug: string;
  full_address: string | null;
  phone: string | null;
  website: string | null;
  cities: {
    name: string;
    slug: string | null;
    provinces: {
      name: string;
      countries: {
        name: string;
        code: string;
      } | null;
    } | null;
  } | null;
}

export interface ShopReviewRecord {
  id: string;
  shopId: string;
  slug: string;
  status: ShopReviewStatus;
  title: string;
  verdict: string | null;
  bodyMarkdown: string;
  reviewType: ShopReviewType | null;
  authorName: string | null;
  authorTitle: string | null;
  visitDate: string | null;
  disclosureType: ShopReviewDisclosureType | null;
  disclosureNote: string | null;
  photos: ShopReviewPhoto[];
  publishedAt: string | null;
  firstPublishedAt: string | null;
  slugLocked: boolean;
  createdAt: string;
  updatedAt: string;
  shop: {
    id: string;
    name: string;
    slug: string;
    city: string | null;
    country: string | null;
    address: string | null;
    url: string;
  } | null;
}

export interface PublicShopReviewTeaser {
  id: string;
  slug: string;
  title: string;
  verdict: string | null;
  reviewType: ShopReviewType | null;
  authorName: string | null;
  visitDate: string | null;
  disclosureType: ShopReviewDisclosureType | null;
  disclosureNote: string | null;
  publishedAt: string | null;
  coverPhoto: ShopReviewPhoto | null;
}

export interface SitemapReviewEntry {
  slug: string;
  updatedAt: string;
  publishedAt: string | null;
}

export interface ShopReviewCountSummary {
  total: number;
  published: number;
  draft: number;
}

export class ShopReviewError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'ShopReviewError';
    this.status = status;
  }
}

const SHOP_SELECT_WITH_LOCATION = `
  id,
  provider_name,
  slug,
  full_address,
  phone,
  website,
  cities (
    name,
    slug,
    provinces (
      name,
      countries (
        name,
        code
      )
    )
  )
`;

const REVIEW_WITH_SHOP_SELECT = `
  id,
  shop_id,
  slug,
  status,
  title,
  verdict,
  body_markdown,
  review_type,
  author_name,
  author_title,
  visit_date,
  disclosure_type,
  disclosure_note,
  photos,
  published_at,
  first_published_at,
  created_at,
  updated_at,
  rental_shops (${SHOP_SELECT_WITH_LOCATION})
`;

function mapShopSummary(rawShop: unknown): ShopReviewRecord['shop'] {
  if (!rawShop || typeof rawShop !== 'object') return null;
  const shop = rawShop as ShopReviewLinkedShop;
  if (!shop.id) return null;
  const city = shop.cities?.name ?? null;
  const country = shop.cities?.provinces?.countries?.name ?? null;
  const url = getOptionalShopUrl(shop) ?? getShopUrl(shop);

  return {
    id: shop.id,
    name: shop.provider_name,
    slug: shop.slug,
    city,
    country,
    address: shop.full_address ?? null,
    url,
  };
}

function mapReviewRow(row: ShopReviewRow & { rental_shops?: unknown }): ShopReviewRecord {
  const photos = parseShopReviewPhotos(row.photos);
  return {
    id: row.id,
    shopId: row.shop_id,
    slug: row.slug,
    status: row.status,
    title: row.title,
    verdict: row.verdict ?? null,
    bodyMarkdown: row.body_markdown,
    reviewType: row.review_type ?? null,
    authorName: row.author_name ?? null,
    authorTitle: row.author_title ?? null,
    visitDate: row.visit_date ?? null,
    disclosureType: row.disclosure_type ?? null,
    disclosureNote: row.disclosure_note ?? null,
    photos,
    publishedAt: row.published_at ?? null,
    firstPublishedAt: row.first_published_at ?? null,
    slugLocked: Boolean(row.first_published_at),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    shop: mapShopSummary(row.rental_shops),
  };
}

async function resolveUniqueSlug(
  adminClient: SupabaseClient<Database>,
  preferredSlug: string,
  excludeReviewId?: string
): Promise<string> {
  const base = normalizeReviewSlug(preferredSlug);
  if (!isValidReviewSlug(base)) {
    throw new ShopReviewError(
      'Slug must be at least 2 characters and use lowercase letters, numbers, and hyphens.',
      400
    );
  }

  let candidate = base;
  for (let suffix = 2; suffix <= 50; suffix += 1) {
    let query = adminClient
      .from('shop_reviews')
      .select('id')
      .eq('slug', candidate);

    if (excludeReviewId) {
      query = query.neq('id', excludeReviewId);
    }

    const { data, error } = await query.maybeSingle();
    if (error) {
      throw new ShopReviewError(`Failed to verify slug uniqueness: ${error.message}`, 500);
    }
    if (!data) {
      return candidate;
    }

    const suffixStr = `-${suffix}`;
    candidate = `${base.slice(0, 120 - suffixStr.length)}${suffixStr}`;
  }

  throw new ShopReviewError('Could not generate a unique slug for this review.', 409);
}

export interface CreateShopReviewInput {
  shopId: string;
  slug?: string;
  status?: ShopReviewStatus;
  title?: string;
  verdict?: string | null;
  bodyMarkdown?: string;
  reviewType?: ShopReviewType | null;
  authorName?: string | null;
  authorTitle?: string | null;
  visitDate?: string | null;
  disclosureType?: ShopReviewDisclosureType | null;
  disclosureNote?: string | null;
  photos?: ShopReviewPhoto[];
}

export interface UpdateShopReviewInput {
  slug?: string;
  status?: ShopReviewStatus;
  title?: string;
  verdict?: string | null;
  bodyMarkdown?: string;
  reviewType?: ShopReviewType | null;
  authorName?: string | null;
  authorTitle?: string | null;
  visitDate?: string | null;
  disclosureType?: ShopReviewDisclosureType | null;
  disclosureNote?: string | null;
  photos?: ShopReviewPhoto[];
}

export const shopReviewsService = {
  /**
   * Public read: returns a published review by slug with live linked shop details,
   * or null if not found / not published. Uses anon client so RLS enforces status = 'published'.
   */
  async getPublishedReviewBySlug(slug: string): Promise<ShopReviewRecord | null> {
    const normalized = normalizeReviewSlug(slug);
    if (!normalized) return null;

    const { data, error } = await publicSupabase
      .from('shop_reviews')
      .select(REVIEW_WITH_SHOP_SELECT)
      .eq('slug', normalized)
      .eq('status', 'published')
      .maybeSingle();

    if (error) {
      console.error('Error fetching published shop review by slug:', error);
      return null;
    }

    if (!data) return null;
    return mapReviewRow(data as unknown as ShopReviewRow & { rental_shops?: unknown });
  },

  /**
   * Public read: returns published review teasers for a specific shop branch,
   * ordered by visit_date DESC NULLS LAST, published_at DESC NULLS LAST.
   */
  async getPublishedReviewsByShopId(shopId: string): Promise<PublicShopReviewTeaser[]> {
    if (!shopId) return [];

    const { data, error } = await publicSupabase
      .from('shop_reviews')
      .select(
        'id, slug, title, verdict, review_type, author_name, visit_date, disclosure_type, disclosure_note, published_at, photos'
      )
      .eq('shop_id', shopId)
      .eq('status', 'published')
      .order('visit_date', { ascending: false, nullsFirst: false })
      .order('published_at', { ascending: false, nullsFirst: false });

    if (error) {
      console.error('Error fetching published shop reviews for shop:', error);
      return [];
    }

    return (data ?? []).map((row) => {
      const photos = parseShopReviewPhotos(row.photos);
      const coverPhoto = photos.find((p) => p.isCover) ?? photos[0] ?? null;
      return {
        id: row.id,
        slug: row.slug,
        title: row.title,
        verdict: row.verdict ?? null,
        reviewType: row.review_type ?? null,
        authorName: row.author_name ?? null,
        visitDate: row.visit_date ?? null,
        disclosureType: row.disclosure_type ?? null,
        disclosureNote: row.disclosure_note ?? null,
        publishedAt: row.published_at ?? null,
        coverPhoto,
      };
    });
  },

  /**
   * Public read: returns all published review slugs/timestamps for /reviews/sitemap.xml.
   */
  async getPublishedReviewsForSitemap(): Promise<SitemapReviewEntry[]> {
    const { data, error } = await publicSupabase
      .from('shop_reviews')
      .select('slug, updated_at, published_at')
      .eq('status', 'published')
      .order('published_at', { ascending: false, nullsFirst: false });

    if (error) {
      console.error('Error fetching published shop reviews for sitemap:', error);
      throw new ShopReviewError('Failed to fetch published reviews for sitemap', 500);
    }

    return (data ?? []).map((row) => ({
      slug: row.slug,
      updatedAt: row.updated_at,
      publishedAt: row.published_at ?? null,
    }));
  },

  /**
   * Admin read: list all reviews (optionally filtered by shopId and/or status).
   */
  async listReviewsForAdmin(options?: {
    shopId?: string;
    status?: ShopReviewStatus;
  }): Promise<ShopReviewRecord[]> {
    const adminClient = getSupabaseAdmin();
    let query = adminClient
      .from('shop_reviews')
      .select(REVIEW_WITH_SHOP_SELECT)
      .order('updated_at', { ascending: false });

    if (options?.shopId) {
      query = query.eq('shop_id', options.shopId);
    }
    if (options?.status) {
      query = query.eq('status', options.status);
    }

    const { data, error } = await query;
    if (error) {
      throw new ShopReviewError(`Failed to load reviews: ${error.message}`, 500);
    }

    return (data ?? []).map((row) =>
      mapReviewRow(row as unknown as ShopReviewRow & { rental_shops?: unknown })
    );
  },

  /**
   * Admin read: get review counts per shop for /admin/shops listing badges.
   */
  async getReviewCountsByShopIds(
    shopIds: string[]
  ): Promise<Record<string, ShopReviewCountSummary>> {
    if (shopIds.length === 0) return {};

    const adminClient = getSupabaseAdmin();
    const { data, error } = await adminClient
      .from('shop_reviews')
      .select('shop_id, status')
      .in('shop_id', shopIds);

    if (error) {
      throw new ShopReviewError(`Failed to load review counts: ${error.message}`, 500);
    }

    const counts: Record<string, ShopReviewCountSummary> = {};
    for (const row of data ?? []) {
      const existing = counts[row.shop_id] ?? { total: 0, published: 0, draft: 0 };
      existing.total += 1;
      if (row.status === 'published') {
        existing.published += 1;
      } else {
        existing.draft += 1;
      }
      counts[row.shop_id] = existing;
    }

    return counts;
  },

  /**
   * Admin read: get a single review by ID (draft or published) with live shop details.
   */
  async getReviewByIdForAdmin(id: string): Promise<ShopReviewRecord | null> {
    const adminClient = getSupabaseAdmin();
    const { data, error } = await adminClient
      .from('shop_reviews')
      .select(REVIEW_WITH_SHOP_SELECT)
      .eq('id', id)
      .maybeSingle();

    if (error) {
      throw new ShopReviewError(`Failed to fetch review: ${error.message}`, 500);
    }
    if (!data) return null;

    return mapReviewRow(data as unknown as ShopReviewRow & { rental_shops?: unknown });
  },

  /**
   * Admin read: fetch a shop summary (for creating a new review on a shop).
   */
  async getShopSummaryForReview(shopId: string): Promise<ShopReviewRecord['shop']> {
    const adminClient = getSupabaseAdmin();
    const { data, error } = await adminClient
      .from('rental_shops')
      .select(SHOP_SELECT_WITH_LOCATION)
      .eq('id', shopId)
      .maybeSingle();

    if (error) {
      throw new ShopReviewError(`Failed to fetch shop: ${error.message}`, 500);
    }
    if (!data) return null;

    return mapShopSummary(data);
  },

  /**
   * Admin write: create a draft or published review for a shop.
   */
  async createReview(
    input: CreateShopReviewInput,
    actorId: string | null
  ): Promise<ShopReviewRecord> {
    const adminClient = getSupabaseAdmin();
    const shop = await this.getShopSummaryForReview(input.shopId);
    if (!shop) {
      throw new ShopReviewError('Linked shop not found.', 404);
    }

    const targetStatus: ShopReviewStatus = input.status ?? 'draft';
    const title = (input.title ?? '').trim();
    const bodyMarkdown = input.bodyMarkdown ?? '';

    const rawSlug =
      input.slug && input.slug.trim().length > 0
        ? normalizeReviewSlug(input.slug)
        : buildSuggestedReviewSlug(shop.slug, shop.name, shop.city);

    if (input.slug && input.slug.trim().length > 0 && !isValidReviewSlug(rawSlug)) {
      throw new ShopReviewError(
        'Slug must be at least 2 characters and use lowercase letters, numbers, and hyphens.',
        400
      );
    }

    const uniqueSlug =
      input.slug && input.slug.trim().length > 0
        ? await (async () => {
            const { data: conflict } = await adminClient
              .from('shop_reviews')
              .select('id')
              .eq('slug', rawSlug)
              .maybeSingle();
            if (conflict) {
              throw new ShopReviewError(`Slug "${rawSlug}" is already in use.`, 409);
            }
            return rawSlug;
          })()
        : await resolveUniqueSlug(adminClient, rawSlug);

    if (targetStatus === 'published') {
      const readiness = validateReviewForPublish({
        title,
        slug: uniqueSlug,
        bodyMarkdown,
      });
      if (!readiness.valid) {
        throw new ShopReviewError(readiness.errors.join(' '), 400);
      }
    }

    const nowIso = new Date().toISOString();
    const photos = parseShopReviewPhotos(input.photos ?? []);

    const { data, error } = await adminClient
      .from('shop_reviews')
      .insert({
        shop_id: input.shopId,
        slug: uniqueSlug,
        status: targetStatus,
        title,
        verdict: input.verdict ?? null,
        body_markdown: bodyMarkdown,
        review_type: input.reviewType ?? null,
        author_name: input.authorName ?? null,
        author_title: input.authorTitle ?? null,
        visit_date: input.visitDate ?? null,
        disclosure_type: input.disclosureType ?? null,
        disclosure_note: input.disclosureNote ?? null,
        photos: photos as unknown as Json,
        published_at: targetStatus === 'published' ? nowIso : null,
        first_published_at: targetStatus === 'published' ? nowIso : null,
        created_by: actorId,
        updated_by: actorId,
      })
      .select(REVIEW_WITH_SHOP_SELECT)
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new ShopReviewError(`Slug "${uniqueSlug}" is already in use.`, 409);
      }
      throw new ShopReviewError(`Failed to create review: ${error.message}`, 500);
    }

    const created = mapReviewRow(data as unknown as ShopReviewRow & { rental_shops?: unknown });

    if (created.status === 'published') {
      revalidateShopReviewCaches({
        slug: created.slug,
        shopId: created.shopId,
        shopUrl: created.shop?.url ?? shop.url,
      });
    }

    return created;
  },

  /**
   * Admin write: update a review (draft save, publish, edit published, or unpublish).
   */
  async updateReview(
    id: string,
    input: UpdateShopReviewInput,
    actorId: string | null
  ): Promise<ShopReviewRecord> {
    const adminClient = getSupabaseAdmin();
    const existing = await this.getReviewByIdForAdmin(id);
    if (!existing) {
      throw new ShopReviewError('Review not found.', 404);
    }

    const nextStatus: ShopReviewStatus = input.status ?? existing.status;
    const nextTitle = input.title !== undefined ? input.title.trim() : existing.title;
    const nextBody =
      input.bodyMarkdown !== undefined ? input.bodyMarkdown : existing.bodyMarkdown;

    let nextSlug = existing.slug;
    if (input.slug !== undefined) {
      const normalized = normalizeReviewSlug(input.slug);
      if (normalized !== existing.slug) {
        if (existing.slugLocked) {
          throw new ShopReviewError(
            'Slug is locked after first publish and cannot be changed.',
            400
          );
        }
        if (!isValidReviewSlug(normalized)) {
          throw new ShopReviewError(
            'Slug must be at least 2 characters and use lowercase letters, numbers, and hyphens.',
            400
          );
        }
        const { data: conflict } = await adminClient
          .from('shop_reviews')
          .select('id')
          .eq('slug', normalized)
          .neq('id', id)
          .maybeSingle();
        if (conflict) {
          throw new ShopReviewError(`Slug "${normalized}" is already in use.`, 409);
        }
        nextSlug = normalized;
      }
    }

    if (nextStatus === 'published') {
      const readiness = validateReviewForPublish({
        title: nextTitle,
        slug: nextSlug,
        bodyMarkdown: nextBody,
      });
      if (!readiness.valid) {
        throw new ShopReviewError(readiness.errors.join(' '), 400);
      }
    }

    const nowIso = new Date().toISOString();
    const nextPublishedAt =
      nextStatus === 'published'
        ? existing.publishedAt ?? nowIso
        : existing.publishedAt;
    const nextFirstPublishedAt =
      nextStatus === 'published'
        ? existing.firstPublishedAt ?? nextPublishedAt ?? nowIso
        : existing.firstPublishedAt;

    const updatePayload: Database['public']['Tables']['shop_reviews']['Update'] = {
      slug: nextSlug,
      status: nextStatus,
      title: nextTitle,
      body_markdown: nextBody,
      published_at: nextPublishedAt,
      first_published_at: nextFirstPublishedAt,
      updated_by: actorId,
    };

    if (input.verdict !== undefined) updatePayload.verdict = input.verdict;
    if (input.reviewType !== undefined) updatePayload.review_type = input.reviewType;
    if (input.authorName !== undefined) updatePayload.author_name = input.authorName;
    if (input.authorTitle !== undefined) updatePayload.author_title = input.authorTitle;
    if (input.visitDate !== undefined) updatePayload.visit_date = input.visitDate;
    if (input.disclosureType !== undefined) updatePayload.disclosure_type = input.disclosureType;
    if (input.disclosureNote !== undefined) updatePayload.disclosure_note = input.disclosureNote;
    if (input.photos !== undefined) {
      updatePayload.photos = parseShopReviewPhotos(input.photos) as unknown as Json;
    }

    const { data, error } = await adminClient
      .from('shop_reviews')
      .update(updatePayload)
      .eq('id', id)
      .select(REVIEW_WITH_SHOP_SELECT)
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new ShopReviewError(`Slug "${nextSlug}" is already in use.`, 409);
      }
      throw new ShopReviewError(`Failed to update review: ${error.message}`, 500);
    }

    const updated = mapReviewRow(data as unknown as ShopReviewRow & { rental_shops?: unknown });

    // Revalidate warm caches whenever the review was published before or is published now
    if (existing.status === 'published' || updated.status === 'published') {
      revalidateShopReviewCaches({
        slug: updated.slug,
        previousSlug: existing.slug,
        shopId: updated.shopId,
        shopUrl: updated.shop?.url ?? existing.shop?.url ?? null,
      });
    }

    return updated;
  },

  /**
   * Admin write: delete a review and invalidate caches if it was published.
   */
  async deleteReview(id: string): Promise<{ deleted: true; wasPublished: boolean }> {
    const adminClient = getSupabaseAdmin();
    const existing = await this.getReviewByIdForAdmin(id);
    if (!existing) {
      throw new ShopReviewError('Review not found.', 404);
    }

    const { error } = await adminClient.from('shop_reviews').delete().eq('id', id);
    if (error) {
      throw new ShopReviewError(`Failed to delete review: ${error.message}`, 500);
    }

    // Best-effort cleanup of uploaded photos stored in our bucket for this review
    const storagePaths = existing.photos
      .map((p) => p.storagePath)
      .filter((p): p is string => Boolean(p && p.startsWith(`${existing.shopId}/`)));

    if (storagePaths.length > 0) {
      try {
        await adminClient.storage.from(SHOP_REVIEW_STORAGE_BUCKET).remove(storagePaths);
      } catch (storageErr) {
        console.warn('Best-effort photo cleanup failed after review deletion:', storageErr);
      }
    }

    if (existing.status === 'published') {
      revalidateShopReviewCaches({
        slug: existing.slug,
        shopId: existing.shopId,
        shopUrl: existing.shop?.url ?? null,
      });
    }

    return { deleted: true, wasPublished: existing.status === 'published' };
  },

  /**
   * Admin upload: uploads a compressed original photo to Supabase Storage with immutable cache headers.
   */
  async uploadReviewPhoto(params: {
    fileBuffer: Buffer;
    contentType: string;
    shopId: string;
  }): Promise<{ url: string; storagePath: string }> {
    const { fileBuffer, contentType, shopId } = params;

    if (
      !SHOP_REVIEW_ALLOWED_IMAGE_MIME_TYPES.includes(
        contentType as (typeof SHOP_REVIEW_ALLOWED_IMAGE_MIME_TYPES)[number]
      )
    ) {
      throw new ShopReviewError(
        'Unsupported image type. Allowed: WebP, JPEG, PNG, or AVIF.',
        400
      );
    }

    if (fileBuffer.byteLength === 0 || fileBuffer.byteLength > SHOP_REVIEW_MAX_PHOTO_BYTES) {
      throw new ShopReviewError(
        'Image must be non-empty and under 5 MB.',
        400
      );
    }

    const extMap: Record<string, string> = {
      'image/webp': 'webp',
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/avif': 'avif',
    };
    const ext = extMap[contentType] ?? 'webp';
    const safeShopId = shopId.replace(/[^a-zA-Z0-9-]/g, '');
    const storagePath = `${safeShopId}/${Date.now()}-${randomUUID()}.${ext}`;

    const adminClient = getSupabaseAdmin();
    const { error } = await adminClient.storage
      .from(SHOP_REVIEW_STORAGE_BUCKET)
      .upload(storagePath, fileBuffer, {
        contentType,
        cacheControl: '31536000',
        upsert: false,
      });

    if (error) {
      throw new ShopReviewError(`Failed to upload photo: ${error.message}`, 500);
    }

    const { data } = adminClient.storage
      .from(SHOP_REVIEW_STORAGE_BUCKET)
      .getPublicUrl(storagePath);

    return {
      url: data.publicUrl,
      storagePath,
    };
  },
};
