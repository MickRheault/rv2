// Structured data (JSON-LD) generators for rich snippets
import React from 'react';
import { SITE_CONFIG } from './config';
import { getShopUrl } from '@/lib/utils/urls';
import { formatMotorcycleYear, type MotorcycleYearRangeInput } from '@/lib/utils';
import {
  formatBillingIncrementPhrase,
  formatCalendarEligibilityLabel,
  formatDurationUnitLabel,
  formatExtensionBillingPhrase,
  formatOfferBillingUnitPhrase,
  formatOverlapPolicyLabel,
  hydrateRentalOffersFromRows,
  resolveMotorcycleRentalOffers,
  type DurationUnit,
  type NormalizedRentalOffer,
} from '@/lib/rental-offers';
import { selectCardDisplayPrice, type PublicShopTour } from '@/lib/tours';

// Organization schema for the company
export function generateOrganizationSchema() {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: SITE_CONFIG.name,
    url: SITE_CONFIG.url,
    description: SITE_CONFIG.description,
    logo: `${SITE_CONFIG.url}/images/logo.png`,
    contactPoint: {
      '@type': 'ContactPoint',
      contactType: 'customer service',
      url: `${SITE_CONFIG.url}/contact`,
    },
    sameAs: [
      // Add your social media URLs here
      // 'https://facebook.com/globalmotorentals',
      // 'https://twitter.com/globalmotorentals',
      // 'https://instagram.com/globalmotorentals',
    ],
  };
}

// Website schema
export function generateWebsiteSchema() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_CONFIG.name,
    url: SITE_CONFIG.url,
    description: SITE_CONFIG.description,
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${SITE_CONFIG.url}/search?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };
}

