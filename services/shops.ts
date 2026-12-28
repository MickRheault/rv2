import { supabase } from '@/lib/supabase/client'
import { Database } from '@/lib/supabase/database.types'
import { SupabaseClient } from '@supabase/supabase-js'
import { PremiumFeatureConfig } from '@/types/premium-listings'
import { hydrateRentalOffersFromRows } from '@/lib/rental-offers'
import { isTourPubliclyEligible, MAX_PUBLIC_TOURS_PER_SHOP, type PublicShopTour } from '@/lib/tours'
import {
  UUID_REGEX,
  doesShopMatchScope,
  filterMatchingShopIds,
  normalizeModelKey,
  pickBestMatchingShopId,
  pickBestShopMatch,
  stripDiacritics,
  toSlugKey,
} from '@/lib/mcp/search-normalization'

const typedSupabase = supabase as unknown as SupabaseClient<Database>

// Lazily initialized admin client to avoid requiring keys at build time
let supabaseAdminSingleton: SupabaseClient<Database> | null = null;

function getSupabaseAdmin(): SupabaseClient<Database> {
  if (supabaseAdminSingleton) return supabaseAdminSingleton;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    console.warn('SUPABASE_SERVICE_ROLE_KEY is missing. Admin operations may fail.')
    // Fallback to anon client if key is missing (will fail RLS if privileges required)
    return typedSupabase;
  }

  supabaseAdminSingleton = new SupabaseClient<Database>(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });

  return supabaseAdminSingleton;
}

type RentalShop = Database['public']['Tables']['rental_shops']['Row']
type City = Database['public']['Tables']['cities']['Row']
type Province = Database['public']['Tables']['provinces']['Row']
type Country = Database['public']['Tables']['countries']['Row']
type BusinessStatus = Database['public']['Tables']['business_statuses']['Row']
type RentalShopInclusion = Database['public']['Tables']['rental_shop_inclusions']['Row']
type RentalShopServiceLocation = Database['public']['Tables']['rental_shop_service_locations']['Row']
type RentalShopCondition = Database['public']['Tables']['rental_shop_conditions']['Row']
type ConditionType = Database['public']['Tables']['condition_types']['Row']
type MotorcycleRental = Database['public']['Tables']['motorcycle_rentals']['Row']
type RentalRateTier = Database['public']['Tables']['rental_rate_tiers']['Row']
type Brand = Database['public']['Tables']['brands']['Row']
type Category = Database['public']['Tables']['categories']['Row']

export interface ShopWithDetails extends RentalShop {
  cities: (City & {
    provinces: Province & {
      countries: Country | null
    } | null
  }) | null
  business_statuses: BusinessStatus | null
  rental_shop_inclusions: Array<
    Pick<RentalShopInclusion, 'id' | 'shop_id' | 'inclusion_text'> & Partial<RentalShopInclusion>
  >
  tours?: PublicShopTour[]
  tour_count?: number
  rental_shop_service_locations: RentalShopServiceLocation[]
  rental_shop_conditions?: Array<
    Pick<RentalShopCondition, 'id' | 'shop_id' | 'condition_type_id' | 'condition_value' | 'notes'> &
      Partial<RentalShopCondition> & {
        condition_types: Pick<ConditionType, 'id' | 'name' | 'description'> | ConditionType | null
      }
  >
  motorcycle_count?: number
  premium?: PremiumFeatureConfig
  category_names?: string[]
}

export type ShopMotorcycleListingItem = Omit<
  MotorcycleRental,
  'conditions_details' | 'specifications_details' | 'source_url'
> &
  Partial<Pick<MotorcycleRental, 'conditions_details' | 'specifications_details' | 'source_url'>> & {
    brands: Pick<Brand, 'id' | 'name'> | Brand | null
    categories: Pick<Category, 'id' | 'name' | 'description'> | Category | null
    rental_rate_tiers: RentalRateTier[]
    motorcycle_conditions?: Array<{
      motorcycle_id: string
      condition_type_id: string
      notes: string | null
      condition_types: Pick<ConditionType, 'id' | 'name' | 'description'> | ConditionType | null
    }>
  }

export interface ShopWithMotorcycles extends ShopWithDetails {
  motorcycle_rentals: ShopMotorcycleListingItem[]
}

export interface ShopSearchFilters {
  cityId?: string
  provinceId?: string
  countryCode?: string
  minRating?: number
  businessStatus?: number
  hasTours?: boolean
  hasServiceLocations?: boolean
  includeConditions?: boolean
  query?: string // Search in provider_name or business_description
  sortBy?: 'rating_desc' | 'rating_asc' | 'review_count_desc' | 'name_asc' | 'newest'
  limit?: number
  offset?: number
}

// Define active business statuses that should be visible on the platform
export const ACTIVE_BUSINESS_STATUSES = [
  'OPERATIONAL',
  'operational',
  'Operational',
  'active',
  'ACTIVE',
  'Active',
];

const ACTIVE_BUSINESS_STATUS_SET = new Set(
  ACTIVE_BUSINESS_STATUSES.map((status) => status.toLowerCase())
);

export interface ShopBusinessStatusLike {
  business_status_id?: number | null;
  business_statuses?:
    | { status_code?: string | null }
    | Array<{ status_code?: string | null }>
    | null;
}

export function isActiveBusinessStatusCode(
  statusCode: string | null | undefined
): boolean {
  if (typeof statusCode !== 'string') return false;
  const normalized = statusCode.trim().toLowerCase();
  return normalized.length > 0 && ACTIVE_BUSINESS_STATUS_SET.has(normalized);
}

export function extractShopBusinessStatusCode(
  shop:
    | ShopBusinessStatusLike
    | ShopBusinessStatusLike[]
    | null
    | undefined
): string | null {
  const target = Array.isArray(shop) ? shop[0] : shop;
  if (!target || typeof target !== 'object') return null;

  const statusesRel = target.business_statuses;
  if (Array.isArray(statusesRel)) {
    const firstCode = statusesRel[0]?.status_code;
    return typeof firstCode === 'string' ? firstCode : null;
  }
  if (statusesRel && typeof statusesRel === 'object') {
    return typeof statusesRel.status_code === 'string'
      ? statusesRel.status_code
      : null;
  }

  return null;
}

