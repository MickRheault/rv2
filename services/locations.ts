import { supabase } from '@/lib/supabase/client'
import { Database } from '@/lib/supabase/database.types'
import {
  doesCityMatchCountry,
  expandCityCandidates,
  matchCountryFromCatalog,
  matchesWholeTokenSequence,
  normalizeCountryTargetKey,
  parseCityCountryInput,
  stripDiacritics,
} from '@/lib/mcp/search-normalization'
import { createTtlListCache } from './shops'

type Country = Database['public']['Tables']['countries']['Row']
type Province = Database['public']['Tables']['provinces']['Row']
type City = Database['public']['Tables']['cities']['Row']

export interface CountryWithProvinces extends Country {
  provinces: (Province & {
    cities?: City[]
  })[]
}

export interface ProvinceWithCities extends Province {
  cities: City[]
  countries: Country | null
}

export interface CityWithLocation extends City {
  provinces: (Province & {
    countries: Country | null
  }) | null
}

export interface CityWithCounts extends CityWithLocation {
  fullName: string
  shopCount: number
  motorcycleCount: number
}

export const CITY_WITH_COUNTS_SELECT = `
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
  ),
  rental_shops (
    id,
    motorcycle_rentals (count)
  )
`

function countShopMotorcycles(shop: any): number {
  const counts = shop?.motorcycle_rentals
  return Array.isArray(counts) && counts[0]?.count ? counts[0].count : 0
}

export function toCityWithCounts(city: any): CityWithCounts {
  const shops = Array.isArray(city?.rental_shops) ? city.rental_shops : []
  const shopCount = typeof city?.shopCount === 'number' ? city.shopCount : shops.length
  const motorcycleCount =
    typeof city?.motorcycleCount === 'number'
      ? city.motorcycleCount
      : shops.reduce((sum: number, shop: any) => sum + countShopMotorcycles(shop), 0)
  const countryName = city?.provinces?.countries?.name || ''
  return {
    ...(city as CityWithLocation),
    fullName: `${city.name}, ${countryName}`,
    shopCount,
    motorcycleCount
  }
}

const NARROW_CITY_LOCATION_SELECT = `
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
`

const NARROW_PROVINCE_LOCATION_SELECT = `
  id,
  name,
  country_code,
  countries (
    code,
    name
  )
`

const countriesCache = createTtlListCache<Country>()
const narrowCountriesCache = createTtlListCache<Pick<Country, 'code' | 'name'>>()
const narrowCitiesCache = createTtlListCache<CityWithLocation>()

async function getNarrowCities(): Promise<CityWithLocation[]> {
  return narrowCitiesCache.getOrLoad(async () => {
    const { data } = await supabase
      .from('cities')
      .select(NARROW_CITY_LOCATION_SELECT)
      .order('name')
    return (data as CityWithLocation[]) || []
  })
}

async function getNarrowCountries(): Promise<Array<Pick<Country, 'code' | 'name'>>> {
  return narrowCountriesCache.getOrLoad(async () => {
    const { data } = await supabase
      .from('countries')
      .select('code, name')
      .order('name')
    return (data as Array<Pick<Country, 'code' | 'name'>>) || []
  })
}

