import { cache } from 'react'
import { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { CityPageProps } from '@/types'
import { validateLocationParam, formatLocationName, validateCountryCityCombo, isReservedRoute } from '@/lib/utils'
import { locationService } from '@/services/locations'
import { shopService } from '@/services/shops'
import {
  StructuredData,
  generateBreadcrumbSchema,
  generateFAQSchema,
  generateLocationShopListingSchema,
} from '@/lib/seo/structured-data'
import { BuildingStorefrontIcon } from '@heroicons/react/24/outline'
import CityShopsGrid from './CityShopsGrid'
import LocationHeroBanner from '@/components/location/LocationHeroBanner'
import { motorcycleService } from '@/services/motorcycles'
import MotorcycleTable from '@/components/motorcycle/MotorcycleTable'
import CityGuideSection from '@/components/seo/CityGuideSection'
import { getCityGuideContent } from '@/lib/seo/city-content'
import {
  extractDailyPriceRange,
  generateCitySEO,
  generateMetadata as generateSEOMetadata,
  SITE_CONFIG,
} from '@/lib/seo/config'

// Enable on-demand ISR for dynamic city routes (24h revalidation) instead of per-request dynamic rendering
export const dynamic = 'force-static'
export const dynamicParams = true
export const revalidate = 86400 // Revalidate every 24 hours

const getCountryByName = cache(async (country: string) => {
  return locationService.getCountryByName(country)
})

const getCityByName = cache(async (city: string, countryCode: string) => {
  return locationService.getCityByName(city, countryCode)
})

const getCityShops = cache(async (cityId: string) => {
  return shopService.getShopsWithCounts({
    cityId,
    sortBy: 'rating_desc',
    limit: 100 // Show all shops for now, as per PRD requirements
  })
})

const getCityMotorcycles = cache(async (cityId: string) => {
  return motorcycleService.getMotorcycles({
    cityId,
    limit: 100
  })
})

// Generate dynamic metadata based on city and country parameters
export async function generateMetadata({ params }: CityPageProps): Promise<Metadata> {
  const resolvedParams = await params
  // Validate and format parameters
  const country = validateLocationParam(resolvedParams.country)
  const city = validateLocationParam(resolvedParams.city)

  if (!country || !city) {
    return {
      title: 'City Not Found',
      description: 'The requested city could not be found.'
    }
  }

  try {
    // Get country data for validation
    const countryData = await getCountryByName(country)
    if (!countryData) {
      return {
        title: 'City Not Found',
        description: 'The requested city could not be found.'
      }
    }

    const countryDisplayName = formatLocationName(country)
    const cityDisplayName = formatLocationName(city)

    let shopCount: number | undefined
    let motorcycleCount: number | undefined
    let minPrice: number | undefined
    let maxPrice: number | undefined
    let currency: string | undefined

    const cityData = await getCityByName(city, countryData.code)
    if (cityData) {
      const [shopsResult, motorcyclesResult] = await Promise.all([
        getCityShops(cityData.id).catch(() => null),
        getCityMotorcycles(cityData.id).catch(() => null),
      ])

      if (shopsResult) {
        shopCount = shopsResult.shops?.length ?? 0
      }

      if (motorcyclesResult) {
        const motorcycles = motorcyclesResult.motorcycles || []
        motorcycleCount = motorcyclesResult.total ?? motorcycles.length
        const priceRange = extractDailyPriceRange(motorcycles)
        if (priceRange) {
          minPrice = priceRange.minPrice
          maxPrice = priceRange.maxPrice
          currency = priceRange.currency
        }
      }
    }

    return generateSEOMetadata(
      generateCitySEO({
        city: cityDisplayName,
        country: countryDisplayName,
        citySlug: city,
        countrySlug: country,
        shopCount,
        motorcycleCount,
        minPrice,
        maxPrice,
        currency,
      })
    )
  } catch (error) {
    console.error('Error generating city metadata:', error)
    return {
      title: 'City Not Found',
      description: 'The requested city could not be found.'
    }
  }
}

export default async function CityPage({ params }: CityPageProps) {
  const resolvedParams = await params
  // Extract and validate parameters
  const { country: rawCountry, city: rawCity } = resolvedParams

  // Check for reserved routes first
  if (isReservedRoute(rawCountry) || isReservedRoute(rawCity)) {
    notFound()
  }

  // Validate and sanitize the parameters
  const country = validateLocationParam(rawCountry)
  const city = validateLocationParam(rawCity)

  // Return 404 for invalid parameters
  if (!country || !city) {
    notFound()
  }

  // Enhanced validation for country/city combination
  const comboValidation = validateCountryCityCombo(country, city)
  if (!comboValidation.isValid) {
    console.warn(`Invalid country/city combination: ${country}/${city} - ${comboValidation.error}`)
    notFound()
  }

  // Format names for display
  const countryDisplayName = formatLocationName(country)
  const cityDisplayName = formatLocationName(city)

  // Fetch city data and shops
  try {
    // First, validate that the country exists
    const countryData = await getCountryByName(country)

    // Return 404 if country doesn't exist in database
    if (!countryData) {
      notFound()
    }

    // Get city data by name within the country
    const cityData = await getCityByName(city, countryData.code)

    // Return 404 if city doesn't exist in this country
    if (!cityData) {
      notFound()
    }

    // Fetch shops and motorcycles for this specific city in parallel
    const [shopsResult, motorcyclesResult] = await Promise.all([
      getCityShops(cityData.id),
      getCityMotorcycles(cityData.id),
    ])

    const shops = shopsResult.shops || []
    const motorcycles = motorcyclesResult.motorcycles || []
    const priceRange = extractDailyPriceRange(motorcycles)

    const cityGuide = getCityGuideContent({
      cityName: cityDisplayName,
      countryName: countryDisplayName,
      citySlug: city,
      countrySlug: country,
      metrics: {
        shopCount: shops.length,
        motorcycleCount: motorcyclesResult.total ?? motorcycles.length,
        minPrice: priceRange?.minPrice,
        maxPrice: priceRange?.maxPrice,
        currency: priceRange?.currency,
      },
    })

    // Generate JSON-LD structured data using canonical SITE_CONFIG.url origin
    const siteOrigin = SITE_CONFIG.url.replace(/\/+$/, '')
    const currentUrl = `${siteOrigin}/${country}/${city}`
    const structuredData = generateLocationShopListingSchema({
      location: `${cityDisplayName}, ${countryDisplayName}`,
      locationType: 'city',
      shops: shops,
      url: currentUrl,
    })
    const breadcrumbSchema = generateBreadcrumbSchema([
      { name: 'Home', url: '/' },
      { name: 'Browse Locations', url: '/browse' },
      { name: countryDisplayName, url: `/${country}` },
      { name: `${cityDisplayName}, ${countryDisplayName}`, url: `/${country}/${city}` },
    ])
    const faqSchema = generateFAQSchema(cityGuide.faqs)

    return (
      <>
        <StructuredData schema={structuredData} />
        <StructuredData schema={breadcrumbSchema} />
        <StructuredData schema={faqSchema} />
        <main className="min-h-screen bg-gray-50">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
            <LocationHeroBanner
              locationName={cityDisplayName}
              countryName={countryDisplayName}
              locationType="city"
              shopCount={shops.length}
            />

            {/* City-wide Motorcycle List */}
            {motorcycles.length > 0 && (
              <section className="mt-8 mb-12">
                <MotorcycleTable
                  motorcycles={motorcycles}
                  title={`All Motorcycles in ${cityDisplayName} (${motorcycles.length})`}
                  showShopColumn={true}
                />
              </section>
            )}

            <section className="mt-12">
              <div className="flex items-center gap-2 mb-6">
                <BuildingStorefrontIcon className="w-5 h-5 text-gray-400" />
                <h2 className="text-xl md:text-2xl font-bold text-gray-900">
                  Rental Shops in {cityDisplayName} ({shops.length})
                </h2>
              </div>
              <CityShopsGrid
                shops={shops}
                cityDisplayName={cityDisplayName}
                countryDisplayName={countryDisplayName}
              />
            </section>

            {/* Server-rendered City Rental Guide & FAQ */}
            <CityGuideSection guide={cityGuide} />
          </div>
        </main>
      </>
    )
  } catch (error: any) {
    // Let Next.js navigation errors (like notFound) bubble up without logging
    if (error && typeof error === 'object' && error.digest && typeof error.digest === 'string' && error.digest.includes('NEXT_HTTP_ERROR_FALLBACK')) {
      throw error;
    }

    // Re-throw unexpected data/network errors so Next.js ISR keeps serving
    // the last valid cached page on revalidation instead of caching an error response
    console.error('Error fetching city data:', error)
    throw error
  }
}