export function isShopBusinessStatusActive(
  shop:
    | ShopBusinessStatusLike
    | ShopBusinessStatusLike[]
    | null
    | undefined,
  activeStatusIds?: number[]
): boolean {
  const target = Array.isArray(shop) ? shop[0] : shop;
  if (!target || typeof target !== 'object') return false;

  const statusCode = extractShopBusinessStatusCode(target);
  if (statusCode !== null) {
    if (!isActiveBusinessStatusCode(statusCode)) {
      return false;
    }
    if (
      activeStatusIds !== undefined &&
      typeof target.business_status_id === 'number'
    ) {
      return (
        activeStatusIds.length > 0 &&
        activeStatusIds.includes(target.business_status_id)
      );
    }
    return true;
  }

  if (
    activeStatusIds !== undefined &&
    target.business_statuses === undefined &&
    typeof target.business_status_id === 'number'
  ) {
    return (
      activeStatusIds.length > 0 &&
      activeStatusIds.includes(target.business_status_id)
    );
  }

  return false;
}

export const REFERENCE_CACHE_TTL_MS = 24 * 60 * 60 * 1000

const registeredCacheClearers = new Set<() => void>()

export function clearAllTtlCaches(): void {
  for (const clear of registeredCacheClearers) {
    clear()
  }
}

export function createTtlListCache<T>(ttlMs: number = REFERENCE_CACHE_TTL_MS) {
  let entry: { value: T[]; expiresAt: number } | null = null
  const clear = () => {
    entry = null
  }
  registeredCacheClearers.add(clear)
  return {
    clear,
    async getOrLoad(loader: () => Promise<T[]>): Promise<T[]> {
      const now = Date.now()
      if (entry && entry.expiresAt > now) {
        return [...entry.value]
      }
      const items = await loader()
      if (items.length > 0) {
        entry = { value: items, expiresAt: now + ttlMs }
      }
      return [...items]
    },
  }
}

const activeBusinessStatusIdsCache = createTtlListCache<number>()

export const MOTORCYCLE_LISTING_BASE_COLUMNS = `
  id,
  shop_id,
  brand_id,
  category_id,
  model,
  year,
  year_to,
  engine_capacity_cc,
  rental_rate_per_day,
  rental_rate_currency,
  availability_status,
  created_at,
  updated_at
`

export const MOTORCYCLE_LISTING_RATE_TIERS_COLUMNS = `
  id,
  motorcycle_id,
  min_days,
  max_days,
  rate_per_day,
  currency
`

export const MOTORCYCLE_LISTING_OFFERS_COLUMNS = `
  id,
  motorcycle_id,
  parent_offer_id,
  offer_type,
  amount,
  currency,
  billing_basis,
  duration_unit,
  min_duration,
  max_duration,
  min_commitment_value,
  min_commitment_unit,
  billing_increment_value,
  billing_increment_unit,
  supplier_label,
  is_from,
  calendar_eligibility,
  overlap_policy,
  sort_order
`

export const MOTORCYCLE_LISTING_PRICING_JOINS = `
  rental_rate_tiers (
    ${MOTORCYCLE_LISTING_RATE_TIERS_COLUMNS}
  ),
  rental_offers (
    ${MOTORCYCLE_LISTING_OFFERS_COLUMNS}
  )
`

export const MOTORCYCLE_LISTING_CONDITIONS_SELECT = `conditions_details,
  motorcycle_conditions (
    motorcycle_id,
    condition_type_id,
    notes,
    condition_types (
      id,
      name,
      description
    )
  )`

export const RENTAL_SHOP_INCLUSIONS_SELECT = `rental_shop_inclusions (
    id,
    shop_id,
    inclusion_text
  )`

export const RENTAL_SHOP_CONDITIONS_SELECT = `rental_shop_conditions (
    id,
    shop_id,
    condition_type_id,
    condition_value,
    notes,
    condition_types (
      id,
      name,
      description
    )
  )`

export const SHOP_TOURS_PUBLIC_SELECT = `tours (
    id, shop_id, slug, name, summary, status, bike_included, tour_type, riding, style,
    duration_days, duration_nights, duration_hours, duration_text, distance_km,
    group_min, group_max, difficulty, booking_url, booking_mode, price_note, created_at,
    tour_prices (id, label, amount, currency, basis, unit, is_from, bike_model, riders_min, riders_max, room, sort_order)
  )`

export const SHOP_TOURS_COUNT_SELECT = `tours (count)`

function applyPublicToursLimit(query: any): any {
  let next = query
  if (next && typeof next.order === 'function') {
    next = next.order('created_at', { referencedTable: 'tours', ascending: true })
    if (next && typeof next.order === 'function') {
      next = next.order('id', { referencedTable: 'tours', ascending: true })
    }
  }
  if (next && typeof next.limit === 'function') {
    next = next.limit(MAX_PUBLIC_TOURS_PER_SHOP, { referencedTable: 'tours' })
  }
  return next
}

export const SHOP_MOTORCYCLE_RENTALS_SELECT = `
  ${MOTORCYCLE_LISTING_BASE_COLUMNS},
  brands (id, name),
  categories (id, name, description),
  ${MOTORCYCLE_LISTING_PRICING_JOINS}
`

// Helper function to get active business status IDs (memoized with TTL once non-empty)
export async function getActiveBusinessStatusIds(): Promise<number[]> {
  return activeBusinessStatusIdsCache.getOrLoad(async () => {
    const { data: activeBusinessStatuses } = await typedSupabase
      .from('business_statuses')
      .select('id')
      .in('status_code', ACTIVE_BUSINESS_STATUSES)

    return activeBusinessStatuses
      ? (activeBusinessStatuses as any[]).map((status: any) => status.id)
      : []
  })
}

// Helper function to apply active status filter to a query
function applyActiveStatusFilterSync(query: any, activeStatusIds: number[]): any {
  if (activeStatusIds.length > 0) {
    return query.in('business_status_id', activeStatusIds)
  }
  // If no active statuses, return query that matches nothing
  return query.eq('id', 'impossible-id-that-will-never-match')
}

export const UNAVAILABLE_MOTORCYCLE_STATUS = 'unavailable' as const
export const AVAILABLE_MOTORCYCLE_OR_FILTER =
  'availability_status.is.null,availability_status.neq.unavailable'

export function isMotorcycleAvailable(
  motorcycle: { availability_status?: string | null } | null | undefined
): boolean {
  return Boolean(motorcycle) && motorcycle?.availability_status !== UNAVAILABLE_MOTORCYCLE_STATUS
}

export function applyAvailableMotorcycleFilterSync(query: any): any {
  if (query && typeof query.or === 'function') {
    return query.or(AVAILABLE_MOTORCYCLE_OR_FILTER)
  }
  return query
}

