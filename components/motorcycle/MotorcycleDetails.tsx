'use client'

import Link from 'next/link'
import Image from 'next/image'
import {
  MapPinIcon,
  StarIcon,
  CalendarIcon,
  ShieldCheckIcon,
  PhoneIcon,
  GlobeAltIcon,
  ChatBubbleLeftRightIcon,
  EnvelopeIcon,
  ArrowTopRightOnSquareIcon,
  DocumentTextIcon,
  CurrencyDollarIcon
} from '@heroicons/react/24/outline'
import { StarIcon as StarSolid } from '@heroicons/react/24/solid'
import { Card, CardHeader, CardTitle, CardContent, Badge, Button, buttonVariants } from '@/components/ui'
import { FlagButton } from '@/components/common/FlagButton'
import { MotorcycleWithDetails } from '@/services/motorcycles'
import { isMotorcycleAvailable } from '@/services/shops'
import { getShopUrl } from '@/lib/utils/urls'
import { formatMotorcycleYear } from '@/lib/utils'
import {
  isMiddleClickActivation,
  resolveShopContactActions,
  trackClassifiedShopAction,
  type ShopContactAction,
} from '@/lib/analytics/referrals'
import {
  formatBillingIncrementPhrase,
  formatCalendarEligibilityLabel,
  formatDurationUnitLabel,
  formatExtensionBillingPhrase,
  formatOfferBillingUnitPhrase,
  formatOfferDurationRangeLabel,
  isCalendarRestrictedOffer,
  resolveFallbackRentalOffers,
  selectPrimaryHeadlineOffer,
  shouldShowHeadlineFromPrefix,
  sortRentalOffersForDisplay,
  type NormalizedRentalOffer,
} from '@/lib/rental-offers'
import SameModelWidget from '@/components/motorcycle/SameModelWidget'

interface MotorcycleDetailsProps {
  motorcycle: MotorcycleWithDetails
  sameModelCount?: number
  countryName?: string
}

function getPublicOfferTitle(offer: NormalizedRentalOffer): string {
  const supplierLabel = offer.supplierLabel?.trim()
  if (supplierLabel) return supplierLabel
  if (offer.calendarEligibility?.kind === 'weekend') {
    return offer.billingBasis === 'package_total' || offer.offerType === 'package'
      ? 'Weekend package'
      : 'Weekend rate'
  }
  if (offer.billingBasis === 'package_total') {
    if (!Number.isFinite(offer.minDuration) || offer.minDuration <= 0) {
      return 'Package'
    }
    const unit =
      offer.durationUnit === 'hour'
        ? 'hour'
        : offer.durationUnit === 'calendar_month'
        ? 'month'
        : 'day'
    return `${offer.minDuration}-${unit} package`
  }
  switch (offer.offerType) {
    case 'daily':
      return 'Daily rate'
    case 'hourly':
      return 'Hourly rental'
    case 'monthly':
      return 'Monthly rental'
    default:
      return 'Package'
  }
}

function resolveDisplayOffers(motorcycle: MotorcycleWithDetails): NormalizedRentalOffer[] {
  const fallback = resolveFallbackRentalOffers({
    rentalOffersRows: (motorcycle as any).rental_offers,
    rentalRateTiers: motorcycle.rental_rate_tiers,
    rentalRatePerDay: motorcycle.rental_rate_per_day,
    rentalRateCurrency: motorcycle.rental_rate_currency,
  })
  return sortRentalOffersForDisplay(fallback)
}