// Motorcycle product schema
export function generateMotorcycleSchema(
  motorcycle: MotorcycleYearRangeInput & {
    id: string;
    model?: string;
    brand?: string;
    category?: string;
    description?: string;
    pricePerDay?: number;
    currency?: string;
    image?: string;
    location?: string;
    features?: string[];
    fuelType?: string;
    engineSize?: number;
    transmission?: string;
    availability?: boolean;
  }
) {
  const {
    id,
    model,
    brand,
    category,
    description,
    pricePerDay,
    currency = 'USD',
    image,
    location,
    features,
    fuelType,
    engineSize,
    transmission,
    availability = true
  } = motorcycle;

  const formattedYear = formatMotorcycleYear(motorcycle);
  const name = `${formattedYear || ''} ${brand || ''} ${model || ''}`.trim();
  
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${SITE_CONFIG.url}/motorcycle/${id}`,
    name,
    description: description || `${name} motorcycle rental ${location ? `in ${location}` : ''}`,
    brand: {
      '@type': 'Brand',
      name: brand,
    },
    category: category || 'Motorcycle',
    image: image ? `${SITE_CONFIG.url}${image}` : undefined,
    url: `${SITE_CONFIG.url}/motorcycle/${id}`,
    sku: id,
    // Only include offers if price is available
    ...(pricePerDay ? {
      offers: {
        '@type': 'Offer',
        price: pricePerDay.toString(),
        priceCurrency: currency,
        priceSpecification: {
          '@type': 'PriceSpecification',
          price: pricePerDay.toString(),
          priceCurrency: currency,
          unitCode: 'DAY',
        },
        availability: availability ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
        seller: {
          '@type': 'Organization',
          name: SITE_CONFIG.name,
        },
        areaServed: location,
      },
    } : {}),
    additionalProperty: [
      formattedYear && {
        '@type': 'PropertyValue',
        name: 'Year',
        value: formattedYear,
      },
      engineSize && {
        '@type': 'PropertyValue',
        name: 'Engine Size',
        value: `${engineSize}cc`,
      },
      fuelType && {
        '@type': 'PropertyValue',
        name: 'Fuel Type',
        value: fuelType,
      },
      transmission && {
        '@type': 'PropertyValue',
        name: 'Transmission',
        value: transmission,
      },
      ...(features || []).map(feature => ({
        '@type': 'PropertyValue',
        name: 'Feature',
        value: feature,
      })),
    ].filter(Boolean),
  };
}

// Rental shop/business schema
export function generateRentalShopSchema(shop: {
  id: string;
  name: string;
  description?: string;
  address?: string;
  city?: string;
  country?: string;
  phone?: string;
  email?: string;
  website?: string;
  image?: string;
  latitude?: number;
  longitude?: number;
  rating?: number;
  reviewCount?: number;
  openingHours?: string[];
}) {
  const {
    id,
    name,
    description,
    address,
    city,
    country,
    phone,
    email,
    website,
    image,
    latitude,
    longitude,
    rating,
    reviewCount,
    openingHours,
  } = shop;

  return {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    '@id': `${SITE_CONFIG.url}/shop/${id}`,
    name,
    description: description || `Motorcycle rental services in ${city}, ${country}`,
    url: `${SITE_CONFIG.url}/shop/${id}`,
    image: image ? `${SITE_CONFIG.url}${image}` : undefined,
    telephone: phone,
    email,
    sameAs: website ? [website] : undefined,
    address: {
      '@type': 'PostalAddress',
      streetAddress: address,
      addressLocality: city,
      addressCountry: country,
    },
    geo: latitude && longitude ? {
      '@type': 'GeoCoordinates',
      latitude,
      longitude,
    } : undefined,
    aggregateRating: rating && reviewCount ? {
      '@type': 'AggregateRating',
      ratingValue: rating,
      reviewCount,
    } : undefined,
    openingHoursSpecification: openingHours?.map(hours => ({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: hours.split(' ')[0],
      opens: hours.split(' ')[1],
      closes: hours.split(' ')[2],
    })),
    serviceType: 'Motorcycle Rental',
    areaServed: {
      '@type': 'City',
      name: city,
    },
  };
}

function getSiteOrigin(): string {
  return SITE_CONFIG.url.replace(/\/+$/, '');
}

function resolveSchemaUrl(pathOrUrl: string): string {
  const trimmed = pathOrUrl.trim();
  const origin = getSiteOrigin();
  if (!trimmed || trimmed === '/') {
    return origin;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/\/+$/, '');
  }
  return `${origin}${trimmed.startsWith('/') ? trimmed : `/${trimmed}`}`;
}

// Location-based shop listings schema
export function generateLocationShopListingSchema(params: {
  location: string;
  locationType: 'country' | 'city';
  shops: Array<{
    id: string;
    provider_name: string;
    slug: string;
    full_address?: string | null;
    phone?: string | null;
    website?: string | null;
    cities?: {
      name: string;
      provinces?: {
        name: string;
        countries?: {
          name: string;
          code: string;
        } | null;
      } | null;
    } | null;
  }>;
  url: string;
}) {
  const { location, locationType, shops, url } = params;
  const origin = getSiteOrigin();
  const resolvedUrl = resolveSchemaUrl(url);

  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': resolvedUrl,
    name: `Motorcycle Rental Shops in ${location}`,
    description: `Find and compare motorcycle rental shops in ${location}. Browse ${shops.length} rental businesses offering bikes, scooters, and motorcycle rentals.`,
    url: resolvedUrl,
    mainEntity: {
      '@type': 'ItemList',
      name: `Motorcycle Rental Shops in ${location}`,
      description: `Complete list of motorcycle rental businesses in ${location}`,
      numberOfItems: shops.length,
      itemListElement: shops.map((shop, index) => {
        const shopPath =
          shop.cities?.provinces?.countries?.name && shop.cities?.name
            ? `/shop/${shop.cities.provinces.countries.name.toLowerCase().replace(/\s+/g, '-')}/${shop.cities.name.toLowerCase().replace(/\s+/g, '-')}/${shop.slug}`
            : `/shop/${shop.slug}`;
        const shopUrl = `${origin}${shopPath}`;

        return {
          '@type': 'ListItem',
          position: index + 1,
          item: {
            '@type': 'LocalBusiness',
            '@id': shopUrl,
            name: shop.provider_name,
            url: shopUrl,
            telephone: shop.phone || undefined,
            sameAs: shop.website ? [shop.website] : undefined,
            address: {
              '@type': 'PostalAddress',
              streetAddress: shop.full_address || undefined,
              addressLocality: shop.cities?.name,
              addressRegion: shop.cities?.provinces?.name,
              addressCountry: shop.cities?.provinces?.countries?.name,
            },
            serviceType: 'Motorcycle Rental',
            areaServed: {
              '@type': locationType === 'city' ? 'City' : 'Country',
              name: locationType === 'city' ? shop.cities?.name : shop.cities?.provinces?.countries?.name,
            },
          },
        };
      }),
    },
  };
}

// Breadcrumb schema
export function generateBreadcrumbSchema(breadcrumbs: { name: string; url: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: breadcrumbs.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      item: resolveSchemaUrl(crumb.url),
    })),
  };
}

// FAQ schema sourced directly from visible on-page FAQs
export function generateFAQSchema(faqs: { question: string; answer: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs
      .filter((faq) => faq.question.trim().length > 0 && faq.answer.trim().length > 0)
      .map((faq) => ({
        '@type': 'Question',
        name: faq.question.trim(),
        acceptedAnswer: {
          '@type': 'Answer',
          text: faq.answer.trim(),
        },
      })),
  };
}

// How-to schema for guides
export function generateHowToSchema(guide: {
  name: string;
  description: string;
  steps: { name: string; text: string }[];
  image?: string;
  totalTime?: string;
}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: guide.name,
    description: guide.description,
    image: guide.image ? `${SITE_CONFIG.url}${guide.image}` : undefined,
    totalTime: guide.totalTime,
    step: guide.steps.map((step, index) => ({
      '@type': 'HowToStep',
      position: index + 1,
      name: step.name,
      text: step.text,
    })),
  };
}

// Enhanced Vehicle schema for motorcycles
export function generateVehicleSchema(
  motorcycle: MotorcycleYearRangeInput & {
    id: string;
    model?: string;
    brand?: string;
    engineSize?: number;
    fuelType?: string;
    transmission?: string;
    category?: string;
    description?: string;
    image?: string;
    features?: string[];
    specifications?: Record<string, any>;
  }
) {
  const { id, model, brand, engineSize, fuelType, transmission, category, description, image, features, specifications } = motorcycle;
  
  const formattedYear = formatMotorcycleYear(motorcycle);
  const vehicleName = `${formattedYear || ''} ${brand || ''} ${model || ''}`.trim();
  
  return {
    '@context': 'https://schema.org',
    '@type': 'Vehicle',
    '@id': `${SITE_CONFIG.url}/motorcycle/${id}`,
    name: vehicleName,
    description: description || `${vehicleName} motorcycle rental`,
    manufacturer: brand ? {
      '@type': 'Organization',
      name: brand,
    } : undefined,
    ...(brand ? {
      brand: {
        '@type': 'Brand',
        name: brand,
      },
    } : {}),
    model,
    vehicleModelDate: formattedYear || undefined,
    vehicleConfiguration: category,
    vehicleEngine: engineSize ? {
      '@type': 'EngineSpecification',
      engineDisplacement: `${engineSize}cc`,
      fuelType: fuelType || 'Gasoline',
    } : undefined,
    vehicleTransmission: transmission,
    image: image ? `${SITE_CONFIG.url}${image}` : undefined,
    additionalProperty: [
      ...(features || []).map(feature => ({
        '@type': 'PropertyValue',
        name: 'Feature',
        value: feature,
      })),
      ...(specifications ? Object.entries(specifications).map(([key, value]) => ({
        '@type': 'PropertyValue',
        name: key,
        value: value?.toString(),
      })) : []),
    ].filter(Boolean),
  };
}

const SCHEMA_UNIT_CODE_MAP: Record<DurationUnit, { unitCode: 'HUR' | 'DAY' | 'MON'; unitText: string }> = {
  hour: { unitCode: 'HUR', unitText: 'hours' },
  day: { unitCode: 'DAY', unitText: 'days' },
  calendar_month: { unitCode: 'MON', unitText: 'months' },
};

export function generateOfferPricingSchema(rentalOffers: NormalizedRentalOffer[]) {
  return rentalOffers.map((offer) => {
    const unitMeta = SCHEMA_UNIT_CODE_MAP[offer.durationUnit];
    const refQtyValue = offer.billingBasis === 'package_total' ? offer.minDuration : 1;
    const effectiveMinInOfferUnit =
      offer.minCommitment && offer.minCommitment.unit === offer.durationUnit
        ? Math.max(offer.minDuration, offer.minCommitment.value)
        : offer.minDuration;
    const boundedMinValue =
      offer.maxDuration !== null && effectiveMinInOfferUnit > offer.maxDuration
        ? offer.minDuration
        : effectiveMinInOfferUnit;

    const calendarLabel = offer.calendarEligibility
      ? formatCalendarEligibilityLabel(offer.calendarEligibility)
      : null;
    const billingSummary = `${offer.isFrom ? 'From ' : ''}${offer.amount} ${offer.currency} ${formatOfferBillingUnitPhrase(offer)}${
      calendarLabel ? `, ${calendarLabel}` : ''
    }`;
    const name = offer.supplierLabel
      ? offer.isFrom
        ? `From — ${offer.supplierLabel}`
        : offer.supplierLabel
      : billingSummary;

    const detailClauses: string[] = [];
    if (offer.supplierLabel) {
      detailClauses.push(billingSummary);
    } else if (calendarLabel) {
      detailClauses.push(`Eligible: ${calendarLabel}`);
    }
    if (offer.calendarEligibility) {
      detailClauses.push(formatOverlapPolicyLabel(offer.overlapPolicy ?? 'unknown'));
    }
    if (typeof offer.dailyEquivalent === 'number') {
      detailClauses.push(`${offer.dailyEquivalent} ${offer.currency}/day daily equivalent`);
    }
    if (offer.minCommitment) {
      detailClauses.push(
        `Min. commitment: ${offer.minCommitment.value} ${formatDurationUnitLabel(
          offer.minCommitment.unit,
          offer.minCommitment.value
        )}`
      );
    }
    if (offer.billingIncrement) {
      detailClauses.push(formatBillingIncrementPhrase(offer.billingIncrement));
    }
    for (const ext of offer.extensions || []) {
      detailClauses.push(
        `+ ${ext.isFrom ? 'From ' : ''}${ext.amount} ${ext.currency} ${formatExtensionBillingPhrase(ext)}${
          ext.supplierLabel ? ` (${ext.supplierLabel})` : ''
        }`
      );
    }

    return {
      '@type': 'UnitPriceSpecification',
      name,
      ...(detailClauses.length > 0 ? { description: detailClauses.join('; ') } : {}),
      price: offer.amount.toString(),
      priceCurrency: offer.currency || 'USD',
      referenceQuantity: {
        '@type': 'QuantitativeValue',
        value: refQtyValue,
        unitCode: unitMeta.unitCode,
        unitText: unitMeta.unitText,
      },
      eligibleQuantity: {
        '@type': 'QuantitativeValue',
        minValue: boundedMinValue,
        ...(offer.maxDuration !== null ? { maxValue: offer.maxDuration } : {}),
        unitCode: unitMeta.unitCode,
        unitText: unitMeta.unitText,
      },
    };
  });
}

// Multi-tier pricing schema
export function generatePricingSchema(rentalRates: Array<{
  rateText?: string;
  minDays: number;
  maxDays?: number;
  ratePerDay?: number;
  currency?: string;
}>) {
  return rentalRates.map((rate, index) => ({
    '@type': 'PriceSpecification',
    name: rate.rateText || `${rate.minDays}-${rate.maxDays || '+'} day rental`,
    price: rate.ratePerDay?.toString(),
    priceCurrency: rate.currency || 'USD',
    eligibleQuantity: {
      '@type': 'QuantitativeValue',
      minValue: rate.minDays,
      maxValue: rate.maxDays || 999,
      unitCode: 'DAY',
      unitText: 'days',
    },
    validFrom: new Date().toISOString(),
  }));
}

// Insurance product schema
export function generateInsuranceSchema(insuranceDetails: Array<{
  typeName: string;
  isIncluded: boolean;
  costPerDay?: number;
  currency?: string;
  deductible?: number;
  deductibleCurrency?: string;
  notes?: string;
}>) {
  return insuranceDetails.map(insurance => ({
    '@context': 'https://schema.org',
    '@type': 'InsurancePolicy',
    name: insurance.typeName,
    description: insurance.notes || `${insurance.typeName} motorcycle insurance`,
    provider: {
      '@type': 'Organization',
      name: SITE_CONFIG.name,
    },
    offers: {
      '@type': 'Offer',
      price: insurance.isIncluded ? '0' : insurance.costPerDay?.toString(),
      priceCurrency: insurance.currency || 'USD',
      description: insurance.isIncluded ? 'Included in rental' : 'Optional coverage',
    },
    deductible: insurance.deductible ? {
      '@type': 'MonetaryAmount',
      value: insurance.deductible,
      currency: insurance.deductibleCurrency || insurance.currency || 'USD',
    } : undefined,
  }));
}

// Tour/Activity schema (TouristTrip JSON-LD — never invents descriptions or unpriced Offers)
export function generateTourSchema(
  tours: PublicShopTour[],
  context: {
    shopName: string;
    shopUrl: string;
  }
) {
  const origin = getSiteOrigin();
  const normalizedShopPath = context.shopUrl.startsWith('/')
    ? context.shopUrl
    : `/${context.shopUrl}`;
  const fullShopUrl = `${origin}${normalizedShopPath}`;

  return tours.map((tour) => {
    const trimmedSummary = tour.summary?.trim();
    const durationIso =
      tour.duration_days != null && tour.duration_days > 0
        ? `P${tour.duration_days}D`
        : tour.duration_hours != null && tour.duration_hours > 0
          ? `PT${tour.duration_hours}H`
          : undefined;

    const priceDisplay = selectCardDisplayPrice(tour.tour_prices, tour.price_note);
    const offerUrl =
      tour.booking_mode === 'outbound_link' && tour.booking_url
        ? tour.booking_url
        : `${fullShopUrl}#tours`;

    const schema: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'TouristTrip',
      name: tour.name,
      ...(trimmedSummary ? { description: trimmedSummary } : {}),
      ...(durationIso ? { duration: durationIso } : {}),
      ...(tour.distance_km != null ? { distance: `${tour.distance_km} km` } : {}),
      ...(priceDisplay.kind === 'priced'
        ? {
            offers: {
              '@type': 'Offer',
              price: priceDisplay.amount.toString(),
              priceCurrency: priceDisplay.currency,
              url: offerUrl,
            },
          }
        : {}),
      provider: {
        '@type': 'LocalBusiness',
        name: context.shopName,
        url: fullShopUrl,
      },
    };

    return schema;
  });
}