export const locationService = {
  // Get all countries (memoized with TTL once non-empty)
  async getCountries() {
    return countriesCache.getOrLoad(async () => {
      const { data, error } = await supabase
        .from('countries')
        .select('*')
        .order('name')

      if (error) {
        console.error('Error fetching countries:', error)
        throw error
      }

      return (data || []) as Country[]
    })
  },

  // Get country with provinces and cities
  async getCountryWithDetails(countryCode: string) {
    const { data, error } = await supabase
      .from('countries')
      .select(`
        *,
        provinces (
          *,
          cities (*)
        )
      `)
      .eq('code', countryCode)
      .single()

    if (error) {
      console.error('Error fetching country details:', error)
      throw error
    }

    return data as CountryWithProvinces
  },

  // Get provinces by country
  async getProvincesByCountry(countryCode: string) {
    const { data, error } = await supabase
      .from('provinces')
      .select(`
        *,
        countries (*)
      `)
      .eq('country_code', countryCode)
      .order('name')

    if (error) {
      console.error('Error fetching provinces:', error)
      throw error
    }

    return data as ProvinceWithCities[]
  },

  // Get all provinces
  async getProvinces() {
    const { data, error } = await supabase
      .from('provinces')
      .select(`
        *,
        countries (*)
      `)
      .order('name')

    if (error) {
      console.error('Error fetching all provinces:', error)
      throw error
    }

    return data as ProvinceWithCities[]
  },

  // Get province with cities
  async getProvinceWithCities(provinceId: string) {
    const { data, error } = await supabase
      .from('provinces')
      .select(`
        *,
        countries (*),
        cities (*)
      `)
      .eq('id', provinceId)
      .single()

    if (error) {
      console.error('Error fetching province with cities:', error)
      throw error
    }

    return data as ProvinceWithCities
  },

  // Get cities by province
  async getCitiesByProvince(provinceId: string) {
    const { data, error } = await supabase
      .from('cities')
      .select(`
        *,
        provinces (
          *,
          countries (*)
        )
      `)
      .eq('province_id', provinceId)
      .order('name')

    if (error) {
      console.error('Error fetching cities:', error)
      throw error
    }

    return data as CityWithLocation[]
  },

  // Get cities by country
  async getCitiesByCountry(countryCode: string) {
    const { data, error } = await supabase
      .from('cities')
      .select(`
        *,
        provinces!inner (
          *,
          countries!inner (*)
        )
      `)
      .eq('provinces.countries.code', countryCode)
      .order('name')

    if (error) {
      console.error('Error fetching cities by country:', error)
      throw error
    }

    return data as CityWithLocation[]
  },

  // Get all cities
  async getCities() {
    const { data, error } = await supabase
      .from('cities')
      .select(`
        *,
        provinces (
          *,
          countries (*)
        )
      `)
      .order('name')

    if (error) {
      console.error('Error fetching all cities:', error)
      throw error
    }

    return data as CityWithLocation[]
  },

  // Search locations by text query
  async searchLocations(query: string, limit: number = 10) {
    if (!query || !query.trim()) {
      return {
        cities: [] as CityWithLocation[],
        provinces: [] as ProvinceWithCities[],
        countries: [] as Country[],
      }
    }

    const { cityPart, countryPart } = parseCityCountryInput(query)
    const cityCandidates = expandCityCandidates(cityPart)
      .map((c) => c.replace(/[(),]/g, ' ').trim())
      .filter(Boolean)

    if (cityCandidates.length === 0) {
      return {
        cities: [] as CityWithLocation[],
        provinces: [] as ProvinceWithCities[],
        countries: [] as Country[],
      }
    }

    const applyNameSearch = (builder: any, terms: string[]) => {
      if (terms.length === 1 || typeof builder.or !== 'function') {
        return builder.ilike('name', `%${terms[0]}%`)
      }
      return builder.or(terms.map((t) => `name.ilike.%${t}%`).join(','))
    }

    const rawCountryTerm = (countryPart ?? query).trim()
    const strippedCountryTerm = stripDiacritics(rawCountryTerm).replace(/[(),]/g, ' ').trim()
    const canonicalCountryTerm = normalizeCountryTargetKey(rawCountryTerm).replace(/[(),]/g, ' ').trim()
    const countryTerms = Array.from(
      new Set([strippedCountryTerm, canonicalCountryTerm].filter(Boolean))
    )
    const countryOrExpr = countryTerms
      .flatMap((t) => [`name.ilike.%${t}%`, `code.ilike.%${t}%`])
      .join(',')

    const sqlLimit = countryPart ? Math.max(limit, 50) : limit

    // Search in cities, provinces, and countries using narrow column projections
    const [cities, provinces, countries] = await Promise.all([
      // Search cities
      applyNameSearch(
        supabase
          .from('cities')
          .select(NARROW_CITY_LOCATION_SELECT),
        cityCandidates
      ).limit(sqlLimit),

      // Search provinces
      applyNameSearch(
        supabase
          .from('provinces')
          .select(NARROW_PROVINCE_LOCATION_SELECT),
        cityCandidates
      ).limit(sqlLimit),

      // Search countries (never select content_sections)
      supabase
        .from('countries')
        .select('code, name')
        .or(countryOrExpr)
        .limit(limit)
    ])

    const matchesAnyCandidateWholeTokens = (name: string | null | undefined): boolean => {
      if (!name) return false
      return cityCandidates.some((cand) => matchesWholeTokenSequence(name, cand))
    }

    let cityRows = ((cities.data as CityWithLocation[]) || []).filter((city) =>
      matchesAnyCandidateWholeTokens(city.name)
    )
    let provinceRows = ((provinces.data as ProvinceWithCities[]) || []).filter((prov) =>
      matchesAnyCandidateWholeTokens(prov.name)
    )
    const countryRows = (countries.data as Country[]) || []

    let expectedCountryCode: string | undefined
    let catalogCountriesForMatch: Array<{ code?: string | null; name?: string | null }> =
      countryRows

    if (countryPart) {
      expectedCountryCode =
        matchCountryFromCatalog(countryPart, catalogCountriesForMatch) ?? undefined

      if (!expectedCountryCode) {
        catalogCountriesForMatch = await getNarrowCountries()
        expectedCountryCode =
          matchCountryFromCatalog(countryPart, catalogCountriesForMatch) ?? undefined
      }

      cityRows = cityRows.filter((city) =>
        doesCityMatchCountry(
          city,
          {
            expectedCountryCode,
            rawCountryQualifier: countryPart,
            requireMetadataWhenConstrained: true,
          },
          catalogCountriesForMatch
        )
      )
      provinceRows = provinceRows.filter((prov) =>
        doesCityMatchCountry(
          { provinces: prov },
          {
            expectedCountryCode,
            rawCountryQualifier: countryPart,
            requireMetadataWhenConstrained: true,
          },
          catalogCountriesForMatch
        )
      )
    }

    // Diacritic-insensitive fallback (triggered after countryPart filtering so e.g. "Cordoba, Spain" resolves "Córdoba" in Spain)
    if (cityRows.length === 0) {
      const allCities = await getNarrowCities()
      let fallbackCities = allCities.filter((city) =>
        matchesAnyCandidateWholeTokens(city.name)
      )
      if (countryPart) {
        fallbackCities = fallbackCities.filter((city) =>
          doesCityMatchCountry(
            city,
            {
              expectedCountryCode,
              rawCountryQualifier: countryPart,
              requireMetadataWhenConstrained: true,
            },
            catalogCountriesForMatch
          )
        )
      }
      cityRows = fallbackCities.slice(0, limit)
    } else {
      cityRows = cityRows.slice(0, limit)
    }

    provinceRows = provinceRows.slice(0, limit)

    const effectiveCountryRows =
      countryPart && cityRows.length === 0 && provinceRows.length === 0
        ? []
        : countryRows

    return {
      cities: cityRows,
      provinces: provinceRows,
      countries: effectiveCountryRows
    }
  },


  async getLocationsWithShops() {
    // In some environments (e.g. production with stricter RLS), performing an
    // inner join from cities -> rental_shops may yield zero rows even if data
    // exists. To make this robust, first fetch distinct city_ids from
    // rental_shops, then fetch those cities with their hierarchy.

    // 1) Get distinct city IDs that have at least one shop
    const { data: shopCityRows, error: shopCityError } = await supabase
      .from('rental_shops')
      .select('city_id')
      .not('city_id', 'is', null)

    if (shopCityError) {
      console.error('Error fetching shop city ids:', shopCityError)
      throw shopCityError
    }

    const cityIds = Array.from(
      new Set((shopCityRows || [] as any[]).map((row: any) => row.city_id).filter(Boolean))
    ) as string[]

    if (cityIds.length === 0) {
      // No cities with shops
      return {}
    }

    // 2) Fetch those cities with province and country info
    const { data: cities, error: citiesError } = await supabase
      .from('cities')
      .select(`
        *,
        provinces (
          *,
          countries (*)
        )
      `)
      .in('id', cityIds)
      .order('name')

    if (citiesError) {
      console.error('Error fetching cities by ids:', citiesError)
      throw citiesError
    }

    // 3) Group by country and province for organized display
    const locationsByCountry: Record<string, {
      country: Country
      provinces: Record<string, {
        province: Province
        cities: CityWithLocation[]
      }>
    }> = {}

      ; (cities || [] as any[]).forEach((city: any) => {
        if (!city.provinces?.countries) return

        const countryCode = city.provinces.countries.code
        const provinceId = city.provinces.id

        if (!locationsByCountry[countryCode]) {
          locationsByCountry[countryCode] = {
            country: city.provinces.countries,
            provinces: {}
          }
        }

        if (!locationsByCountry[countryCode].provinces[provinceId]) {
          locationsByCountry[countryCode].provinces[provinceId] = {
            province: city.provinces,
            cities: []
          }
        }

        locationsByCountry[countryCode].provinces[provinceId].cities.push(city as CityWithLocation)
      })

    return locationsByCountry
  },

  // Get popular locations (with most shops)
  async getPopularLocations(limit: number = 10) {
    const { data, error } = await supabase
      .from('cities')
      .select(CITY_WITH_COUNTS_SELECT)
      .not('rental_shops', 'is', null)
      .order('name')

    if (error) {
      console.error('Error fetching popular locations:', error)
      throw error
    }

    // Count shops and motorcycles per city and sort by popularity
    const citiesWithCounts = ((data as any[]) || [])
      .map((city: any) => toCityWithCounts(city))
      .filter((city: CityWithCounts) => city.shopCount > 0)
      .sort((a: CityWithCounts, b: CityWithCounts) => b.shopCount - a.shopCount)
      .slice(0, limit)

    return citiesWithCounts
  },

  // Get location statistics
  async getLocationStats() {
    const [countries, provinces, cities, citiesWithShops] = await Promise.all([
      // Total countries
      supabase
        .from('countries')
        .select('*', { count: 'exact', head: true }),

      // Total provinces  
      supabase
        .from('provinces')
        .select('*', { count: 'exact', head: true }),

      // Total cities
      supabase
        .from('cities')
        .select('*', { count: 'exact', head: true }),

      // Cities with rental shops
      supabase
        .from('cities')
        .select(`
          *,
          rental_shops!inner (id)
        `, { count: 'exact', head: true })
    ])

    return {
      totalCountries: countries.count || 0,
      totalProvinces: provinces.count || 0,
      totalCities: cities.count || 0,
      citiesWithShops: citiesWithShops.count || 0
    }
  },

  // Get country by name (for dynamic routing)
  async getCountryByName(countryName: string) {
    // Convert country name slug to search term (e.g., "new-zealand" -> "new zealand")
    const searchName = countryName.replace(/-/g, ' ').trim().toLowerCase()

    const countries = await this.getCountries()
    const match = countries.find(
      (c) => c.name?.trim().toLowerCase() === searchName
    )

    return match ?? null
  },

  // Get city by name within a specific country (for dynamic routing)
  async getCityByName(cityName: string, countryCode: string) {
    // Convert city name slug to search term (e.g., "new-york" -> "new york")
    const searchName = cityName.replace(/-/g, ' ')

    const { data, error } = await supabase
      .from('cities')
      .select(`
        id,
        name,
        province_id,
        provinces!inner (
          id,
          name,
          country_code,
          countries!inner (
            code,
            name
          )
        )
      `)
      .ilike('name', searchName)
      .eq('provinces.countries.code', countryCode)
      .single()

    if (error) {
      if (error.code === 'PGRST116') {
        // No rows returned
        return null
      }
      console.error('Error fetching city by name:', error)
      throw error
    }

    return data as City & {
      provinces: Province & {
        countries: Country
      }
    }
  }
}

export default locationService 