export function filterAvailableMotorcycles<T extends { availability_status?: string | null }>(
  rows: T[] | null | undefined
): T[] {
  if (!Array.isArray(rows)) return []
  return rows.filter((row) => isMotorcycleAvailable(row))
}

export function attachHydratedRentalOffers<T extends Record<string, any>>(row: T): T {
  if (!row || typeof row !== 'object') return row
  if ('rental_offers' in row) {
    return {
      ...row,
      rental_offers: hydrateRentalOffersFromRows(row.rental_offers),
    }
  }
  return row
}

function filterPublicShopTours<T extends { tours?: any[] | null; tour_count?: number }>(shop: T): T {
  if (!shop || typeof shop !== 'object') {
    return shop
  }
  const rawTours = Array.isArray(shop.tours) ? shop.tours : []

  // Handle PostgREST aggregate count shape: tours: [{ count: N }]
  if (
    rawTours.length === 1 &&
    rawTours[0] &&
    typeof rawTours[0] === 'object' &&
    typeof rawTours[0].count === 'number' &&
    !('id' in rawTours[0])
  ) {
    return {
      ...shop,
      tours: [],
      tour_count: rawTours[0].count,
    }
  }

  const eligibleTours = rawTours
    .map((tour: any) => ({
      ...tour,
      distance_km:
        tour?.distance_km !== null && tour?.distance_km !== undefined
          ? Number(tour.distance_km)
          : null,
      tour_prices: Array.isArray(tour?.tour_prices)
        ? [...tour.tour_prices]
            .map((p: any) => ({
              ...p,
              amount: typeof p?.amount === 'string' ? Number(p.amount) : p?.amount,
              sort_order: typeof p?.sort_order === 'number' ? p.sort_order : 0,
            }))
            .sort((a: any, b: any) => {
              const sortDiff = (a.sort_order ?? 0) - (b.sort_order ?? 0)
              return sortDiff !== 0 ? sortDiff : (a.amount ?? 0) - (b.amount ?? 0)
            })
        : [],
    }))
    .filter((tour: any) => isTourPubliclyEligible(tour))
    .slice(0, MAX_PUBLIC_TOURS_PER_SHOP)

  return {
    ...shop,
    tours: eligibleTours,
    tour_count: typeof shop.tour_count === 'number' ? shop.tour_count : eligibleTours.length,
  }
}

function filterAvailableShopMotorcycles<T extends { motorcycle_rentals?: any[]; tours?: any[] | null }>(shop: T): T {
  if (!shop) {
    return shop
  }
  const withTours = filterPublicShopTours(shop)
  if (!Array.isArray(withTours.motorcycle_rentals)) {
    return withTours
  }
  return {
    ...withTours,
    motorcycle_rentals: filterAvailableMotorcycles(withTours.motorcycle_rentals).map((m: any) =>
      attachHydratedRentalOffers(m)
    ),
  }
}