// Service schema with conditions and inclusions
export function generateRentalServiceSchema(serviceData: {
  shopId: string;
  shopName: string;
  rentalConditions?: Record<string, any>;
  rentalInclusions?: string[];
  serviceLocations?: string[];
  requiredDocuments?: string[];
}) {
  const { shopId, shopName, rentalConditions, rentalInclusions, serviceLocations, requiredDocuments } = serviceData;
  
  return {
    '@context': 'https://schema.org',
    '@type': 'Service',
    '@id': `${SITE_CONFIG.url}/shop/${shopId}#rental-service`,
    name: 'Motorcycle Rental Service',
    description: `Professional motorcycle rental services by ${shopName}`,
    provider: {
      '@type': 'Organization',
      name: shopName,
      '@id': `${SITE_CONFIG.url}/shop/${shopId}`,
    },
    serviceType: 'Vehicle Rental',
    areaServed: serviceLocations?.map(location => ({
      '@type': 'Place',
      name: location,
    })),
    termsOfService: rentalConditions ? Object.entries(rentalConditions).map(([key, value]) => 
      `${key}: ${value}`
    ).join('; ') : undefined,
    additionalProperty: [
      ...(rentalInclusions || []).map(inclusion => ({
        '@type': 'PropertyValue',
        name: 'Included',
        value: inclusion,
      })),
      ...(requiredDocuments || []).map(doc => ({
        '@type': 'PropertyValue',
        name: 'Required Document',
        value: doc,
      })),
    ].filter(Boolean),
  };
}

