import { cache } from 'react'
import { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { shopService } from '@/services/shops'
import { shopReviewsService, type PublicShopReviewTeaser } from '@/services/shop-reviews'
import { PremiumUtilsService } from '@/services/premium-listings'
import ShopDetails from '@/components/shop/ShopDetails'
import ShopFaqSection from '@/components/seo/ShopFaqSection'
import { generateMetadata as generateSEOMetadata, generateShopSEO } from '@/lib/seo/config'
import { generateShopFAQs } from '@/lib/seo/shop-faq'
import {
  StructuredData,
  generateBreadcrumbSchema,
  generateFAQSchema,
  generateRentalShopSchema,
  generateRentalServiceSchema,
  generateTourSchema,
  generateShopMotorcycleSchemas,
} from '@/lib/seo/structured-data'
import { parseShopLocation, validateShopLocation } from '@/lib/utils/urls'
import { deriveShopType, isTourPubliclyEligible } from '@/lib/tours'

// Enable on-demand ISR for dynamic shop routes (24h revalidation) instead of per-request dynamic rendering
export const dynamic = 'force-static'
export const dynamicParams = true
export const revalidate = 86400 // Revalidate every 24 hours

function isNotFoundLookupError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const err = error as { code?: unknown; message?: unknown }
  if (err.code === 'PGRST116' || err.code === '22P02') return true
  if (typeof err.message === 'string') {
    const msg = err.message.toLowerCase()
    if (
      msg.includes('not found') ||
      msg.includes('not available') ||
      msg.includes('location mismatch') ||
      msg.includes('invalid input syntax for type uuid')
    ) {
      return true
    }
  }
  return false
}

const getShopByLocationAndSlug = cache(async (countryName: string, cityName: string, slug: string) => {
  return shopService.getShopByLocationAndSlug(countryName, cityName, slug)
})

const getShopBySlug = cache(async (slug: string) => {
  return shopService.getShopBySlug(slug)
})

interface ShopPageProps {
  params: Promise<{
    country: string
    city: string
    slug: string
  }>
}

export async function generateMetadata({ params }: ShopPageProps): Promise<Metadata> {
  try {
    const resolvedParams = await params
    const { country, city, slug } = resolvedParams
    const { countryName, cityName } = parseShopLocation(country, city)
    
    const shop = await getShopByLocationAndSlug(countryName, cityName, slug)
    
    // Validate that the shop actually matches the URL location
    if (!validateShopLocation(shop, country, city)) {
      throw new Error('Shop location mismatch')
    }
    
    const location = `${shop.cities?.name}, ${shop.cities?.provinces?.name || ''}, ${shop.cities?.provinces?.countries?.name || ''}`.replace(/,\s*,/g, ',').replace(/,$/, '')
    const eligibleTours = (shop.tours || []).filter((tour) => isTourPubliclyEligible(tour))
    const fleetCount = Array.isArray(shop.motorcycle_rentals) ? shop.motorcycle_rentals.length : 0
    const shopType = deriveShopType(fleetCount, eligibleTours.length)

    const seoConfig = generateShopSEO({
      id: shop.id,
      name: shop.provider_name,
      location: location,
      city: shop.cities?.name || undefined,
      country: shop.cities?.provinces?.countries?.name || undefined,
      description: shop.business_description || undefined,
      rating: shop.rating || undefined,
      shopType,
      tourCount: eligibleTours.length,
    })

    return generateSEOMetadata({
      ...seoConfig,
      url: `/shop/${country}/${city}/${slug}`,
    })
  } catch (error) {
    return {
      title: 'Shop Not Found | Global Moto Rentals',
      description: 'The requested motorcycle rental shop could not be found.',
    }
  }
}

