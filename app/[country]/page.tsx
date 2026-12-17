import { cache } from 'react'
import { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { CountryPageProps, ContentSection } from '@/types'
import { validateLocationParam, formatLocationName, isReservedRoute } from '@/lib/utils'
import { locationService } from '@/services/locations'
import { shopService } from '@/services/shops'
import { ErrorState } from '@/components/ui/LoadingStates'
import {
  StructuredData,
  generateBreadcrumbSchema,
  generateLocationShopListingSchema,
} from '@/lib/seo/structured-data'
import CountryShopsGrid from './CountryShopsGrid'
import LocationHeroBanner from '@/components/location/LocationHeroBanner'
import CountryContentWrapper from '@/components/content/CountryContentWrapper'
import {
  generateCountrySEO,
  generateMetadata as generateSEOMetadata,
  SITE_CONFIG,
} from '@/lib/seo/config'

// Revalidate country pages periodically to pick up new content sections
export const revalidate = 86400 // Revalidate every 24 hours

const getCountryByName = cache(async (country: string) => {
  return locationService.getCountryByName(country)
})

const getCountryShops = cache(async (countryCode: string) => {
  return shopService.getShopsWithCounts({
    countryCode,
    sortBy: 'rating_desc',
    limit: 100 // Show all shops for now, as per PRD requirements
  })
})

const getCountryCities = cache(async (countryCode: string) => {
  return locationService.getCitiesByCountry(countryCode)
})

// Generate dynamic metadata based on country parameter
export async function generateMetadata({ params }: CountryPageProps): Promise<Metadata> {
  const resolvedParams = await params
  // Validate and format country parameter
  const country = validateLocationParam(resolvedParams.country)
  
  if (!country) {
    return {
      title: 'Country Not Found',
      description: 'The requested country could not be found.'
    }
  }
  
  try {
    // Check if country exists in database
    const countryData = await getCountryByName(country)
    
    if (!countryData) {
      return {
        title: 'Country Not Found',
        description: 'The requested country could not be found.'
      }
    }
    
    const countryDisplayName = formatLocationName(country)

    const [shopsResult, cities] = await Promise.all([
      getCountryShops(countryData.code).catch(() => null),
      getCountryCities(countryData.code).catch(() => null),
    ])

    return generateSEOMetadata(
      generateCountrySEO({
        country: countryDisplayName,
        countrySlug: country,
        shopCount: shopsResult?.shops?.length,
        cityCount: cities?.length,
      })
    )
  } catch (error) {
    console.error('Error generating metadata for country:', error)
    return {
      title: 'Country Not Found',
      description: 'The requested country could not be found.'
    }
  }
}

export default async function CountryPage({ params }: CountryPageProps) {
  const resolvedParams = await params
  // Extract and validate country parameter
  const { country: rawCountry } = resolvedParams
  
  // Check for reserved routes first
  if (isReservedRoute(rawCountry)) {
    notFound()
  }
  
  // Validate and sanitize the country parameter
  const country = validateLocationParam(rawCountry)
  
  // Return 404 for invalid country parameters
  if (!country) {
    notFound()
  }
  
  // Format country name for display
  const countryDisplayName = formatLocationName(country)

  // Fetch country details and shops
  try {
    const countryData = await getCountryByName(country)
    
    // Return 404 if country doesn't exist in database
    if (!countryData) {
      notFound()
    }

    // Fetch shops for this country with motorcycle counts and cities
    const [shopsResult, cities] = await Promise.all([
      getCountryShops(countryData.code),
      getCountryCities(countryData.code)
    ])

    const shops = shopsResult.shops || []

    // Extract content sections from country data
    const contentSections = (countryData.content_sections as unknown as ContentSection[]) || []
    console.log('Country:', countryData.code, 'Content sections:', contentSections.length)

    // Generate JSON-LD structured data using canonical SITE_CONFIG.url origin
    const siteOrigin = SITE_CONFIG.url.replace(/\/+$/, '')
    const currentUrl = `${siteOrigin}/${country}`
    const structuredData = generateLocationShopListingSchema({
      location: countryDisplayName,
      locationType: 'country',
      shops: shops,
      url: currentUrl,
    })
    const breadcrumbSchema = generateBreadcrumbSchema([
      { name: 'Home', url: '/' },
      { name: 'Browse Locations', url: '/browse' },
      { name: countryDisplayName, url: `/${country}` },
    ])

    return (
      <>
        <StructuredData schema={structuredData} />
        <StructuredData schema={breadcrumbSchema} />
        <main className="min-h-screen bg-gray-50">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
            <LocationHeroBanner
              locationName={countryDisplayName}
              countrySlug={country}
              locationType="country"
              shopCount={shops.length}
              cities={cities}
            />
            
            {/* Content wrapper: Nav pills at top, then shops, then content sections */}
            <CountryContentWrapper sections={contentSections}>
              <CountryShopsGrid 
                shops={shops} 
                countryDisplayName={countryDisplayName} 
              />
            </CountryContentWrapper>
          </div>
        </main>
      </>
    )
  } catch (error: any) {
    // Let Next.js navigation errors (like notFound) bubble up without logging
    if (error && typeof error === 'object' && error.digest && typeof error.digest === 'string' && error.digest.includes('NEXT_HTTP_ERROR_FALLBACK')) {
      throw error;
    }

    console.error('Error fetching country data:', error)
    
    // Handle different types of errors more gracefully
    if (error instanceof Error) {
      // Network or connection errors
      if (error.message.includes('fetch') || error.message.includes('network') || error.message.includes('timeout')) {
        return (
          <main className="min-h-screen bg-gray-50">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
              <ErrorState
                type="network"
                title="Connection Error"
                message={`Unable to load rental shops for ${countryDisplayName}. Please check your internet connection and try again.`}
                onRetry={() => window.location.reload()}
                className="mt-16"
              />
            </div>
          </main>
        )
      }
      
      // Database or service errors
      if (error.message.includes('database') || error.message.includes('service')) {
        return (
          <main className="min-h-screen bg-gray-50">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
              <ErrorState
                type="error"
                title="Service Unavailable"
                message={`We're having trouble loading rental shops for ${countryDisplayName}. Please try again in a few moments.`}
                onRetry={() => window.location.reload()}
                className="mt-16"
              />
            </div>
          </main>
        )
      }
    }
    
    // For unknown errors or data not found, use 404
    notFound()
  }
}