// Enhanced motorcycle schema combining all elements
export function generateEnhancedMotorcycleSchema(
  motorcycle: MotorcycleYearRangeInput & {
    id: string;
    model?: string;
    brand?: string;
    engineSize?: number;
    category?: string;
    description?: string;
    image?: string;
    features?: string[];
    rentalOffers?: NormalizedRentalOffer[];
    rentalRates?: Array<{
      rateText?: string;
      minDays: number;
      maxDays?: number;
      ratePerDay?: number;
      currency?: string;
    }>;
    insuranceDetails?: Array<{
      typeName: string;
      isIncluded: boolean;
      costPerDay?: number;
      currency?: string;
      deductible?: number;
      notes?: string;
    }>;
    specifications?: Record<string, any>;
    availability?: boolean;
  }
) {
  const baseVehicleSchema = generateVehicleSchema(motorcycle);
  const normalizedOffers = hydrateRentalOffersFromRows(motorcycle.rentalOffers as any);
  const pricingSchemas =
    normalizedOffers.length > 0
      ? generateOfferPricingSchema(normalizedOffers)
      : motorcycle.rentalRates
        ? generatePricingSchema(motorcycle.rentalRates)
        : [];
  
  // Only include offers if there are actual rental rates with prices
  const hasValidPricing = pricingSchemas.length > 0 && pricingSchemas.some(rate => rate.price);
  
  return {
    ...baseVehicleSchema,
    '@type': 'Vehicle',
    // Only include offers object if pricing is available
    ...(hasValidPricing ? {
      offers: {
        '@type': 'Offer',
        name: `${baseVehicleSchema.name} Rental`,
        description: `Rent ${baseVehicleSchema.name} from trusted providers`,
        availability: motorcycle.availability ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
        priceSpecification: pricingSchemas,
        seller: {
          '@type': 'Organization',
          name: SITE_CONFIG.name,
        },
      },
    } : {}),
    // Include insurance as additional services if available
    ...(motorcycle.insuranceDetails && motorcycle.insuranceDetails.length > 0 ? {
      additionalService: generateInsuranceSchema(motorcycle.insuranceDetails),
    } : {}),
  };
}