export default async function ShopPage({ params }: ShopPageProps) {
  try {
    const resolvedParams = await params
    const { country, city, slug } = resolvedParams
    const { countryName, cityName } = parseShopLocation(country, city)
    
    console.log('🔍 Shop page debug:', {
      urlParams: { country, city, slug },
      parsedLocation: { countryName, cityName }
    })
    
    let shop
    try {
      shop = await getShopByLocationAndSlug(countryName, cityName, slug)
    } catch (lookupError) {
      if (!isNotFoundLookupError(lookupError)) {
        throw lookupError
      }
      shop = null
    }
    
    // If location-based lookup fails, try fallback to just slug
    if (!shop) {
      console.log('🔄 Location-based lookup failed, trying fallback by slug only...')
      try {
        shop = await getShopBySlug(slug)
        console.log('🎯 Fallback successful, found shop:', shop.provider_name)
        
        // Log the actual location vs expected
        const actualLocation = shop.cities ? 
          `${shop.cities.name}, ${shop.cities.provinces?.countries?.name}` : 
          'No location data'
        console.log('🗺️ Location mismatch - Expected:', `${countryName}, ${cityName}`, 'Actual:', actualLocation)
      } catch (fallbackError) {
        if (!isNotFoundLookupError(fallbackError)) {
          throw fallbackError
        }
        console.log('❌ Fallback also failed')
        notFound()
      }
    }
    
    if (!shop) {
      notFound()
    }

    // For now, let's be more lenient with location validation to debug
    const locationMatches = validateShopLocation(shop, country, city)
    if (!locationMatches) {
      console.log('⚠️ Location validation failed but proceeding for debugging')
    }

    // Fetch premium status and published editorial reviews in parallel
    const [premiumResult, reviewsResult] = await Promise.allSettled([
      PremiumUtilsService.getPremiumEntities('rental_shop', [shop.id]),
      shopReviewsService.getPublishedReviewsByShopId(shop.id),
    ])

    let premium: { isPremium: boolean; premiumType?: 'gold' | 'platinum' | 'featured'; boostScore?: number } = {
      isPremium: false,
    }
    if (premiumResult.status === 'fulfilled') {
      const premiumInfo = premiumResult.value.get(shop.id)
      if (premiumInfo) {
        premium = {
          isPremium: true,
          premiumType: premiumInfo.tier,
          boostScore: premiumInfo.boostScore,
        }
      }
    } else {
      console.error('Error fetching premium info:', premiumResult.reason)
    }

    let shopReviews: PublicShopReviewTeaser[] = []
    if (reviewsResult.status === 'fulfilled') {
      shopReviews = reviewsResult.value
    } else {
      console.error('Error fetching shop reviews:', reviewsResult.reason)
    }

    // Generate structured data for the shop
    const shopSchema = generateRentalShopSchema({
      id: shop.id,
      name: shop.provider_name,
      description: shop.business_description || undefined,
      address: shop.full_address || undefined,
      city: shop.cities?.name || undefined,
      country: shop.cities?.provinces?.countries?.name || undefined,
      phone: shop.phone || undefined,
      website: shop.website || undefined,
      latitude: shop.latitude || undefined,
      longitude: shop.longitude || undefined,
      rating: shop.rating || undefined,
      reviewCount: shop.review_count || undefined,
    })

    // Generate rental service schema
    const serviceSchema = generateRentalServiceSchema({
      shopId: shop.slug,
      shopName: shop.provider_name,
      rentalInclusions: shop.rental_shop_inclusions?.map(inc => inc.inclusion_text).filter(Boolean),
      serviceLocations: shop.rental_shop_service_locations?.map(loc => loc.location_name).filter(Boolean),
    })

    // Generate tour schemas if eligible tours are available
    const eligibleTours = (shop.tours || []).filter((tour) => isTourPubliclyEligible(tour))
    const shopPath = `/shop/${country}/${city}/${slug}`
    const tourSchemas =
      eligibleTours.length > 0
        ? generateTourSchema(eligibleTours, {
            shopName: shop.provider_name,
            shopUrl: shopPath,
          })
        : []

    // Generate enhanced motorcycle schemas for all motorcycles offered by this shop
    const motorcycleSchemas = generateShopMotorcycleSchemas(shop)

    // Generate compact visible shop FAQ and matching FAQPage + BreadcrumbList JSON-LD
    const shopFaqs = generateShopFAQs(shop)
    const faqSchema = generateFAQSchema(shopFaqs)
    const displayCountry = shop.cities?.provinces?.countries?.name || countryName
    const displayCity = shop.cities?.name || cityName
    const breadcrumbSchema = generateBreadcrumbSchema([
      { name: 'Home', url: '/' },
      { name: 'Browse Locations', url: '/browse' },
      { name: displayCountry, url: `/${country}` },
      { name: displayCity, url: `/${country}/${city}` },
      { name: shop.provider_name, url: `/shop/${country}/${city}/${slug}` },
    ])

    return (
      <>
        <StructuredData schema={shopSchema} />
        <StructuredData schema={serviceSchema} />
        <StructuredData schema={breadcrumbSchema} />
        <StructuredData schema={faqSchema} />
        {tourSchemas.map((tourSchema, index) => (
          <StructuredData key={`tour-${index}`} schema={tourSchema} />
        ))}
        {motorcycleSchemas.map((motorcycleSchema, index) => (
          <StructuredData key={`motorcycle-${index}`} schema={motorcycleSchema} />
        ))}
        <div className="min-h-screen bg-gray-50">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
            <ShopDetails shop={shop} premium={premium} shopReviews={shopReviews} />
            <ShopFaqSection shopName={shop.provider_name} faqs={shopFaqs} />
          </div>
        </div>
      </>
    )
  } catch (error: any) {
    // Let Next.js navigation errors (like notFound) bubble up without logging
    if (error && typeof error === 'object' && error.digest && typeof error.digest === 'string' && error.digest.includes('NEXT_HTTP_ERROR_FALLBACK')) {
      throw error;
    }

    if (isNotFoundLookupError(error)) {
      notFound()
    }

    // Re-throw unexpected data/network errors so Next.js ISR keeps serving
    // the last valid cached page on revalidation instead of caching a 404
    console.error('Error loading shop:', error)
    throw error
  }
}