function buildShopTextOrClauses(
  rawInput: string,
  options: { includeDescription?: boolean; includeSlugPrefixes?: boolean } = {}
): string[] {
  const trimmed = rawInput.trim()
  if (!trimmed) return []

  const safeSlug = toSlugKey(trimmed)
  const rawSafeName = trimmed
    .replace(/[(),%]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const safeName = stripDiacritics(trimmed)
    .replace(/[-_]+/g, ' ')
    .replace(/[(),%]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const hyphenFusedSlug = toSlugKey(
    trimmed.replace(/([a-zA-Z0-9])[-_]+([a-zA-Z0-9])/g, '$1$2')
  )
  const compactSlug = normalizeModelKey(trimmed)

  const slugTokens = safeSlug.split('-').filter(Boolean)
  const slugPrefix =
    options.includeSlugPrefixes && slugTokens.length >= 2
      ? slugTokens.slice(0, 2).join('-')
      : ''
  const fusedFirstTwo = slugTokens.length >= 2 ? `${slugTokens[0]}${slugTokens[1]}` : ''
  const fusedPrefix =
    options.includeSlugPrefixes && fusedFirstTwo.length >= 4 ? fusedFirstTwo : ''

  return Array.from(
    new Set(
      [
        safeSlug ? `slug.ilike.%${safeSlug}%` : '',
        slugPrefix && slugPrefix !== safeSlug ? `slug.ilike.${slugPrefix}%` : '',
        hyphenFusedSlug && hyphenFusedSlug !== safeSlug
          ? `slug.ilike.%${hyphenFusedSlug}%`
          : '',
        compactSlug.length >= 4 &&
        compactSlug !== safeSlug &&
        compactSlug !== hyphenFusedSlug
          ? `slug.ilike.%${compactSlug}%`
          : '',
        fusedPrefix && fusedPrefix !== safeSlug ? `slug.ilike.${fusedPrefix}%` : '',
        rawSafeName ? `provider_name.ilike.%${rawSafeName}%` : '',
        safeName && safeName !== rawSafeName ? `provider_name.ilike.%${safeName}%` : '',
        options.includeDescription && rawSafeName
          ? `business_description.ilike.%${rawSafeName}%`
          : '',
        options.includeDescription && safeName && safeName !== rawSafeName
          ? `business_description.ilike.%${safeName}%`
          : '',
      ].filter(Boolean)
    )
  )
}

function buildNarrowShopReferenceSelect(innerJoin: string): string {
  return `
      id,
      provider_name,
      slug,
      city_id,
      business_status_id,
      cities${innerJoin} (
        id,
        name,
        province_id,
        provinces${innerJoin} (
          id,
          name,
          country_code,
          countries (
            code,
            name
          )
        )
      )
    `
}

async function fetchScopedActiveShopCandidates(options: {
  cityId?: string
  provinceId?: string
  countryCode?: string
  countryCityIds?: string[] | null
  businessStatus?: number
  activeStatusIds: number[]
  catalogCountries?: Array<{ code?: string | null; name?: string | null }>
  limit?: number
}): Promise<any[]> {
  const {
    cityId,
    provinceId,
    countryCode,
    countryCityIds,
    businessStatus,
    activeStatusIds,
    catalogCountries = [],
    limit = 500,
  } = options

  const innerJoin = Boolean(
    (provinceId || (countryCode && !countryCityIds)) && !cityId
  )
    ? '!inner'
    : ''

  const fromTable = typedSupabase.from('rental_shops')
  if (!fromTable || typeof fromTable.select !== 'function') return []

  let query: any = fromTable.select(buildNarrowShopReferenceSelect(innerJoin))
  if (!query) return []

  if (cityId && typeof query.eq === 'function') {
    query = query.eq('city_id', cityId)
  } else if (provinceId && typeof query.eq === 'function') {
    query = query.eq('cities.province_id', provinceId)
  } else if (countryCityIds && typeof query.in === 'function') {
    query = query.in('city_id', countryCityIds)
  } else if (countryCode && typeof query.eq === 'function') {
    query = query.eq('cities.provinces.country_code', countryCode)
  }

  query = applyActiveStatusFilterSync(query, activeStatusIds)

  if (businessStatus !== undefined && typeof query?.eq === 'function') {
    query = query.eq('business_status_id', businessStatus)
  }

  if (typeof query?.limit === 'function') {
    query = query.limit(limit)
  } else if (typeof query?.range === 'function') {
    query = query.range(0, Math.max(0, limit - 1))
  }

  if (!query || typeof query.then !== 'function') return []

  const result = await query
  if (result?.error || !Array.isArray(result?.data) || result.data.length === 0) {
    return []
  }

  return result.data.filter((row: any) =>
    doesShopMatchScope(
      row,
      {
        cityId,
        countryCode,
        requireCityMetadata: Boolean(cityId),
      },
      catalogCountries
    )
  )
}

export const shopService = {
  // Get paginated shops with filters
  async getShops(filters: ShopSearchFilters = {}) {
    const {
      cityId,
      provinceId,
      countryCode,
      minRating,
      businessStatus,
      hasTours,
      hasServiceLocations,
      includeConditions = false,
      query,
      sortBy = 'rating_desc',
      limit = 20,
      offset = 0
    } = filters

    const shopInclusionsSelect = includeConditions
      ? RENTAL_SHOP_INCLUSIONS_SELECT
      : 'rental_shop_inclusions (*)'
    const shopConditionsSelectFragment = includeConditions
      ? `,
        ${RENTAL_SHOP_CONDITIONS_SELECT}`
      : ''
    const shopSelect: string = `
        *,
        cities (
          id,
          name,
          province_id,
          provinces (
            id,
            name,
            country_code,
            countries (
              code,
              name
            )
          )
        ),
        business_statuses (*),
        ${shopInclusionsSelect},
        ${SHOP_TOURS_COUNT_SELECT},
        rental_shop_service_locations (*)${shopConditionsSelectFragment}
      `

    let countryCityIds: string[] | null = null
    if (!cityId && !provinceId && countryCode) {
      // For country filtering, we need to get city IDs through provinces for reliable filtering
      const { data: provinces } = await typedSupabase
        .from('provinces')
        .select('id')
        .eq('country_code', countryCode)

      if (provinces && provinces.length > 0) {
        const provinceIds = (provinces as any[]).map((p: any) => p.id)

        // Get city IDs for these provinces
        const { data: cities } = await typedSupabase
          .from('cities')
          .select('id')
          .in('province_id', provinceIds)

        if (cities && cities.length > 0) {
          countryCityIds = (cities as any[]).map((c: any) => c.id)
        } else {
          // No cities found for this country, return empty result
          return { shops: [], total: 0 }
        }
      } else {
        // No provinces found for this country, return empty result
        return { shops: [], total: 0 }
      }
    }

    // Filter by active business statuses only (shop visibility control)
    const activeStatusIds = await getActiveBusinessStatusIds()

    const executeShopListQuery = async (options: {
      orExpr?: string
      matchedIds?: string[]
    }) => {
      let shopQuery = typedSupabase
        .from('rental_shops')
        .select(shopSelect, { count: 'exact' })

      if (cityId) {
        shopQuery = shopQuery.eq('city_id', cityId)
      } else if (provinceId) {
        shopQuery = shopQuery.eq('cities.province_id', provinceId)
      } else if (countryCityIds) {
        shopQuery = shopQuery.in('city_id', countryCityIds)
      }

      shopQuery = applyActiveStatusFilterSync(shopQuery, activeStatusIds)

      if (minRating !== undefined) {
        shopQuery = shopQuery.gte('rating', minRating)
      }
      if (businessStatus !== undefined) {
        shopQuery = shopQuery.eq('business_status_id', businessStatus)
      }
      if (options.matchedIds && options.matchedIds.length > 0) {
        shopQuery = shopQuery.in('id', options.matchedIds)
      } else if (options.orExpr) {
        shopQuery = shopQuery.or(options.orExpr)
      }

      switch (sortBy) {
        case 'rating_desc':
          shopQuery = shopQuery.order('rating', { ascending: false, nullsFirst: false })
          break
        case 'rating_asc':
          shopQuery = shopQuery.order('rating', { ascending: true, nullsFirst: false })
          break
        case 'review_count_desc':
          shopQuery = shopQuery.order('review_count', { ascending: false, nullsFirst: false })
          break
        case 'name_asc':
          shopQuery = shopQuery.order('provider_name', { ascending: true })
          break
        case 'newest':
        default:
          shopQuery = shopQuery.order('created_at', { ascending: false })
          break
      }

      shopQuery = shopQuery.range(offset, offset + limit - 1)
      return await shopQuery
    }

    const trimmedQuery = query?.trim() || ''
    const orClauses = trimmedQuery
      ? buildShopTextOrClauses(trimmedQuery, {
          includeDescription: true,
          includeSlugPrefixes: false,
        })
      : []

    let { data, error, count } = await executeShopListQuery({
      orExpr: orClauses.length > 0 ? orClauses.join(',') : undefined,
    })

    if (error) {
      console.error('Error fetching shops:', error)
      throw error
    }

    if (trimmedQuery) {
      try {
        const scopedCandidates = await fetchScopedActiveShopCandidates({
          cityId,
          provinceId,
          countryCode,
          countryCityIds,
          businessStatus,
          activeStatusIds,
        })
        const matchedIds = filterMatchingShopIds(scopedCandidates, trimmedQuery)
        if (matchedIds.length > 0) {
          const primaryIds = ((data || []) as any[])
            .map((row) => row?.id)
            .filter((id): id is string => typeof id === 'string' && id.length > 0)
          const primaryIdSet = new Set(primaryIds)
          const missingIds = matchedIds.filter((id) => !primaryIdSet.has(id))

          if (missingIds.length > 0) {
            let allPrimaryIds = primaryIds
            if ((count ?? 0) > primaryIds.length && orClauses.length > 0) {
              const fromTable = typedSupabase.from('rental_shops')
              let primaryIdQuery: any =
                fromTable && typeof fromTable.select === 'function'
                  ? fromTable.select(
                      provinceId && !cityId ? 'id, cities!inner(province_id)' : 'id'
                    )
                  : null
              if (primaryIdQuery) {
                if (cityId && typeof primaryIdQuery.eq === 'function') {
                  primaryIdQuery = primaryIdQuery.eq('city_id', cityId)
                } else if (provinceId && typeof primaryIdQuery.eq === 'function') {
                  primaryIdQuery = primaryIdQuery.eq('cities.province_id', provinceId)
                } else if (countryCityIds && typeof primaryIdQuery.in === 'function') {
                  primaryIdQuery = primaryIdQuery.in('city_id', countryCityIds)
                }
                primaryIdQuery = applyActiveStatusFilterSync(primaryIdQuery, activeStatusIds)
                if (minRating !== undefined && typeof primaryIdQuery.gte === 'function') {
                  primaryIdQuery = primaryIdQuery.gte('rating', minRating)
                }
                if (businessStatus !== undefined && typeof primaryIdQuery.eq === 'function') {
                  primaryIdQuery = primaryIdQuery.eq('business_status_id', businessStatus)
                }
                if (typeof primaryIdQuery.or === 'function') {
                  primaryIdQuery = primaryIdQuery.or(orClauses.join(','))
                }
                if (typeof primaryIdQuery.limit === 'function') {
                  primaryIdQuery = primaryIdQuery.limit(500)
                } else if (typeof primaryIdQuery.range === 'function') {
                  primaryIdQuery = primaryIdQuery.range(0, 499)
                }
                if (primaryIdQuery && typeof primaryIdQuery.then === 'function') {
                  const primaryIdRes = await primaryIdQuery
                  if (Array.isArray(primaryIdRes?.data)) {
                    allPrimaryIds = primaryIdRes.data
                      .map((r: any) => r?.id)
                      .filter(
                        (id: unknown): id is string => typeof id === 'string' && id.length > 0
                      )
                  }
                }
              }
            }

            const mergedIds = Array.from(new Set([...allPrimaryIds, ...matchedIds]))
            const retryRes = await executeShopListQuery({ matchedIds: mergedIds })
            if (!retryRes?.error && Array.isArray(retryRes?.data)) {
              data = retryRes.data
              count = retryRes.count ?? retryRes.data.length
            }
          }
        }
      } catch {
        // Ignore fallback errors in isolated test mocks and return primary result
      }
    }

    // Filter by display-gated tours / service locations if specified (post-query filtering)
    let filteredData = ((data || []) as unknown as ShopWithDetails[]).map((shop) =>
      filterPublicShopTours(shop)
    )
    if (hasTours) {
      filteredData = filteredData.filter(
        shop => (shop.tour_count ?? (shop.tours || []).length) > 0
      )
    }
    if (hasServiceLocations) {
      filteredData = filteredData.filter(shop => shop.rental_shop_service_locations.length > 0)
    }

    // Augment with category names per shop for UI pills using a single batched query
    try {
      const shopIds = filteredData.map(s => s.id)
      if (shopIds.length > 0) {
        const rentalsCatQuery = applyAvailableMotorcycleFilterSync(
          typedSupabase
            .from('motorcycle_rentals')
            .select('shop_id, availability_status, categories ( name )')
            .in('shop_id', shopIds)
        )
        const { data: rentalsWithCats } = await rentalsCatQuery

        const shopIdToCategoryNames = new Map<string, Set<string>>()
        for (const row of filterAvailableMotorcycles(rentalsWithCats as any[])) {
          const sid = (row as any).shop_id as string
          const catName = (row as any).categories?.name as string | null
          if (!sid || !catName) continue
          if (!shopIdToCategoryNames.has(sid)) shopIdToCategoryNames.set(sid, new Set<string>())
          shopIdToCategoryNames.get(sid)!.add(catName)
        }

        filteredData = filteredData.map(s => ({
          ...s,
          category_names: Array.from(shopIdToCategoryNames.get(s.id) || new Set<string>())
        }))
      }
    } catch (e) {
      console.warn('Warning: failed to augment shops with category names', e)
    }

    return {
      shops: filteredData,
      total: count || 0
    }
  },

  // Get single shop by ID with full details
  async getShopById(id: string, options?: { includeMotorcycleConditions?: boolean }) {
    const motorcycleRentalsSelect = options?.includeMotorcycleConditions
      ? `${SHOP_MOTORCYCLE_RENTALS_SELECT},
          ${MOTORCYCLE_LISTING_CONDITIONS_SELECT}`
      : SHOP_MOTORCYCLE_RENTALS_SELECT

    const shopByIdQuery = applyPublicToursLimit(
      typedSupabase
        .from('rental_shops')
        .select(`
        *,
        cities (
          *,
          provinces (
            *,
            countries (*)
          )
        ),
        business_statuses (*),
        rental_shop_inclusions (*),
        ${SHOP_TOURS_PUBLIC_SELECT},
        rental_shop_service_locations (*),
        ${RENTAL_SHOP_CONDITIONS_SELECT},
        motorcycle_rentals (
          ${motorcycleRentalsSelect}
        )
      `)
        .eq('id', id)
    )
    const { data, error } = await shopByIdQuery.single()

    if (error) {
      console.error('Error fetching shop:', error)
      throw error
    }

    // Apply active status filter - check if shop is active before returning
    const activeStatusIds = await getActiveBusinessStatusIds()
    if (!isShopBusinessStatusActive(data as any, activeStatusIds)) {
      throw new Error('Shop not found or not available')
    }

    return filterAvailableShopMotorcycles(data as ShopWithMotorcycles)
  },

  // Get shop by slug
  async getShopBySlug(slug: string) {
    const shopBySlugQuery = applyPublicToursLimit(
      typedSupabase
        .from('rental_shops')
        .select(`
        *,
        cities (
          id,
          name,
          province_id,
          provinces (
            id,
            name,
            country_code,
            countries (
              code,
              name
            )
          )
        ),
        business_statuses (*),
        rental_shop_inclusions (*),
        ${SHOP_TOURS_PUBLIC_SELECT},
        rental_shop_service_locations (*),
        rental_shop_conditions (
          *,
          condition_types (*)
        ),
        motorcycle_rentals (
          ${SHOP_MOTORCYCLE_RENTALS_SELECT}
        )
      `)
        .eq('slug', slug)
    )
    const { data, error } = await shopBySlugQuery.single()

    if (error) {
      console.error('Error fetching shop:', error)
      throw error
    }

    // Apply active status filter - check if shop is active before returning
    const activeStatusIds = await getActiveBusinessStatusIds()
    if (!isShopBusinessStatusActive(data as any, activeStatusIds)) {
      throw new Error('Shop not found or not available')
    }

    return filterAvailableShopMotorcycles(data as ShopWithMotorcycles)
  },

  // Get shop by location and slug (for new URL structure)
  async getShopByLocationAndSlug(countryName: string, cityName: string, slug: string) {
    console.log('🔍 getShopByLocationAndSlug called with:', {
      countryName,
      cityName,
      slug
    })

    // Fetch shop data
    const shopByLocSlugQuery = applyPublicToursLimit(
      typedSupabase
        .from('rental_shops')
        .select(`
        *,
        cities (
          id,
          name,
          province_id,
          provinces (
            id,
            name,
            country_code,
            countries (
              code,
              name
            )
          )
        ),
        business_statuses (*),
        rental_shop_inclusions (*),
        ${SHOP_TOURS_PUBLIC_SELECT},
        rental_shop_service_locations (*),
        rental_shop_conditions (
          *,
          condition_types (*)
        ),
        motorcycle_rentals (
          ${SHOP_MOTORCYCLE_RENTALS_SELECT}
        )
      `)
        .eq('slug', slug)
    )
    const { data, error } = await shopByLocSlugQuery.single()

    if (error) {
      console.error('Error fetching shop by location and slug:', error)
      throw error
    }

    // Check if location matches (case-insensitive)
    if (data && (data as any).cities?.name && (data as any).cities?.provinces?.countries?.name) {
      const actualCity = (data as any).cities.name.toLowerCase()
      const actualCountry = (data as any).cities.provinces.countries.name.toLowerCase()
      const expectedCity = cityName.toLowerCase()
      const expectedCountry = countryName.toLowerCase()

      if (actualCity !== expectedCity || actualCountry !== expectedCountry) {
        console.log('❌ Location mismatch detected')
        throw new Error(`Location mismatch: expected ${countryName}/${cityName}, got ${(data as any).cities.provinces.countries.name}/${(data as any).cities.name}`)
      }
    }

    console.log('🔍 Query result:', {
      found: !!data,
      shopName: (data as any)?.provider_name,
      actualLocation: (data as any)?.cities ? `${(data as any).cities.name}, ${(data as any).cities.provinces?.countries?.name}` : 'No location data'
    })

    // Apply active status filter - check if shop is active before returning
    const activeStatusIds = await getActiveBusinessStatusIds()
    if (!isShopBusinessStatusActive(data as any, activeStatusIds)) {
      throw new Error('Shop not found or not available')
    }

    return filterAvailableShopMotorcycles(data as ShopWithMotorcycles)
  },

  // Narrow shop reference lookup by UUID, slug, or provider_name without loading fleets or content_sections
  async resolveShopReference(
    shopInput: string,
    scope: { cityId?: string; countryCode?: string } = {},
    catalogCountries: Array<{ code?: string | null; name?: string | null }> = []
  ): Promise<string | null> {
    const trimmed = shopInput?.trim()
    if (!trimmed) return null

    const activeStatusIds = await getActiveBusinessStatusIds()
    const innerJoin = Boolean(scope.countryCode && !scope.cityId) ? '!inner' : ''
    const narrowSelect = buildNarrowShopReferenceSelect(innerJoin)

    if (UUID_REGEX.test(trimmed)) {
      const { data, error } = await applyActiveStatusFilterSync(
        typedSupabase.from('rental_shops').select(narrowSelect).eq('id', trimmed),
        activeStatusIds
      ).limit(1)

      if (error || !Array.isArray(data) || data.length === 0) {
        return null
      }
      const shop = data[0] as any
      return doesShopMatchScope(
        shop,
        { ...scope, requireCityMetadata: Boolean(scope.cityId) },
        catalogCountries
      )
        ? shop.id
        : null
    }

    const orClauses = buildShopTextOrClauses(trimmed, { includeSlugPrefixes: true })
    if (orClauses.length === 0) return null

    const fromTable = typedSupabase.from('rental_shops')
    if (!fromTable || typeof fromTable.select !== 'function') return null
    let primaryBaseQuery: any = fromTable.select(narrowSelect)
    if (!primaryBaseQuery || typeof primaryBaseQuery.or !== 'function') return null
    if (scope.cityId && typeof primaryBaseQuery.eq === 'function') {
      primaryBaseQuery = primaryBaseQuery.eq('city_id', scope.cityId)
    } else if (scope.countryCode && typeof primaryBaseQuery.eq === 'function') {
      primaryBaseQuery = primaryBaseQuery.eq('cities.provinces.country_code', scope.countryCode)
    }
    primaryBaseQuery = applyActiveStatusFilterSync(primaryBaseQuery, activeStatusIds)
    const primaryQuery = primaryBaseQuery.or(orClauses.join(',')).limit(20)

    const { data, error } = await primaryQuery
    if (error) {
      return null
    }

    let primaryMatch: { id: string; tier: number } | null = null
    let scopedPrimary: any[] = []
    if (Array.isArray(data) && data.length > 0) {
      scopedPrimary = data.filter((row: any) =>
        doesShopMatchScope(
          row,
          { ...scope, requireCityMetadata: Boolean(scope.cityId) },
          catalogCountries
        )
      )
      primaryMatch = pickBestShopMatch(scopedPrimary, trimmed)
      if (primaryMatch && primaryMatch.tier <= 4) {
        return primaryMatch.id
      }
    }

    // Narrow active-shop fallback when PostgreSQL accent-sensitive ILIKE or lossy slugs miss primary .or(...),
    // or when primary .or(...) only matched a weak Tier 5/6 candidate.
    try {
      const scopedCandidates = await fetchScopedActiveShopCandidates({
        cityId: scope.cityId,
        countryCode: scope.countryCode,
        activeStatusIds,
        catalogCountries,
      })
      if (scopedCandidates.length === 0) {
        return primaryMatch?.id ?? null
      }
      return (
        pickBestMatchingShopId([...scopedPrimary, ...scopedCandidates], trimmed) ??
        primaryMatch?.id ??
        null
      )
    } catch {
      return primaryMatch?.id ?? null
    }
  },

  // Get shops with motorcycle count for overview/stats
  async getShopsWithCounts(filters: ShopSearchFilters = {}) {
    const shopsResult = await this.getShops(filters)

    // Add motorcycle count to each shop (excluding unavailable motorcycles)
    const shopsWithCounts = await Promise.all(
      shopsResult.shops.map(async (shop) => {
        const countQuery = applyAvailableMotorcycleFilterSync(
          typedSupabase
            .from('motorcycle_rentals')
            .select('*', { count: 'exact', head: true })
            .eq('shop_id', shop.id)
        )
        const { count } = await countQuery

        return {
          ...shop,
          motorcycle_count: count || 0
        }
      })
    )

    return {
      shops: shopsWithCounts,
      total: shopsResult.total
    }
  },

  // Search shops by location text (city, province, country names)
  async searchShopsByLocation(locationQuery: string, limit: number = 10) {
    let query = typedSupabase
      .from('rental_shops')
      .select(`
        *,
        cities!inner (
          *,
          provinces!inner (
            *,
            countries (*)
          )
        ),
        business_statuses (*)
      `)
      .or(`cities.name.ilike.%${locationQuery}%,cities.provinces.name.ilike.%${locationQuery}%,cities.provinces.countries.name.ilike.%${locationQuery}%`)
      .limit(limit)

    // Filter by active business status
    const activeStatusIds = await getActiveBusinessStatusIds()
    query = applyActiveStatusFilterSync(query, activeStatusIds)

    const { data, error } = await query

    if (error) {
      console.error('Error searching shops by location:', error)
      throw error
    }

    return data as ShopWithDetails[]
  },

  // Get top-rated shops
  async getTopRatedShops(limit: number = 10) {
    let query = typedSupabase
      .from('rental_shops')
      .select(`
        *,
        cities (
          *,
          provinces (
            *,
            countries (*)
          )
        ),
        business_statuses (*)
      `)
      .not('rating', 'is', null)
      .order('rating', { ascending: false })
      .order('review_count', { ascending: false })
      .limit(limit)

    // Filter by active business status
    const activeStatusIds = await getActiveBusinessStatusIds()
    query = applyActiveStatusFilterSync(query, activeStatusIds)

    const { data, error } = await query

    if (error) {
      console.error('Error fetching top rated shops:', error)
      throw error
    }

    return data as ShopWithDetails[]
  },

  // Get shops with tours
  async getShopsWithTours(limit?: number) {
    let query = applyPublicToursLimit(
      typedSupabase
        .from('rental_shops')
        .select(`
        *,
        cities (
          *,
          provinces (
            *,
            countries (*)
          )
        ),
        business_statuses (*),
        tours!inner (
          id, shop_id, slug, name, summary, status, bike_included, tour_type, riding, style,
          duration_days, duration_nights, duration_hours, duration_text, distance_km,
          group_min, group_max, difficulty, booking_url, booking_mode, price_note, created_at,
          tour_prices (id, label, amount, currency, basis, unit, is_from, bike_model, riders_min, riders_max, room, sort_order)
        )
      `)
        .order('rating', { ascending: false, nullsFirst: false })
    )

    // Filter by active business status
    const activeStatusIds = await getActiveBusinessStatusIds()
    query = applyActiveStatusFilterSync(query, activeStatusIds)

    if (limit) {
      query = query.limit(limit)
    }

    const { data, error } = await query

    if (error) {
      console.error('Error fetching shops with tours:', error)
      throw error
    }

    return ((data || []) as unknown as ShopWithDetails[])
      .map((shop) => filterPublicShopTours(shop))
      .filter((shop) => (shop.tours || []).length > 0)
  },

  // Get business statuses for filters
  async getBusinessStatuses() {
    const { data, error } = await typedSupabase
      .from('business_statuses')
      .select('*')
      .order('status_code')

    if (error) {
      console.error('Error fetching business statuses:', error)
      throw error
    }

    return data as BusinessStatus[]
  },

  // Get shop statistics
  async getShopStats() {
    const [totalShops, avgRating, topRated] = await Promise.all([
      // Total shop count
      typedSupabase
        .from('rental_shops')
        .select('*', { count: 'exact', head: true }),

      // Average rating
      typedSupabase
        .from('rental_shops')
        .select('rating')
        .not('rating', 'is', null),

      // Shop with highest rating
      typedSupabase
        .from('rental_shops')
        .select('provider_name, rating, review_count')
        .not('rating', 'is', null)
        .order('rating', { ascending: false })
        .order('review_count', { ascending: false })
        .limit(1)
        .single()
    ])

    // Calculate average rating
    const ratings = avgRating.data?.map(shop => shop.rating).filter((rating): rating is number => rating !== null) || []
    const averageRating = ratings.length > 0
      ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length
      : 0

    return {
      totalShops: totalShops.count || 0,
      averageRating: Math.round(averageRating * 10) / 10,
      topRatedShop: topRated.data,
      shopsWithRatings: ratings.length
    }
  },

  // Get all shops for dropdown selection (simple name/id pairs)
  async getAllShopsForDropdown() {
    const { data, error } = await typedSupabase
      .from('rental_shops')
      .select(`
        id,
        provider_name,
        full_address,
        cities (
          name,
          provinces (
            name,
            countries (
              name
            )
          )
        )
      `)
      .order('provider_name')

    if (error) {
      console.error('Error fetching shops for dropdown:', error)
      throw error
    }

    return (data || []).map((shop: any) => ({
      id: shop.id,
      provider_name: shop.provider_name,
      location_name: shop.cities ? `${shop.cities.name}, ${shop.cities.provinces?.name || ''}, ${shop.cities.provinces?.countries?.name || ''}` : null,
      full_address: shop.full_address || ''
    }))
  },

  // ADMIN CRUD OPERATIONS

  // Create new rental shop
  async createShop(shopData: Database['public']['Tables']['rental_shops']['Insert']) {
    // Generate slug if not provided
    if (!shopData.slug && shopData.provider_name) {
      shopData.slug = shopData.provider_name
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .trim();
    }

    const { data, error } = await getSupabaseAdmin()
      .from('rental_shops')
      .insert(shopData)
      .select(`
        *,
        cities (
          *,
          provinces (
            *,
            countries (*)
          )
        ),
        business_statuses (*),
        rental_shop_inclusions (*),
        ${SHOP_TOURS_PUBLIC_SELECT},
        rental_shop_service_locations (*)
      `)
      .single()

    if (error) {
      console.error('Error creating shop:', error)
      throw error
    }

    return data as ShopWithDetails
  },

  // Update existing rental shop
  async updateShop(id: string, updates: Database['public']['Tables']['rental_shops']['Update']) {
    const { data, error } = await getSupabaseAdmin()
      .from('rental_shops')
      .update(updates)
      .eq('id', id)
      .select(`
        *,
        cities (
          *,
          provinces (
            *,
            countries (*)
          )
        ),
        business_statuses (*),
        rental_shop_inclusions (*),
        ${SHOP_TOURS_PUBLIC_SELECT},
        rental_shop_service_locations (*)
      `)
      .single()

    if (error) {
      console.error('Error updating shop:', error)
      throw error
    }

    return data as ShopWithDetails
  },

  // Delete rental shop
  async deleteShop(id: string) {
    const { error } = await getSupabaseAdmin()
      .from('rental_shops')
      .delete()
      .eq('id', id)

    if (error) {
      console.error('Error deleting shop:', error)
      throw error
    }

    return true
  },

  // Bulk delete rental shops
  async deleteShops(ids: string[]) {
    const { error } = await getSupabaseAdmin()
      .from('rental_shops')
      .delete()
      .in('id', ids)

    if (error) {
      console.error('Error bulk deleting shops:', error)
      throw error
    }

    return true
  },

  // Get shops for admin management (with pagination and search)
  async getShopsForAdmin(filters: {
    search?: string
    cityId?: string
    provinceId?: string
    countryCode?: string
    businessStatusId?: number
    sortBy?: 'created_at' | 'provider_name' | 'rating' | 'location'
    sortOrder?: 'asc' | 'desc'
    limit?: number
    offset?: number
  } = {}) {
    const {
      search,
      cityId,
      provinceId,
      countryCode,
      businessStatusId,
      sortBy = 'created_at',
      sortOrder = 'desc',
      limit = 20,
      offset = 0
    } = filters

    let query = typedSupabase
      .from('rental_shops')
      .select(`
        *,
        cities (
          *,
          provinces (
            *,
            countries (*)
          )
        ),
        business_statuses (*)
      `, { count: 'exact' })

    // Apply search filter
    if (search) {
      query = query.or(`provider_name.ilike.%${search}%,business_description.ilike.%${search}%,full_address.ilike.%${search}%`)
    }

    // Apply location filters
    if (cityId) {
      query = query.eq('city_id', cityId)
    } else if (provinceId) {
      query = query.eq('cities.province_id', provinceId)
    } else if (countryCode) {
      query = query.eq('cities.provinces.country_code', countryCode)
    }

    // Apply other filters
    if (businessStatusId !== undefined) {
      query = query.eq('business_status_id', businessStatusId)
    }

    // Apply sorting
    switch (sortBy) {
      case 'provider_name':
        query = query.order('provider_name', { ascending: sortOrder === 'asc' })
        break
      case 'rating':
        query = query.order('rating', { ascending: sortOrder === 'asc', nullsFirst: false })
        break
      case 'location':
        query = query.order('cities.name', { ascending: sortOrder === 'asc' })
        break
      case 'created_at':
      default:
        query = query.order('created_at', { ascending: sortOrder === 'asc' })
        break
    }

    // Apply pagination
    const { data, error, count } = await query.range(offset, offset + limit - 1)

    if (error) {
      console.error('Error fetching shops for admin:', error)
      throw error
    }

    return {
      shops: (data || []) as ShopWithDetails[],
      total: count || 0
    }
  },

  // Get all cities for dropdown selection
  async getAllCitiesForDropdown() {
    const { data, error } = await typedSupabase
      .from('cities')
      .select(`
        id,
        name,
        provinces (
          name,
          countries (
            name
          )
        )
      `)
      .order('name')

    if (error) {
      console.error('Error fetching cities for dropdown:', error)
      throw error
    }

    return ((data as any[]) || []).map((city: any) => ({
      id: city.id,
      name: city.name,
      fullName: `${city.name}, ${city.provinces?.name || ''}, ${city.provinces?.countries?.name || ''}`
    }))
  },

  // ========================================
  // Service Locations (Pickup/Drop-off) Management
  // ========================================

  // Get service locations for a shop
  async getServiceLocations(shopId: string): Promise<RentalShopServiceLocation[]> {
    const { data, error } = await typedSupabase
      .from('rental_shop_service_locations')
      .select('*')
      .eq('shop_id', shopId)
      .order('created_at', { ascending: true })

    if (error) {
      console.error('Error fetching service locations:', error)
      throw error
    }

    return data || []
  },

  // Create service location
  async createServiceLocation(shopId: string, locationName: string): Promise<RentalShopServiceLocation> {
    const { data, error } = await typedSupabase
      .from('rental_shop_service_locations')
      .insert({
        shop_id: shopId,
        location_name: locationName.trim()
      } as any)
      .select()
      .single()

    if (error) {
      console.error('Error creating service location:', error)
      throw error
    }

    return data
  },

  // Update service location
  async updateServiceLocation(id: string, locationName: string): Promise<RentalShopServiceLocation> {
    const { data, error } = await typedSupabase
      .from('rental_shop_service_locations')
      .update({
        location_name: locationName.trim(),
        updated_at: new Date().toISOString()
      })
      .eq('id', id)
      .select()
      .single()

    if (error) {
      console.error('Error updating service location:', error)
      throw error
    }

    return data
  },

  // Delete service location
  async deleteServiceLocation(id: string): Promise<void> {
    const { error } = await typedSupabase
      .from('rental_shop_service_locations')
      .delete()
      .eq('id', id)

    if (error) {
      console.error('Error deleting service location:', error)
      throw error
    }
  },

  // Bulk update service locations for a shop
  async updateShopServiceLocations(shopId: string, locations: string[]): Promise<RentalShopServiceLocation[]> {
    // First, get existing locations
    const existing = await this.getServiceLocations(shopId)
    const existingNames = existing.map(loc => loc.location_name)

    // Filter out empty/duplicate location names
    const newLocations = locations
      .map(loc => loc.trim())
      .filter(loc => loc.length > 0)
      .filter((loc, index, arr) => arr.indexOf(loc) === index) // Remove duplicates

    // Determine which to add and which to remove
    const toAdd = newLocations.filter(loc => !existingNames.includes(loc))
    const toRemove = existing.filter(loc => !newLocations.includes(loc.location_name))

    // Delete removed locations
    for (const location of toRemove) {
      await this.deleteServiceLocation(location.id)
    }

    // Add new locations
    for (const locationName of toAdd) {
      await this.createServiceLocation(shopId, locationName)
    }

    // Return updated list
    return await this.getServiceLocations(shopId)
  }
}

export default shopService 