export function generateShopMotorcycleSchemas(shop: {
  provider_name: string;
  motorcycle_rentals?: any[] | null;
}) {
  if (!Array.isArray(shop.motorcycle_rentals)) return [];

  return shop.motorcycle_rentals
    .filter((m) => Boolean(m) && m.availability_status !== 'unavailable')
    .map((motorcycle) => {
      const resolvedOffers = resolveMotorcycleRentalOffers(motorcycle);

      return generateEnhancedMotorcycleSchema({
        id: motorcycle.id,
        model: motorcycle.model || undefined,
        brand: motorcycle.brands?.name || undefined,
        year: motorcycle.year || undefined,
        year_to: motorcycle.year_to || undefined,
        category: motorcycle.categories?.name || undefined,
        description: `${motorcycle.brands?.name || ''} ${motorcycle.model || ''} motorcycle rental at ${shop.provider_name}`.trim(),
        engineSize: motorcycle.engine_capacity_cc || undefined,
        availability: motorcycle.availability_status !== 'unavailable',
        rentalOffers: resolvedOffers,
        specifications:
          motorcycle.specifications_details && typeof motorcycle.specifications_details === 'object'
            ? motorcycle.specifications_details
            : undefined,
      });
    });
}

// Generic schema component for easy embedding
export function StructuredData({ schema }: { schema: object }): React.JSX.Element {
  return React.createElement('script', {
    type: 'application/ld+json',
    dangerouslySetInnerHTML: {
      __html: JSON.stringify(schema),
    },
  });
}

