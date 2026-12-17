'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  StarIcon,
  MapPinIcon,
  PhoneIcon,
  GlobeAltIcon,
  ChatBubbleLeftRightIcon,
  EnvelopeIcon,
  ArrowTopRightOnSquareIcon,
  CheckIcon,
  TruckIcon,
  MapIcon,
  BuildingStorefrontIcon,
  DocumentTextIcon
} from '@heroicons/react/24/outline'
import { StarIcon as StarSolid } from '@heroicons/react/24/solid'
import { Card, CardHeader, CardTitle, CardContent, Badge, buttonVariants } from '@/components/ui'
import MotorcycleTable from '@/components/motorcycle/MotorcycleTable'
import { ShopWithMotorcycles } from '@/services/shops'
import type { PublicShopReviewTeaser } from '@/services/shop-reviews'
import ShopReviewTeaser from '@/components/reviews/ShopReviewTeaser'
import MotorcycleCard from '@/components/motorcycle/MotorcycleCard'
import GoogleMap from './GoogleMap'
import { PremiumFeatureConfig } from '@/types/premium-listings'
import { formatCurrency, formatEngineCapacity } from '@/lib/utils'
import {
  isMiddleClickActivation,
  resolveShopContactActions,
  trackClassifiedShopAction,
  type ReferralPlacement,
  type ShopContactAction,
} from '@/lib/analytics/referrals'

interface ShopDetailsProps {
  shop: ShopWithMotorcycles
  premium?: PremiumFeatureConfig
  shopReviews?: PublicShopReviewTeaser[]
}

