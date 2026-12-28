import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { supabase } from '@/lib/supabase/client';
import { Database } from '@/lib/supabase/database.types';
import { revalidateTourCaches } from '@/lib/cache/revalidateTours';
import { getShopUrl } from '@/lib/utils/urls';
import {
  escapeCsvCell,
  isTourPubliclyEligible,
  MAX_PUBLIC_TOURS_PER_SHOP,
  normalizeTourNameKey,
  slugifyTourSlug,
  type PublicShopTour,
  type TourExtraRow,
  type TourLeadNotificationStatus,
  type TourLeadStatus,
  type TourPriceRow,
  type TourStatus,
} from '@/lib/tours';
import {
  tourExtrasArraySchema,
  tourPricesArraySchema,
  tourSaveSchema,
  type TourExtraInput,
  type TourPriceInput,
  type TourSaveInput,
} from '@/lib/validation/tours';
import type { SupabaseClient } from '@supabase/supabase-js';

const typedSupabase = supabase as unknown as SupabaseClient<Database>;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PUBLIC_SHOP_TOURS_SELECT = `
  tours (
    id, shop_id, slug, name, summary, status, bike_included, tour_type, riding, style,
    duration_days, duration_nights, duration_hours, duration_text, distance_km,
    group_min, group_max, difficulty, booking_url, booking_mode, price_note, created_at,
    tour_prices (
      id, label, amount, currency, basis, unit, is_from, bike_model, riders_min, riders_max, room, sort_order
    )
  )
`;

export type TourRow = Database['public']['Tables']['tours']['Row'];
export type TourLeadRow = Database['public']['Tables']['tour_leads']['Row'];

export interface AdminTourRecord extends TourRow {
  tour_prices: TourPriceRow[];
  tour_extras: TourExtraRow[];
}

export interface TourCountSummary {
  active: number;
  draft: number;
  unavailable: number;
  total: number;
}

export interface TourShopSummary {
  id: string;
  name: string;
  slug: string;
  city: string | null;
  country: string | null;
  countryCode: string | null;
  url: string;
}

export interface AdminTourLeadRecord extends TourLeadRow {
  shop_name: string | null;
  shop_url: string | null;
  tour_slug: string | null;
}

export class TourServiceError extends Error {
  readonly status: number;

  constructor(message: string, status: number = 400) {
    super(message);
    this.name = 'TourServiceError';
    this.status = status;
  }
}

function normalizeTourPrices(rows: any[] | null | undefined): TourPriceRow[] {
  if (!Array.isArray(rows)) return [];
  return [...rows]
    .map((p) => ({
      ...p,
      amount: typeof p.amount === 'string' ? Number(p.amount) : p.amount,
      sort_order: typeof p.sort_order === 'number' ? p.sort_order : 0,
    }))
    .sort((a, b) => {
      const sortDiff = (a.sort_order ?? 0) - (b.sort_order ?? 0);
      if (sortDiff !== 0) return sortDiff;
      return (a.amount ?? 0) - (b.amount ?? 0);
    });
}

function normalizeTourExtras(rows: any[] | null | undefined): TourExtraRow[] {
  if (!Array.isArray(rows)) return [];
  return [...rows]
    .map((e) => ({
      ...e,
      amount: typeof e.amount === 'string' ? Number(e.amount) : e.amount,
      sort_order: typeof e.sort_order === 'number' ? e.sort_order : 0,
    }))
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
}

export function normalizePublicShopTours(rows: any[] | null | undefined): PublicShopTour[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .map((tour) => ({
      ...tour,
      distance_km:
        tour.distance_km !== null && tour.distance_km !== undefined
          ? Number(tour.distance_km)
          : null,
      tour_prices: normalizeTourPrices(tour.tour_prices),
    }))
    .filter((tour) => isTourPubliclyEligible(tour))
    .slice(0, MAX_PUBLIC_TOURS_PER_SHOP);
}