// Browse page schema for country listings
export function generateBrowsePageSchema(countries: Array<{
  country: {
    code: string;
    name: string;
  };
  provinces: Record<string, {
    cities: Array<{
      id: string;
      name: string;
    }>
  }>
}>) {
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: 'Browse Motorcycle Rentals by Location',
    description: 'Explore motorcycle rental shops by country and city. Find the best rental locations worldwide.',
    url: `${SITE_CONFIG.url}/browse`,
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: countries.map((c, index) => {
        const countryUrlName = c.country.name.toLowerCase().replace(/\s+/g, '-');
        const cities = Object.values(c.provinces).flatMap(p => p.cities);

        return {
          '@type': 'ListItem',
          position: index + 1,
          item: {
            '@type': 'Country',
            name: c.country.name,
            url: `${SITE_CONFIG.url}/${countryUrlName}`,
            containsPlace: cities.map(city => ({
              '@type': 'City',
              name: city.name,
              url: `${SITE_CONFIG.url}/${countryUrlName}/${city.name.toLowerCase().replace(/\s+/g, '-')}`,
            })),
          },
        }
      }),
    },
        breadcrumb: {
            '@type': 'BreadcrumbList',
            itemListElement: [
                {
                    '@type': 'ListItem',
                    position: 1,
                    name: 'Home',
                    item: SITE_CONFIG.url,
                },
                {
                    '@type': 'ListItem',
                    position: 2,
                    name: 'Browse Locations',
                    item: `${SITE_CONFIG.url}/browse`,
                }
            ]
        }
  };
}