export default function ShopDetails({ shop, premium, shopReviews = [] }: ShopDetailsProps) {
  const router = useRouter()
  const {
    provider_name,
    business_description,
    full_address,
    phone,
    website,
    rating,
    review_count,
    latitude,
    longitude,
    google_maps_url,
    place_id,
    cities,
    business_statuses,
    rental_shop_inclusions,
    rental_shop_tours,
    rental_shop_service_locations,
    rental_shop_conditions,
    motorcycle_rentals
  } = shop

  const formatLocation = () => {
    if (!cities) return full_address

    const parts = []
    if (cities.name) parts.push(cities.name)
    if (cities.provinces?.name && cities.provinces.name !== cities.name) {
      parts.push(cities.provinces.name)
    }
    if (cities.provinces?.countries?.name) {
      parts.push(cities.provinces.countries.name)
    }

    return parts.join(', ')
  }

  // Operational status badge removed per UI cleanup
  const contactActions = resolveShopContactActions({ phone, website })
  const phoneAction = contactActions.find((action) => action.source === 'phone')
  const websiteAction = contactActions.find((action) => action.source === 'website')

  const renderContactActionIcon = (action: ShopContactAction) => {
    if (action.classification.kind === 'map') {
      return <MapPinIcon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
    }
    switch (action.classification.channel) {
      case 'phone':
        return <PhoneIcon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
      case 'messaging':
        return <ChatBubbleLeftRightIcon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
      case 'email':
        return <EnvelopeIcon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
      default:
        return <GlobeAltIcon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
    }
  }

  const handleContactActivation = (action: ShopContactAction, placement: ReferralPlacement) => {
    trackClassifiedShopAction(action.classification, {
      shopId: shop.id,
      surface: 'shop_page',
      placement,
    })
  }

  return (
    <div className="space-y-8">
      {/* Shop Header */}
      <div className={`bg-white rounded-lg shadow-sm border p-6 ${premium?.isPremium ? 'ring-2 ring-yellow-400 shadow-lg' : ''}`}>
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6">
          <div className="flex-1">
            <div className="flex items-center gap-3 mb-3 flex-wrap">
              <h1 className="text-3xl font-bold text-gray-900">{provider_name}</h1>

              {premium?.isPremium && (
                <Badge variant={premium.premiumType} size="md" className="shadow-lg">
                  {premium.premiumType === 'gold' && '⭐ Premium'}
                  {premium.premiumType === 'platinum' && '💎 Premium+'}
                  {premium.premiumType === 'featured' && '🌟 Featured'}
                </Badge>
              )}

              {/* Operational status removed per UI cleanup */}
            </div>

            {premium?.isPremium && premium.daysRemaining && premium.daysRemaining <= 7 && (
              <div className="mb-3">
                <Badge variant="warning" size="sm">
                  ⏰ Premium expires in {premium.daysRemaining} day{premium.daysRemaining > 1 ? 's' : ''}
                </Badge>
              </div>
            )}

            <div className="flex items-center gap-2 text-gray-600 mb-4">
              <MapPinIcon className="w-5 h-5" />
              <span>{formatLocation()}</span>
            </div>

            {rating && (
              <div className="flex items-center gap-2 mb-4">
                <div className="flex items-center">
                  {[...Array(5)].map((_, i) => (
                    <StarSolid
                      key={i}
                      className={`w-5 h-5 ${i < Math.floor(rating) ? 'text-yellow-400' : 'text-gray-300'
                        }`}
                    />
                  ))}
                </div>
                <span className="font-medium text-lg">{rating.toFixed(1)}</span>
                {review_count && (
                  <span className="text-gray-600">
                    ({review_count} {review_count === 1 ? 'review' : 'reviews'})
                  </span>
                )}
              </div>
            )}

            {business_description && (
              <p className="text-gray-700 leading-relaxed">{business_description}</p>
            )}
          </div>

          {/* Contact Actions */}
          {contactActions.length > 0 && (
            <div className="lg:min-w-[240px] flex flex-col gap-3">
              {contactActions.map((action, index) => (
                <a
                  key={`${action.source}-${action.href}`}
                  href={action.href}
                  target={action.external ? '_blank' : undefined}
                  rel={action.external ? 'noopener noreferrer' : undefined}
                  onClick={() => handleContactActivation(action, 'header')}
                  onAuxClick={(e) => {
                    if (isMiddleClickActivation(e)) {
                      handleContactActivation(action, 'header')
                    }
                  }}
                  className={buttonVariants({
                    variant: index === 0 ? 'primary' : 'outline',
                    fullWidth: true,
                    className: 'gap-2',
                  })}
                >
                  {renderContactActionIcon(action)}
                  <span>{action.actionLabel}</span>
                  {action.external && (
                    <ArrowTopRightOnSquareIcon className="w-3 h-3 flex-shrink-0" aria-hidden="true" />
                  )}
                </a>
              ))}

              {/* Removed Share Shop per UI cleanup */}
            </div>
          )}
        </div>
        {/* GMR Editorial Reviews Teaser (only shown when published reviews exist) */}
        {shopReviews.length > 0 && (
          <div className="mt-6">
            <ShopReviewTeaser reviews={shopReviews} />
          </div>
        )}
        {/* Available Motorcycles */}
        <MotorcycleTable motorcycles={motorcycle_rentals} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Main Content */}
        <div className="lg:col-span-2 space-y-8">
          {/* Inclusions */}
          {rental_shop_inclusions.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle as="h2" className="flex items-center gap-2">
                  <CheckIcon className="w-5 h-5" />
                  What&apos;s Included
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {rental_shop_inclusions.map((inclusion) => (
                    <div key={inclusion.id} className="flex items-center gap-2">
                      <CheckIcon className="w-4 h-4 text-green-600 flex-shrink-0" />
                      <span className="text-gray-700">{inclusion.inclusion_text}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Rental Conditions */}
          {rental_shop_conditions && rental_shop_conditions.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle as="h2" className="flex items-center gap-2">
                  <DocumentTextIcon className="w-5 h-5" />
                  Rental Conditions
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {rental_shop_conditions.map((condition) => (
                    <div key={condition.id} className="border border-gray-200 rounded-lg p-3">
                      <div className="flex items-start justify-between">
                        <div className="flex-1">
                          <h3 className="font-medium text-gray-900 text-sm">
                            {condition.condition_types?.name}
                          </h3>
                          {condition.condition_types?.description && (
                            <p className="text-xs text-gray-500 mt-1">
                              {condition.condition_types.description}
                            </p>
                          )}
                          <p className="text-sm text-gray-700 mt-1 font-medium">
                            {condition.condition_value}
                          </p>
                          {condition.notes && (
                            <p className="text-xs text-gray-600 mt-1">
                              {condition.notes}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Tours */}
          {rental_shop_tours.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle as="h2" className="flex items-center gap-2">
                  <MapIcon className="w-5 h-5" />
                  Tours Available
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {rental_shop_tours.map((tour) => (
                    <div key={tour.id} className="border border-gray-200 rounded-lg p-4">
                      <h3 className="font-semibold text-gray-900 mb-2">{tour.name}</h3>
                      <div className="flex flex-wrap gap-4 text-sm text-gray-600">
                        {tour.duration_text && (
                          <span>Duration: {tour.duration_text}</span>
                        )}
                        {tour.distance_km && (
                          <span>Distance: {tour.distance_km} km</span>
                        )}
                        {tour.price_text && (
                          <span className="font-medium text-gray-900">
                            Price: {tour.price_text}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Service Locations */}
          {rental_shop_service_locations.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle as="h2" className="flex items-center gap-2">
                  <TruckIcon className="w-5 h-5" />
                  Pickup & Drop-off Locations
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {rental_shop_service_locations.map((location) => (
                    <div key={location.id} className="flex items-center gap-2">
                      <MapPinIcon className="w-4 h-4 text-blue-600 flex-shrink-0" />
                      <span className="text-gray-700">{location.location_name}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Available Motorcycles moved to the top under header per UI cleanup */}
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          {/* Premium Status */}
          {premium?.isPremium && (
            <Card className="border-yellow-200 bg-gradient-to-br from-yellow-50 to-orange-50">
              <CardHeader>
                <CardTitle as="h2" className="flex items-center gap-2">
                  <span className="text-yellow-600">
                    {premium.premiumType === 'gold' && '⭐'}
                    {premium.premiumType === 'platinum' && '💎'}
                    {premium.premiumType === 'featured' && '🌟'}
                  </span>
                  Premium Shop
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex justify-between">
                  <span className="text-gray-600">Tier</span>
                  {premium.premiumType && (
                    <Badge variant={premium.premiumType} size="sm">
                      {premium.premiumType.charAt(0).toUpperCase() + premium.premiumType.slice(1)}
                    </Badge>
                  )}
                </div>

                {premium.boostScore && (
                  <div className="flex justify-between">
                    <span className="text-gray-600">Boost Score</span>
                    <span className="font-medium text-yellow-600">+{premium.boostScore}%</span>
                  </div>
                )}

                {premium.daysRemaining && (
                  <div className="flex justify-between">
                    <span className="text-gray-600">Days Remaining</span>
                    <span className={`font-medium ${premium.daysRemaining <= 7 ? 'text-red-600' : 'text-green-600'}`}>
                      {premium.daysRemaining}
                    </span>
                  </div>
                )}

                {premium.endDate && (
                  <div className="flex justify-between">
                    <span className="text-gray-600">Expires</span>
                    <span className="font-medium text-gray-900">
                      {new Date(premium.endDate).toLocaleDateString()}
                    </span>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Location & Map */}
          <Card>
            <CardHeader>
              <CardTitle as="h2">Location</CardTitle>
            </CardHeader>
            <CardContent>
              <GoogleMap
                shopId={shop.id}
                latitude={latitude}
                longitude={longitude}
                shopName={provider_name}
                address={full_address}
                googleMapsUrl={google_maps_url}
                placeId={place_id}
              />
            </CardContent>
          </Card>

          {/* Contact Information */}
          <Card>
            <CardHeader>
              <CardTitle as="h2">Contact Information</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <h3 className="font-medium text-gray-900 mb-2">Address</h3>
                <p className="text-gray-600 text-sm">{full_address}</p>
              </div>

              {phoneAction && (
                <div>
                  <h3 className="font-medium text-gray-900 mb-2">Phone</h3>
                  <a
                    href={phoneAction.href}
                    onClick={() => handleContactActivation(phoneAction, 'contact_info')}
                    onAuxClick={(e) => {
                      if (isMiddleClickActivation(e)) {
                        handleContactActivation(phoneAction, 'contact_info')
                      }
                    }}
                    className="text-blue-600 hover:underline text-sm"
                  >
                    {phoneAction.displayText}
                  </a>
                </div>
              )}

              {websiteAction && (
                <div>
                  <h3 className="font-medium text-gray-900 mb-2">
                    {websiteAction.classification.kind === 'referral' && websiteAction.classification.channel === 'messaging'
                      ? 'Messaging'
                      : websiteAction.classification.kind === 'referral' && websiteAction.classification.channel === 'social'
                      ? 'Social'
                      : websiteAction.classification.kind === 'map'
                      ? 'Map'
                      : 'Website'}
                  </h3>
                  <a
                    href={websiteAction.href}
                    target={websiteAction.external ? '_blank' : undefined}
                    rel={websiteAction.external ? 'noopener noreferrer' : undefined}
                    onClick={() => handleContactActivation(websiteAction, 'contact_info')}
                    onAuxClick={(e) => {
                      if (isMiddleClickActivation(e)) {
                        handleContactActivation(websiteAction, 'contact_info')
                      }
                    }}
                    className="text-blue-600 hover:underline text-sm break-all"
                  >
                    {websiteAction.displayText}
                  </a>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Quick Stats removed per UI cleanup */}
        </div>
      </div>
    </div>
  )
} 