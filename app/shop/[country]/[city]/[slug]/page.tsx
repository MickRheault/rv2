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

export const revalidate = 86400 // Revalidate every 24 hours

const getShopByLocationAndSlug = cache(async (countryName: string, cityName: string, slug: string) => {
  return shopService.getShopByLocationAndSlug(countryName, cityName, slug)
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

    const seoConfig = generateShopSEO({
      id: shop.id,
      name: shop.provider_name,
      location: location,
      city: shop.cities?.name || undefined,
      country: shop.cities?.provinces?.countries?.name || undefined,
      description: shop.business_description || undefined,
      rating: shop.rating || undefined,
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
    
    let shop = await getShopByLocationAndSlug(countryName, cityName, slug)
    
    // If location-based lookup fails, try fallback to just slug
    if (!shop) {
      console.log('🔄 Location-based lookup failed, trying fallback by slug only...')
      try {
        shop = await shopService.getShopBySlug(slug)
        console.log('🎯 Fallback successful, found shop:', shop.provider_name)
        
        // Log the actual location vs expected
        const actualLocation = shop.cities ? 
          `${shop.cities.name}, ${shop.cities.provinces?.countries?.name}` : 
          'No location data'
        console.log('🗺️ Location mismatch - Expected:', `${countryName}, ${cityName}`, 'Actual:', actualLocation)
      } catch (fallbackError) {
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

    // Fetch premium information for the shop (use same method as search results)
    let premium = undefined
    try {
      // Use the same method as search results for consistency
      const premiumMap = await PremiumUtilsService.getPremiumEntities('rental_shop', [shop.id])
      
      const premiumInfo = premiumMap.get(shop.id)
      
      if (premiumInfo) {
        premium = {
          isPremium: true,
          premiumType: premiumInfo.tier,
          boostScore: premiumInfo.boostScore
        }
      } else {
        premium = { isPremium: false }
      }
    } catch (error) {
      console.error('Error fetching premium info:', error)
      premium = { isPremium: false }
    }

    // Fetch published GMR editorial reviews for this shop branch
    let shopReviews: PublicShopReviewTeaser[] = []
    try {
      shopReviews = await shopReviewsService.getPublishedReviewsByShopId(shop.id)
    } catch (error) {
      console.error('Error fetching shop reviews:', error)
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

    // Generate tour schemas if tours are available
    const tourSchemas = shop.rental_shop_tours?.map(tour => 
      generateTourSchema([{
        name: tour.name,
        durationText: tour.duration_text || undefined,
        distanceKm: tour.distance_km || undefined,
        priceText: tour.price_text || undefined,
        currency: tour.currency || undefined,
      }])
    ).flat() || []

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

    console.error('Error loading shop:', error)
    notFound()
  }
}