// Editorial shop review article schema (Article without star rating)
export function generateShopReviewArticleSchema(review: {
  slug: string;
  title: string;
  verdict?: string | null;
  authorName?: string | null;
  publishedAt?: string | null;
  updatedAt?: string | null;
  coverImageUrl?: string | null;
  shop?: {
    name: string;
    url: string;
    city?: string | null;
    country?: string | null;
  } | null;
}) {
  const url = `${SITE_CONFIG.url}/reviews/${review.slug}`;
  const authorName = review.authorName?.trim() || SITE_CONFIG.name;

  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: review.title,
    ...(review.verdict ? { description: review.verdict } : {}),
    url,
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': url,
    },
    ...(review.coverImageUrl ? { image: [review.coverImageUrl] } : {}),
    ...(review.publishedAt ? { datePublished: review.publishedAt } : {}),
    ...(review.updatedAt || review.publishedAt
      ? { dateModified: review.updatedAt || review.publishedAt }
      : {}),
    author: {
      '@type': review.authorName?.trim() ? 'Person' : 'Organization',
      name: authorName,
    },
    publisher: {
      '@type': 'Organization',
      name: SITE_CONFIG.name,
      url: SITE_CONFIG.url,
    },
    ...(review.shop
      ? {
          about: {
            '@type': 'LocalBusiness',
            name: review.shop.name,
            url: `${SITE_CONFIG.url}${review.shop.url}`,
            ...(review.shop.city || review.shop.country
              ? {
                  address: {
                    '@type': 'PostalAddress',
                    ...(review.shop.city ? { addressLocality: review.shop.city } : {}),
                    ...(review.shop.country ? { addressCountry: review.shop.country } : {}),
                  },
                }
              : {}),
          },
        }
      : {}),
  };
}