function normalizeAdminTour(row: any): AdminTourRecord {
  return {
    ...row,
    distance_km:
      row.distance_km !== null && row.distance_km !== undefined
        ? Number(row.distance_km)
        : null,
    tour_prices: normalizeTourPrices(row.tour_prices),
    tour_extras: normalizeTourExtras(row.tour_extras),
  };
}

async function loadShopSummaryForTour(shopId: string): Promise<TourShopSummary | null> {
  const admin = getSupabaseAdmin();
  const { data, error } = await (admin.from('rental_shops') as any)
    .select(`
      id,
      provider_name,
      slug,
      cities (
        name,
        provinces (
          name,
          countries (
            code,
            name
          )
        )
      )
    `)
    .eq('id', shopId)
    .maybeSingle();

  if (error) {
    throw new TourServiceError(`Failed to load shop: ${error.message}`, 500);
  }
  if (!data) return null;

  return {
    id: data.id,
    name: data.provider_name,
    slug: data.slug,
    city: data.cities?.name ?? null,
    country: data.cities?.provinces?.countries?.name ?? null,
    countryCode: data.cities?.provinces?.countries?.code ?? null,
    url: getShopUrl(data),
  };
}

async function generateUniqueTourSlug(
  shopSlug: string,
  tourName: string,
  excludeTourId?: string
): Promise<string> {
  const admin = getSupabaseAdmin();
  const base = slugifyTourSlug(`${shopSlug}-${tourName}`) || `tour-${Date.now()}`;
  let candidate = base;
  let suffix = 2;

  while (true) {
    let query = (admin.from('tours') as any).select('id').eq('slug', candidate);
    if (excludeTourId) {
      query = query.neq('id', excludeTourId);
    }
    const { data, error } = await query.maybeSingle();
    if (error) {
      throw new TourServiceError(`Failed to check slug uniqueness: ${error.message}`, 500);
    }
    if (!data) return candidate;
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
}

export interface SaveTourWithPricingInput extends Partial<TourSaveInput> {
  id?: string;
  shop_id?: string;
  name?: string;
  expected_updated_at?: string;
  prices?: TourPriceInput[];
  extras?: TourExtraInput[];
}

export const tourService = {
  /**
   * Public display-gated tours for a shop, capped at MAX_PUBLIC_TOURS_PER_SHOP (50).
   */
  async getPublicToursForShop(shopId: string): Promise<PublicShopTour[]> {
    const { data, error } = await (typedSupabase.from('tours') as any)
      .select(`
        id, shop_id, slug, name, summary, status, bike_included, tour_type, riding, style,
        duration_days, duration_nights, duration_hours, duration_text, distance_km,
        group_min, group_max, difficulty, booking_url, booking_mode, price_note, created_at,
        tour_prices (
          id, label, amount, currency, basis, unit, is_from, bike_model, riders_min, riders_max, room, sort_order
        )
      `)
      .eq('shop_id', shopId)
      .eq('status', 'active')
      .order('created_at', { ascending: true })
      .limit(MAX_PUBLIC_TOURS_PER_SHOP);

    if (error) {
      console.error('Error fetching public tours for shop:', error);
      throw new TourServiceError(`Failed to fetch tours: ${error.message}`, 500);
    }

    return normalizePublicShopTours(data);
  },

  /**
   * Admin listing of all tours (all statuses) for a shop plus shop summary.
   */
  async getAdminToursForShop(shopId: string): Promise<{
    shop: TourShopSummary | null;
    tours: AdminTourRecord[];
  }> {
    const admin = getSupabaseAdmin();
    const [shop, toursRes] = await Promise.all([
      loadShopSummaryForTour(shopId),
      (admin.from('tours') as any)
        .select(`
          *,
          tour_prices (*),
          tour_extras (*)
        `)
        .eq('shop_id', shopId)
        .order('created_at', { ascending: true }),
    ]);

    if (toursRes.error) {
      throw new TourServiceError(`Failed to load tours: ${toursRes.error.message}`, 500);
    }

    return {
      shop,
      tours: (toursRes.data || []).map(normalizeAdminTour),
    };
  },

  /**
   * Aggregated tour counts per shop for the /admin/shops table.
   */
  async getTourCountsByShopIds(shopIds: string[]): Promise<Record<string, TourCountSummary>> {
    const counts: Record<string, TourCountSummary> = {};
    if (shopIds.length === 0) return counts;

    const admin = getSupabaseAdmin();
    const { data, error } = await (admin.from('tours') as any)
      .select('shop_id, status')
      .in('shop_id', shopIds);

    if (error) {
      throw new TourServiceError(`Failed to load tour counts: ${error.message}`, 500);
    }

    for (const row of data || []) {
      const sid = row.shop_id as string;
      if (!counts[sid]) {
        counts[sid] = { active: 0, draft: 0, unavailable: 0, total: 0 };
      }
      counts[sid].total += 1;
      if (row.status === 'active') counts[sid].active += 1;
      else if (row.status === 'draft') counts[sid].draft += 1;
      else if (row.status === 'unavailable') counts[sid].unavailable += 1;
    }

    return counts;
  },

  /**
   * Admin fetch of a single tour by ID, including prices and extras.
   */
  async getAdminTourById(tourId: string): Promise<AdminTourRecord | null> {
    const admin = getSupabaseAdmin();
    const { data, error } = await (admin.from('tours') as any)
      .select(`
        *,
        tour_prices (*),
        tour_extras (*)
      `)
      .eq('id', tourId)
      .maybeSingle();

    if (error) {
      throw new TourServiceError(`Failed to load tour: ${error.message}`, 500);
    }
    if (!data) return null;
    return normalizeAdminTour(data);
  },

  /**
   * Fetch a single tour by UUID or slug (for /api/v1/tours/[id] and MCP get_tour).
   */
  async getTourByIdOrSlug(
    idOrSlug: string,
    options: { publicOnly?: boolean } = {}
  ): Promise<AdminTourRecord | null> {
    const client = options.publicOnly ? typedSupabase : getSupabaseAdmin();
    const trimmed = idOrSlug.trim();
    const isUuid = UUID_REGEX.test(trimmed);

    const { data, error } = await (client.from('tours') as any)
      .select(`
        *,
        tour_prices (*),
        tour_extras (*)
      `)
      .eq(isUuid ? 'id' : 'slug', trimmed)
      .maybeSingle();

    if (error) {
      throw new TourServiceError(`Failed to fetch tour: ${error.message}`, 500);
    }
    if (!data) return null;

    const normalized = normalizeAdminTour(data);
    if (options.publicOnly && !isTourPubliclyEligible(normalized)) {
      return null;
    }
    return normalized;
  },

  /**
   * List tours with optional filters (for /api/v1/tours and MCP list_tours).
   */
  async listTours(filters: {
    shopId?: string;
    status?: TourStatus;
    limit?: number;
    offset?: number;
    publicOnly?: boolean;
  } = {}): Promise<{ tours: AdminTourRecord[]; total: number }> {
    const limit = Math.min(Math.max(filters.limit ?? 50, 1), 100);
    const offset = Math.max(filters.offset ?? 0, 0);
    const client = filters.publicOnly ? typedSupabase : getSupabaseAdmin();

    let query = (client.from('tours') as any).select(
      `
        *,
        tour_prices (*),
        tour_extras (*)
      `,
      { count: 'exact' }
    );

    if (filters.shopId) {
      query = query.eq('shop_id', filters.shopId);
    }
    if (filters.publicOnly) {
      query = query.eq('status', 'active');
    } else if (filters.status) {
      query = query.eq('status', filters.status);
    }

    query = query.order('created_at', { ascending: true }).range(offset, offset + limit - 1);

    const { data, error, count } = await query;
    if (error) {
      throw new TourServiceError(`Failed to list tours: ${error.message}`, 500);
    }

    let tours = (data || []).map(normalizeAdminTour);
    if (filters.publicOnly) {
      tours = tours.filter((t: AdminTourRecord) => isTourPubliclyEligible(t));
    }

    // Public visibility gate (including active shop & pricing) is enforced in SQL by RLS
    // before pagination, so PostgREST's exact `count` reflects the real filtered total.
    return {
      tours,
      total: typeof count === 'number' ? count : tours.length,
    };
  },

  /**
   * Atomic create/update of a tour + tour_prices + tour_extras via save_tour_with_pricing RPC.
   */
  async saveTourWithPricing(input: SaveTourWithPricingInput): Promise<AdminTourRecord> {
    const admin = getSupabaseAdmin();
    let existing: AdminTourRecord | null = null;

    if (input.id) {
      existing = await this.getAdminTourById(input.id);
      if (!existing) {
        throw new TourServiceError('Tour not found', 404);
      }
    }

    const shopId = existing?.shop_id ?? input.shop_id;
    if (!shopId || !UUID_REGEX.test(shopId)) {
      throw new TourServiceError('Valid shop_id is required', 400);
    }

    const shop = await loadShopSummaryForTour(shopId);
    if (!shop) {
      throw new TourServiceError('Rental shop not found', 404);
    }

    // Merge with existing values for full cross-field validation on update
    const mergedPayload = {
      shop_id: shopId,
      slug: input.slug !== undefined ? input.slug : existing?.slug,
      name: input.name !== undefined ? input.name : existing?.name ?? '',
      summary: input.summary !== undefined ? input.summary : existing?.summary ?? null,
      description: input.description !== undefined ? input.description : existing?.description ?? null,
      status: input.status !== undefined ? input.status : existing?.status ?? 'draft',
      source_url: input.source_url !== undefined ? input.source_url : existing?.source_url ?? null,
      source_name: input.source_name !== undefined ? input.source_name : existing?.source_name ?? null,
      bike_included:
        input.bike_included !== undefined ? input.bike_included : existing?.bike_included ?? null,
      tour_type: input.tour_type !== undefined ? input.tour_type : existing?.tour_type ?? null,
      riding: input.riding !== undefined ? input.riding : existing?.riding ?? null,
      style: input.style !== undefined ? input.style : existing?.style ?? null,
      duration_days:
        input.duration_days !== undefined ? input.duration_days : existing?.duration_days ?? null,
      duration_nights:
        input.duration_nights !== undefined
          ? input.duration_nights
          : existing?.duration_nights ?? null,
      duration_hours:
        input.duration_hours !== undefined ? input.duration_hours : existing?.duration_hours ?? null,
      duration_text:
        input.duration_text !== undefined ? input.duration_text : existing?.duration_text ?? null,
      distance_km: input.distance_km !== undefined ? input.distance_km : existing?.distance_km ?? null,
      group_min: input.group_min !== undefined ? input.group_min : existing?.group_min ?? null,
      group_max: input.group_max !== undefined ? input.group_max : existing?.group_max ?? null,
      difficulty: input.difficulty !== undefined ? input.difficulty : existing?.difficulty ?? null,
      languages: input.languages !== undefined ? input.languages : existing?.languages ?? [],
      start_city_id:
        input.start_city_id !== undefined ? input.start_city_id : existing?.start_city_id ?? null,
      end_city_id: input.end_city_id !== undefined ? input.end_city_id : existing?.end_city_id ?? null,
      best_season: input.best_season !== undefined ? input.best_season : existing?.best_season ?? null,
      included: input.included !== undefined ? input.included : existing?.included ?? [],
      excluded: input.excluded !== undefined ? input.excluded : existing?.excluded ?? [],
      highlights: input.highlights !== undefined ? input.highlights : existing?.highlights ?? [],
      itinerary:
        input.itinerary !== undefined
          ? input.itinerary
          : (existing?.itinerary as Record<string, unknown>[] | null) ?? null,
      images:
        input.images !== undefined
          ? input.images
          : (existing?.images as Record<string, unknown>[]) ?? [],
      booking_url: input.booking_url !== undefined ? input.booking_url : existing?.booking_url ?? null,
      booking_mode:
        input.booking_mode !== undefined
          ? input.booking_mode
          : existing?.booking_mode ?? 'request_form',
      price_note: input.price_note !== undefined ? input.price_note : existing?.price_note ?? null,
      last_crawled_at:
        input.last_crawled_at !== undefined
          ? input.last_crawled_at
          : existing?.last_crawled_at ?? null,
      prices: input.prices,
      extras: input.extras,
    };

    const parsed = tourSaveSchema.safeParse(mergedPayload);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      throw new TourServiceError(firstIssue?.message || 'Invalid tour payload', 400);
    }

    const validated = parsed.data;

    // Duplicate normalized name check within shop (on create or when name is explicitly changed)
    if (!existing || input.name !== undefined) {
      const { data: siblingTours, error: siblingErr } = await (admin.from('tours') as any)
        .select('id, name')
        .eq('shop_id', shopId);

      if (siblingErr) {
        throw new TourServiceError(`Failed to verify tour uniqueness: ${siblingErr.message}`, 500);
      }

      const targetNormName = normalizeTourNameKey(validated.name);
      const duplicateName = (siblingTours || []).find(
        (t: any) =>
          t.id !== existing?.id && normalizeTourNameKey(String(t.name || '')) === targetNormName
      );
      if (duplicateName) {
        throw new TourServiceError(
          `A tour named "${validated.name}" already exists for this shop`,
          409
        );
      }
    }

    const { prices, extras, ...tourFields } = validated;

    let rpcTourPayload: Record<string, unknown>;
    if (existing) {
      // On PATCH/update, send ONLY explicitly patched fields plus id & shop_id so untouched
      // columns are preserved by save_tour_with_pricing and cannot clobber concurrent edits.
      rpcTourPayload = {
        id: existing.id,
        shop_id: shopId,
      };
      if (input.expected_updated_at !== undefined) {
        rpcTourPayload.expected_updated_at = input.expected_updated_at;
      }
      const patchableFields: Array<keyof typeof tourFields> = [
        'slug',
        'name',
        'summary',
        'description',
        'status',
        'source_url',
        'source_name',
        'bike_included',
        'tour_type',
        'riding',
        'style',
        'duration_days',
        'duration_nights',
        'duration_hours',
        'duration_text',
        'distance_km',
        'group_min',
        'group_max',
        'difficulty',
        'languages',
        'start_city_id',
        'end_city_id',
        'best_season',
        'included',
        'excluded',
        'highlights',
        'itinerary',
        'images',
        'booking_url',
        'booking_mode',
        'price_note',
        'last_crawled_at',
      ];
      for (const field of patchableFields) {
        if (input[field as keyof SaveTourWithPricingInput] !== undefined) {
          rpcTourPayload[field] = tourFields[field];
        }
      }
      if (
        input.slug !== undefined &&
        (!validated.slug || validated.slug.length === 0)
      ) {
        delete rpcTourPayload.slug;
      }
    } else {
      const resolvedSlug =
        validated.slug && validated.slug.length > 0
          ? validated.slug
          : await generateUniqueTourSlug(shop.slug, validated.name);

      rpcTourPayload = {
        ...tourFields,
        shop_id: shopId,
        slug: resolvedSlug,
      };
    }

    const rpcPricesPayload =
      prices !== undefined
        ? prices.map((p, idx) => ({
            ...p,
            sort_order: p.sort_order ?? idx,
          }))
        : null;

    const rpcExtrasPayload =
      extras !== undefined
        ? extras.map((e, idx) => ({
            ...e,
            sort_order: e.sort_order ?? idx,
          }))
        : null;

    const { data: savedData, error: rpcError } = await (admin as any).rpc(
      'save_tour_with_pricing',
      {
        p_tour: rpcTourPayload,
        p_prices: rpcPricesPayload,
        p_extras: rpcExtrasPayload,
      }
    );

    if (rpcError) {
      if (rpcError.code === '23505' || rpcError.code === '40001') {
        throw new TourServiceError(
          rpcError.message || 'Tour conflict or stale write detected',
          409
        );
      }
      if (rpcError.code === 'P0002') {
        throw new TourServiceError(rpcError.message || 'Tour not found', 404);
      }
      if (rpcError.code === '42501') {
        throw new TourServiceError(rpcError.message || 'Tour does not belong to shop', 403);
      }
      if (rpcError.code === '23514' || rpcError.code === '22P02') {
        throw new TourServiceError(rpcError.message || 'Invalid tour data', 400);
      }
      throw new TourServiceError(`Failed to save tour: ${rpcError.message}`, 500);
    }

    revalidateTourCaches({ shopId, shopUrl: shop.url });

    return normalizeAdminTour(savedData);
  },

  /**
   * Replace only tour_prices on an existing tour atomically.
   */
  async setTourPrices(tourId: string, prices: TourPriceInput[]): Promise<AdminTourRecord> {
    const parsed = tourPricesArraySchema.safeParse(prices);
    if (!parsed.success) {
      throw new TourServiceError(
        parsed.error.issues[0]?.message || 'Invalid tour prices payload',
        400
      );
    }
    return this.saveTourWithPricing({ id: tourId, prices: parsed.data });
  },

  /**
   * Replace only tour_extras on an existing tour atomically.
   */
  async setTourExtras(tourId: string, extras: TourExtraInput[]): Promise<AdminTourRecord> {
    const parsed = tourExtrasArraySchema.safeParse(extras);
    if (!parsed.success) {
      throw new TourServiceError(
        parsed.error.issues[0]?.message || 'Invalid tour extras payload',
        400
      );
    }
    return this.saveTourWithPricing({ id: tourId, extras: parsed.data });
  },

  /**
   * Hard-delete a tour (tour_leads retain tour_name_snapshot with tour_id = NULL via ON DELETE SET NULL).
   */
  async deleteTour(tourId: string): Promise<{ deleted: true; id: string; shopId: string }> {
    const existing = await this.getAdminTourById(tourId);
    if (!existing) {
      throw new TourServiceError('Tour not found', 404);
    }

    const shop = await loadShopSummaryForTour(existing.shop_id);
    const admin = getSupabaseAdmin();
    const { error } = await (admin.from('tours') as any).delete().eq('id', tourId);

    if (error) {
      throw new TourServiceError(`Failed to delete tour: ${error.message}`, 500);
    }

    revalidateTourCaches({ shopId: existing.shop_id, shopUrl: shop?.url });

    return { deleted: true, id: tourId, shopId: existing.shop_id };
  },

  // ============================================================================
  // Admin Tour Leads Operations
  // ============================================================================

  async listTourLeads(filters: {
    status?: TourLeadStatus;
    shopId?: string;
    tourId?: string;
    from?: string;
    to?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<{ leads: AdminTourLeadRecord[]; total: number; newCount: number }> {
    const admin = getSupabaseAdmin();
    const limit = Math.min(Math.max(filters.limit ?? 100, 1), 500);
    const offset = Math.max(filters.offset ?? 0, 0);

    let query = (admin.from('tour_leads') as any).select(
      `
        *,
        rental_shops (
          id,
          provider_name,
          slug,
          cities (
            name,
            provinces (
              name,
              countries (name)
            )
          )
        ),
        tours (
          id,
          slug
        )
      `,
      { count: 'exact' }
    );

    if (filters.status) {
      query = query.eq('status', filters.status);
    }
    if (filters.shopId) {
      query = query.eq('shop_id', filters.shopId);
    }
    if (filters.tourId) {
      query = query.eq('tour_id', filters.tourId);
    }
    if (filters.from) {
      query = query.gte('created_at', `${filters.from}T00:00:00.000Z`);
    }
    if (filters.to) {
      query = query.lte('created_at', `${filters.to}T23:59:59.999Z`);
    }

    query = query
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + limit - 1);

    const [listRes, newCountRes] = await Promise.all([
      query,
      (admin.from('tour_leads') as any)
        .select('id', { count: 'exact', head: true })
        .eq('status', 'new'),
    ]);

    if (listRes.error) {
      throw new TourServiceError(`Failed to fetch tour leads: ${listRes.error.message}`, 500);
    }

    const leads: AdminTourLeadRecord[] = (listRes.data || []).map((row: any) => {
      const shop = row.rental_shops;
      const tour = row.tours;
      const { rental_shops: _rs, tours: _t, ...rest } = row;
      return {
        ...rest,
        shop_name: shop?.provider_name ?? null,
        shop_url: shop?.slug ? getShopUrl(shop) : null,
        tour_slug: tour?.slug ?? null,
      };
    });

    return {
      leads,
      total: listRes.count ?? leads.length,
      newCount: newCountRes?.count ?? 0,
    };
  },

  async getTourLeadById(leadId: string): Promise<AdminTourLeadRecord | null> {
    const admin = getSupabaseAdmin();
    const { data, error } = await (admin.from('tour_leads') as any)
      .select(
        `
          *,
          rental_shops (
            id,
            provider_name,
            slug,
            cities (
              name,
              provinces (
                name,
                countries (name)
              )
            )
          ),
          tours (
            id,
            slug
          )
        `
      )
      .eq('id', leadId)
      .maybeSingle();

    if (error) {
      throw new TourServiceError(`Failed to fetch tour lead: ${error.message}`, 500);
    }
    if (!data) return null;

    const shop = data.rental_shops;
    const tour = data.tours;
    const { rental_shops: _rs, tours: _t, ...rest } = data;
    return {
      ...rest,
      shop_name: shop?.provider_name ?? null,
      shop_url: shop?.slug ? getShopUrl(shop) : null,
      tour_slug: tour?.slug ?? null,
    };
  },

  async updateTourLead(
    leadId: string,
    updates: { status?: TourLeadStatus; admin_notes?: string | null }
  ): Promise<TourLeadRow> {
    const admin = getSupabaseAdmin();
    const payload: Record<string, unknown> = {};
    if (updates.status !== undefined) payload.status = updates.status;
    if (updates.admin_notes !== undefined) payload.admin_notes = updates.admin_notes;

    const { data, error } = await (admin.from('tour_leads') as any)
      .update(payload)
      .eq('id', leadId)
      .select('*')
      .maybeSingle();

    if (error) {
      throw new TourServiceError(`Failed to update tour lead: ${error.message}`, 500);
    }
    if (!data) {
      throw new TourServiceError('Tour lead not found', 404);
    }

    return data as TourLeadRow;
  },

  formatTourLeadsCsv(leads: AdminTourLeadRecord[]): string {
    const headers = [
      'id',
      'created_at',
      'status',
      'notification_status',
      'shop_id',
      'shop_name',
      'tour_id',
      'tour_name',
      'requested_date',
      'riders',
      'include_similar_shops',
      'name',
      'email',
      'phone',
      'message',
      'source_page',
      'admin_notes',
    ];

    const lines = [headers.join(',')];

    for (const lead of leads) {
      const row = [
        lead.id,
        lead.created_at,
        lead.status,
        lead.notification_status,
        lead.shop_id,
        lead.shop_name ?? '',
        lead.tour_id ?? '',
        lead.tour_name_snapshot,
        lead.requested_date,
        lead.riders,
        lead.include_similar_shops ? 'true' : 'false',
        lead.name,
        lead.email,
        lead.phone ?? '',
        lead.message ?? '',
        lead.source_page,
        lead.admin_notes ?? '',
      ].map(escapeCsvCell);

      lines.push(row.join(','));
    }

    return `${lines.join('\r\n')}\r\n`;
  },
};

export type { TourLeadNotificationStatus, TourLeadStatus };
export default tourService;