export default function MotorcycleDetails({
  motorcycle,
  sameModelCount = 0,
  countryName = ''
}: MotorcycleDetailsProps) {
  const {
    model,
    year,
    engine_capacity_cc,
    rental_rate_currency,
    brands,
    categories,
    rental_shops,
    motorcycle_features,
    motorcycle_conditions,
    specifications_details,
    conditions_details
  } = motorcycle
  const formattedYear = formatMotorcycleYear(year, (motorcycle as any).year_to)

  const formatOfferAmount = (
    amount: number | null | undefined,
    currency: string | null | undefined,
    preserveDecimals: boolean = false
  ) => {
    if (amount === null || amount === undefined || !currency) return 'Price on request'
    const hasFraction = preserveDecimals || !Number.isInteger(amount)
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.trim().toUpperCase(),
      minimumFractionDigits: hasFraction ? 2 : 0,
      maximumFractionDigits: hasFraction ? 2 : 0,
    }).format(amount)
  }

  const formatLocation = () => {
    if (!rental_shops?.cities) return rental_shops?.full_address || 'Location not specified'

    const { cities } = rental_shops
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

  const features = motorcycle_features?.filter(mf => mf.features).map(mf => mf.features!) || []
  const specifications = specifications_details as any || {}
  const conditions = conditions_details as any || {}

  const offers = resolveDisplayOffers(motorcycle)
  const headlineOffer = selectPrimaryHeadlineOffer(offers)
  const showHeadlineFrom = shouldShowHeadlineFromPrefix(offers, headlineOffer)
  const hasCalendarRestrictedOffers = offers.some(isCalendarRestrictedOffer)
  const hasUnknownOverlapPolicy = offers.some(
    (offer) => isCalendarRestrictedOffer(offer) && (offer.overlapPolicy ?? 'unknown') === 'unknown'
  )
  const headlineCalendarSuffix = headlineOffer?.calendarEligibility
    ? ` (${formatCalendarEligibilityLabel(headlineOffer.calendarEligibility, 'short')})`
    : ''
  const fallbackCurrency = rental_rate_currency || headlineOffer?.currency || null
  const shopContactActions = resolveShopContactActions({
    phone: rental_shops?.phone,
    website: rental_shops?.website,
  })
  const phoneDisplayAction = shopContactActions.find(
    (action) => action.classification.kind === 'referral' && action.classification.channel === 'phone'
  )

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

  const handleShopActionActivation = (action: ShopContactAction) => {
    trackClassifiedShopAction(action.classification, {
      shopId: rental_shops?.id,
      surface: 'bike_listing',
      placement: 'shop_sidebar',
      listingId: motorcycle.id,
    })
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3 mb-2">
            <h1 className="text-3xl font-bold text-gray-900">
              {brands?.name} {model}
            </h1>
            {!isMotorcycleAvailable(motorcycle) && (
              <Badge variant="default" className="bg-amber-50 text-amber-800 border border-amber-200">
                Currently Unavailable
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2 text-gray-600">
            {formattedYear && (
              <div className="flex items-center space-x-1">
                <CalendarIcon className="w-4 h-4" />
                <span>{formattedYear}</span>
              </div>
            )}
            {categories && (
              <>
                {formattedYear && <span>•</span>}
                <span>{categories.name}</span>
              </>
            )}
            {engine_capacity_cc && (
              <>
                {(formattedYear || categories) && <span>•</span>}
                <span>{engine_capacity_cc}cc</span>
              </>
            )}
          </div>
          <div className="mt-3">
            <FlagButton
              contentType="motorcycle"
              entityId={motorcycle.id}
              entityData={motorcycle}
              variant="link"
              className="text-gray-500 hover:text-red-600"
            />
          </div>
        </div>

        <div className="text-right">
          <div className="text-3xl font-bold text-blue-600">
            {headlineOffer
              ? `${showHeadlineFrom ? 'From ' : ''}${formatOfferAmount(headlineOffer.amount, headlineOffer.currency)}`
              : 'Price on request'}
          </div>
          {headlineOffer && (
            <div className="text-gray-600">
              {formatOfferBillingUnitPhrase(headlineOffer)}{headlineCalendarSuffix}
            </div>
          )}
        </div>
      </div>

      {/* Gallery under header */}
      {motorcycle.motorcycle_images && motorcycle.motorcycle_images.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {motorcycle.motorcycle_images
            .filter(mi => mi.images?.url)
            .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
            .slice(0, 6)
            .map((mi) => (
              <div key={mi.images!.id} className="relative w-full h-48 bg-gray-100 rounded-lg overflow-hidden">
                <Image
                  src={mi.images!.url!}
                  alt={mi.images!.alt_text || `${brands?.name || ''} ${model || 'Motorcycle'}`}
                  fill
                  className="object-cover"
                />
              </div>
            ))}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Details */}
        <div className="lg:col-span-2 space-y-6">

          {/* Flexible Rental Offers */}
          {offers.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle as="h2" className="flex items-center gap-2">
                  <CurrencyDollarIcon className="w-5 h-5" />
                  Rental Offers
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {offers.map((offer, index) => {
                    const offerKey = offer.id ?? `${offer.offerType}-${index}`
                    return (
                      <div
                        key={offerKey}
                        data-testid={`rental-offer-${offerKey}`}
                        className="p-4 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="font-medium text-gray-900">
                              {getPublicOfferTitle(offer)}
                            </div>
                            {offer.billingBasis !== 'package_total' && (
                              <div className="text-sm text-gray-600">
                                {formatOfferDurationRangeLabel(offer)}
                              </div>
                            )}
                            {offer.minCommitment && (
                              <div className="text-xs text-gray-600">
                                Min. commitment: {offer.minCommitment.value}{' '}
                                {formatDurationUnitLabel(offer.minCommitment.unit, offer.minCommitment.value)}
                              </div>
                            )}
                            {offer.billingIncrement && (
                              <div className="text-xs text-gray-600">
                                {formatBillingIncrementPhrase(offer.billingIncrement)}
                              </div>
                            )}
                          </div>

                          <div className="sm:text-right">
                            <div className="font-bold text-lg text-blue-600">
                              {offer.isFrom ? 'From ' : ''}
                              {formatOfferAmount(offer.amount, offer.currency)}
                            </div>
                            <div className="text-xs font-medium text-gray-600">
                              {formatOfferBillingUnitPhrase(offer)}
                            </div>
                            {offer.dailyEquivalent !== null && (
                              <div className="text-xs text-gray-500 mt-1">
                                {formatOfferAmount(offer.dailyEquivalent, offer.currency, true)}/day daily equivalent
                              </div>
                            )}
                          </div>
                        </div>

                        {offer.extensions.length > 0 && (
                          <div className="mt-3 pt-2 border-t border-dashed border-gray-200 space-y-1.5">
                            {offer.extensions.map((ext, extIdx) => (
                              <div
                                key={ext.id ?? `${offerKey}-ext-${extIdx}`}
                                className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-700 bg-gray-50 px-3 py-1.5 rounded"
                              >
                                <span>
                                  {ext.supplierLabel || 'Extension rate'}
                                  {ext.billingIncrement
                                    ? ` (${formatBillingIncrementPhrase(ext.billingIncrement)})`
                                    : ''}
                                </span>
                                <span className="font-semibold text-gray-900">
                                  + {ext.isFrom ? 'From ' : ''}
                                  {formatOfferAmount(ext.amount, ext.currency)}{' '}
                                  {formatExtensionBillingPhrase(ext)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
                {hasCalendarRestrictedOffers && (
                  <p
                    data-testid="calendar-offers-catalog-note"
                    className="mt-3 pt-3 border-t border-gray-100 text-xs text-gray-600"
                  >
                    Published catalog rates shown for reference (not live date-specific quotes).
                    {hasUnknownOverlapPolicy
                      ? ' Calendar-restricted and standard options may overlap depending on your pickup and return dates—please confirm exact dates, shop-local hours, and applicable pricing directly with the shop.'
                      : ' Calendar restrictions apply in shop-local time—please confirm exact dates and hours directly with the shop.'}
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {/* Features */}
          {features.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle as="h2" className="flex items-center gap-2">
                  <ShieldCheckIcon className="w-5 h-5" />
                  Features & Inclusions
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {features.map((feature) => (
                    <Badge key={feature.id} variant="secondary" className="text-sm border border-gray-300">
                      {feature.name}
                    </Badge>
                  ))}
                </div>
                {features.some(f => f.description) && (
                  <div className="mt-4 space-y-2">
                    {features
                      .filter(f => f.description)
                      .map((feature) => (
                        <div key={feature.id} className="text-sm text-gray-600">
                          <span className="font-medium">{feature.name}:</span> {feature.description}
                        </div>
                      ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Rental Conditions */}
          {motorcycle_conditions && motorcycle_conditions.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle as="h2" className="flex items-center gap-2">
                  <DocumentTextIcon className="w-5 h-5" />
                  Rental Conditions
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {motorcycle_conditions.map((condition, index) => (
                    <div key={`${condition.condition_type_id}-${index}`} className="border border-gray-200 rounded-lg p-3">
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
                          {condition.notes && (
                            <p className="text-sm text-gray-700 mt-1">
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

          {/* Legacy Conditions (Fallback) */}
          {(!motorcycle_conditions || motorcycle_conditions.length === 0) && conditions && Object.keys(conditions).length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle as="h2" className="flex items-center gap-2">
                  <DocumentTextIcon className="w-5 h-5" />
                  Rental Conditions
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3 text-sm">
                  {conditions.min_age && (
                    <div className="flex justify-between">
                      <span className="font-medium">Minimum Age</span>
                      <span>{conditions.min_age} years</span>
                    </div>
                  )}
                  {conditions.license_required && (
                    <div className="flex justify-between">
                      <span className="font-medium">License Required</span>
                      <span>{conditions.license_required}</span>
                    </div>
                  )}
                  {conditions.deposit && (
                    <div className="flex justify-between">
                      <span className="font-medium">Security Deposit</span>
                      <span>{formatOfferAmount(conditions.deposit, fallbackCurrency)}</span>
                    </div>
                  )}
                  {conditions.fuel_policy && (
                    <div className="flex justify-between">
                      <span className="font-medium">Fuel Policy</span>
                      <span>{conditions.fuel_policy}</span>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Rental Shop Info */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle as="h2">Rental Shop</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <h3 className="font-semibold text-lg">{rental_shops?.provider_name}</h3>
                <div className="flex items-center gap-2 mt-1">
                  <MapPinIcon className="w-4 h-4 text-gray-500" />
                  <span className="text-sm text-gray-600">{formatLocation()}</span>
                </div>
              </div>

              {rental_shops?.rating && (
                <div className="flex items-center gap-2">
                  <StarSolid className="w-4 h-4 text-yellow-400" />
                  <span className="font-medium">{rental_shops.rating.toFixed(1)}</span>
                  {rental_shops.review_count && (
                    <span className="text-gray-600 text-sm">
                      ({rental_shops.review_count} reviews)
                    </span>
                  )}
                </div>
              )}

              {phoneDisplayAction && (
                <div className="flex items-center gap-2 text-sm text-gray-600">
                  <PhoneIcon className="w-4 h-4 text-gray-500 flex-shrink-0" aria-hidden="true" />
                  <span>{phoneDisplayAction.displayText}</span>
                </div>
              )}

              {shopContactActions.length > 0 && (
                <div className="pt-2 space-y-2.5">
                  {shopContactActions.map((action, index) => (
                    <a
                      key={`${action.source}-${action.href}`}
                      href={action.href}
                      target={action.external ? '_blank' : undefined}
                      rel={action.external ? 'noopener noreferrer' : undefined}
                      onClick={() => handleShopActionActivation(action)}
                      onAuxClick={(e) => {
                        if (isMiddleClickActivation(e)) {
                          handleShopActionActivation(action)
                        }
                      }}
                      className={buttonVariants({
                        variant: index === 0 ? 'primary' : 'outline',
                        fullWidth: true,
                        className:
                          index === 0
                            ? 'gap-2'
                            : 'gap-2 border-blue-600 text-blue-700 hover:bg-blue-50 hover:border-blue-700',
                      })}
                    >
                      {renderContactActionIcon(action)}
                      <span>{action.actionLabel}</span>
                      {action.external && (
                        <ArrowTopRightOnSquareIcon className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                      )}
                    </a>
                  ))}
                </div>
              )}

              {rental_shops && (
                <div className={shopContactActions.length > 0 ? 'pt-3 border-t border-gray-100' : 'pt-2'}>
                  <Link
                    href={getShopUrl(rental_shops)}
                    className={buttonVariants({
                      variant: 'ghost',
                      fullWidth: true,
                      className: 'border border-gray-200 text-gray-700',
                    })}
                  >
                    View Shop Details
                  </Link>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Same Model Widget */}
          <SameModelWidget
            currentMotorcycleId={motorcycle.id}
            count={sameModelCount}
            countryName={countryName}
            brandName={brands?.name}
            modelName={model}
          />

          {/* Quick Actions */}
          <Card>
            <CardHeader>
              <CardTitle as="h2">Quick Actions</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <Button variant="outline" className="w-full">
                Add to Favorites
              </Button>
              <Button variant="outline" className="w-full">
                Add to Compare
              </Button>
              <Button variant="outline" className="w-full">
                Share Listing
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
