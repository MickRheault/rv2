// SEO configuration and utilities for Global Moto Rentals
import { Metadata } from 'next';
import { formatMotorcycleYear, type MotorcycleYearRangeInput } from '@/lib/utils';
import {
  formatCalendarEligibilityLabel,
  formatOfferBillingUnitPhrase,
  hydrateRentalOffersFromRows,
  type OfferCalendarEligibility,
  type OfferDurationTerms,
} from '@/lib/rental-offers';
import type { ShopType } from '@/lib/tours';

export const MAX_SEO_TITLE_LENGTH = 60;
export const MAX_SEO_DESCRIPTION_LENGTH = 155;

export interface SEOConfig {
  title: string;
  description: string;
  keywords?: string[];
  images?: string[];
  url?: string;
  type?: 'website' | 'article';
  locale?: string;
  siteName?: string;
  twitterHandle?: string;
  noIndex?: boolean;
  noFollow?: boolean;
  canonical?: string;
  disableBrandSuffix?: boolean;
}

// Default site configuration
export const SITE_CONFIG = {
  name: 'Global Moto Rentals',
  title: 'Worldwide Motorcycle Rentals | Global Moto Rentals',
  description:
    'Compare motorcycle rentals from trusted local shops worldwide. Browse scooters, adventure, and touring bikes, check rates, and plan your next ride.',
  url: process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000',
  twitterHandle: '@globalmotorentals', // Update with your actual Twitter handle
  locale: 'en_US',
  defaultImage: '/images/og-default.jpg',
  keywords: [
    'motorcycle rental',
    'bike rental',
    'motorcycle hire',
    'travel',
    'adventure',
    'touring bikes',
    'sports bikes',
    'motorcycle vacation',
    'bike sharing',
    'rental marketplace',
  ] as string[],
} as const;

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function stripTrailingSeparators(value: string): string {
  return value.replace(/[\s,;:|\-–—/]+$/g, '').trim();
}

function formatNumber(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
  }).format(amount);
}

/**
 * Truncates text at a word boundary so its length never exceeds maxLength.
 */
export function truncateAtWordBoundary(text: string, maxLength: number): string {
  const normalized = normalizeWhitespace(text);
  if (maxLength <= 0) return '';
  if (normalized.length <= maxLength) return normalized;

  const slice = normalized.slice(0, maxLength + 1);
  const lastSpace = slice.lastIndexOf(' ');

  if (lastSpace > 0) {
    const candidate = stripTrailingSeparators(slice.slice(0, lastSpace));
    if (candidate.length > 0) {
      return candidate;
    }
  }

  return stripTrailingSeparators(normalized.slice(0, maxLength)) || normalized.slice(0, maxLength);
}

/**
 * Formats an SEO title to <= maxLength (default 60 chars).
 * Appends ` | Global Moto Rentals` when the combined string fits within maxLength;
 * otherwise drops the brand suffix rather than abbreviating it, and truncates at a word boundary if needed.
 */
export function formatSEOTitle(
  title: string,
  maxLength = MAX_SEO_TITLE_LENGTH,
  options?: { disableBrandSuffix?: boolean }
): string {
  const normalized = normalizeWhitespace(title);
  if (!normalized) return SITE_CONFIG.name;

  const brandSuffix = ` | ${SITE_CONFIG.name}`;
  const alreadyHasBrand = normalized.includes(SITE_CONFIG.name);

  if (alreadyHasBrand) {
    if (normalized.length <= maxLength) return normalized;
    const withoutSuffix = normalized.endsWith(brandSuffix)
      ? normalized.slice(0, -brandSuffix.length).trim()
      : normalized;
    return truncateAtWordBoundary(withoutSuffix, maxLength);
  }

  if (!options?.disableBrandSuffix) {
    const withBrand = `${normalized}${brandSuffix}`;
    if (withBrand.length <= maxLength) {
      return withBrand;
    }
  }

  return truncateAtWordBoundary(normalized, maxLength);
}

/**
 * Formats a meta description to <= maxLength (default 155 chars) without mid-word cuts.
 */
export function formatSEODescription(
  description: string,
  maxLength = MAX_SEO_DESCRIPTION_LENGTH
): string {
  const normalized = normalizeWhitespace(description);
  if (!normalized || normalized.length <= maxLength) return normalized;

  // Prefer ending at a complete sentence if one lands close to the target length
  const sentenceFloor = Math.min(110, Math.floor(maxLength * 0.7));
  const candidateSlice = normalized.slice(0, maxLength);
  const lastSentenceEnd = Math.max(
    candidateSlice.lastIndexOf('. '),
    candidateSlice.lastIndexOf('! '),
    candidateSlice.lastIndexOf('? ')
  );
  if (lastSentenceEnd >= sentenceFloor) {
    return candidateSlice.slice(0, lastSentenceEnd + 1).trim();
  }

  const ellipsis = '...';
  if (maxLength <= ellipsis.length) {
    return normalized.slice(0, maxLength);
  }

  const truncated = truncateAtWordBoundary(normalized, maxLength - ellipsis.length).replace(/\.+$/, '');
  return `${truncated}${ellipsis}`;
}

function resolvePageUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  const baseUrl = SITE_CONFIG.url.replace(/\/+$/, '');
  if (trimmed === '/') {
    return baseUrl;
  }

  return `${baseUrl}${trimmed.startsWith('/') ? trimmed : `/${trimmed}`}`;
}

// Generate complete metadata for a page
export function generateMetadata(config: SEOConfig): Metadata {
  const {
    title,
    description,
    keywords = SITE_CONFIG.keywords,
    images = [SITE_CONFIG.defaultImage],
    url,
    type = 'website' as 'website' | 'article',
    locale = SITE_CONFIG.locale,
    noIndex = false,
    noFollow = false,
    canonical,
    disableBrandSuffix = false,
  } = config;

  const fullTitle = formatSEOTitle(title, MAX_SEO_TITLE_LENGTH, { disableBrandSuffix });
  const formattedDescription = formatSEODescription(description, MAX_SEO_DESCRIPTION_LENGTH);
  const baseUrl = SITE_CONFIG.url.replace(/\/+$/, '');
  const resolvedUrl = resolvePageUrl(url);
  const resolvedCanonical = canonical ? resolvePageUrl(canonical) : resolvedUrl;
  const imageUrls = images.map((img) =>
    img.startsWith('http') ? img : `${baseUrl}${img.startsWith('/') ? img : `/${img}`}`
  );

  return {
    title: fullTitle,
    description: formattedDescription,
    keywords: keywords.join(', '),
    authors: [{ name: SITE_CONFIG.name }],
    creator: SITE_CONFIG.name,
    publisher: SITE_CONFIG.name,
    formatDetection: {
      email: false,
      address: false,
      telephone: false,
    },
    metadataBase: new URL(baseUrl),
    ...(resolvedCanonical
      ? {
          alternates: {
            canonical: resolvedCanonical,
          },
        }
      : {}),
    openGraph: {
      title: fullTitle,
      description: formattedDescription,
      ...(resolvedUrl ? { url: resolvedUrl } : {}),
      siteName: SITE_CONFIG.name,
      images: imageUrls.map((imageUrl) => ({
        url: imageUrl,
        width: 1200,
        height: 630,
        alt: fullTitle,
      })),
      locale,
      type,
    },
    twitter: {
      card: 'summary_large_image',
      title: fullTitle,
      description: formattedDescription,
      creator: SITE_CONFIG.twitterHandle,
      images: imageUrls,
    },
    robots: {
      index: !noIndex,
      follow: !noFollow,
      googleBot: {
        index: !noIndex,
        follow: !noFollow,
        'max-video-preview': -1,
        'max-image-preview': 'large',
        'max-snippet': -1,
      },
    },
    verification: {
      // Add your verification codes here when available
      // google: 'your-google-verification-code',
      // yandex: 'your-yandex-verification-code',
      // bing: 'your-bing-verification-code',
    },
  };
}

// Predefined page configurations
export const PAGE_CONFIGS = {
  home: {
    url: '/',
    title: 'Worldwide Motorcycle Rentals',
    description:
      'Compare motorcycle rentals from trusted local shops worldwide. Browse scooters, adventure, and touring bikes, check rates, and plan your next ride.',
    keywords: [
      'motorcycle rental',
      'bike rental worldwide',
      'motorcycle hire',
      'rental comparison',
      'travel motorcycles',
      'adventure bikes',
      'touring motorcycles',
      'city bikes',
      'scooter rental',
    ] as string[],
  },
  search: {
    url: '/search',
    noIndex: true,
    title: 'Search Motorcycle Rentals',
    description:
      'Search and filter motorcycle rentals by city, brand, category, engine size, and daily price to find the right bike from trusted local rental shops.',
    keywords: [
      'search motorcycles',
      'find bike rental',
      'motorcycle search',
      'rental filter',
      'compare bikes',
      'local rentals',
    ] as string[],
  },
  browse: {
    url: '/browse',
    title: 'Browse Motorcycle Rentals by Location',
    description:
      'Explore motorcycle rental shops by country and city worldwide. Compare local providers, check available bikes, and find the right rental destination.',
    keywords: [
      'browse motorcycle rentals',
      'motorcycle rental locations',
      'rental shops by country',
      'rental shops by city',
      'bike rental directory',
    ] as string[],
  },
  about: {
    url: '/about',
    title: 'About Global Moto Rentals',
    description:
      'Learn about Global Moto Rentals, the global directory connecting riders with trusted motorcycle rental shops, transparent rates, and local bike fleets.',
    keywords: [
      'about global moto rentals',
      'motorcycle platform',
      'rental marketplace',
      'travel platform',
      'motorcycle community',
    ] as string[],
  },
  contact: {
    url: '/contact',
    title: 'Contact Support & Partnerships',
    description:
      'Get in touch with the Global Moto Rentals team for motorcycle rental listing questions, rider support, data corrections, or rental shop partnerships.',
    keywords: [
      'contact global moto rentals',
      'customer support',
      'help center',
      'rental support',
      'partnership',
    ] as string[],
  },
  cookies: {
    url: '/cookies',
    title: 'Cookie Policy',
    description:
      'Read the Global Moto Rentals cookie policy to learn how we use functional, analytics, and optional cookies and how you can manage your preferences.',
    keywords: [
      'cookie policy',
      'cookie preferences',
      'analytics cookies',
      'privacy controls',
    ] as string[],
  },
  favorites: {
    url: '/favorites',
    noIndex: true,
    title: 'Saved Favorites',
    description:
      'View and manage your saved favorite motorcycles and rental shops on Global Moto Rentals so you can compare models and rates for your upcoming trip.',
    keywords: [
      'saved motorcycles',
      'favorite rental shops',
      'motorcycle shortlist',
    ] as string[],
  },
  help: {
    url: '/help',
    title: 'Motorcycle Rental Help Center',
    description:
      'Find answers to common questions about motorcycle rentals, licensing requirements, deposits, insurance, and how to compare shops on Global Moto Rentals.',
    keywords: [
      'help center',
      'rental guide',
      'motorcycle tips',
      'booking help',
      'safety guide',
      'insurance info',
    ] as string[],
  },
  safety: {
    url: '/safety',
    title: 'Motorcycle Rental Safety Guide',
    description:
      'Essential motorcycle safety tips, helmet and riding gear advice, and pre-ride inspection checklists to help rental riders stay safe on every journey.',
    keywords: [
      'motorcycle safety',
      'riding tips',
      'safety gear',
      'helmet guide',
      'safe riding',
      'motorcycle protection',
    ] as string[],
  },
  privacy: {
    url: '/privacy',
    title: 'Privacy Policy',
    description:
      'Read how Global Moto Rentals collects, protects, and uses your data, including analytics consent controls, cookie preferences, and your privacy rights.',
    keywords: [
      'privacy policy',
      'data protection',
      'user privacy',
      'cookie policy',
      'data rights',
    ] as string[],
  },
  terms: {
    url: '/terms',
    title: 'Terms of Service',
    description:
      'Review the Global Moto Rentals terms of service covering platform usage, aggregated rental listing accuracy, user responsibilities, and service terms.',
    keywords: [
      'terms of service',
      'usage terms',
      'booking terms',
      'user agreement',
      'service conditions',
    ] as string[],
  },
  motorcycleHub: {
    url: '/motorcycle',
    title: 'Motorcycle Rentals by City & Model',
    description:
      'Browse all available rental motorcycle models organized by country and city. Compare local shops offering your preferred bike model across destinations.',
    keywords: [
      'motorcycle models for rent',
      'motorcycle rentals by city',
      'bike rental catalog',
      'compare motorcycle models',
    ] as string[],
  },
  aiChat: {
    url: '/ai-chat',
    title: 'AI Motorcycle Rental Assistant',
    description:
      'Ask our AI motorcycle rental assistant to compare shops, models, daily rates, and rental conditions across cities to quickly plan your next ride.',
    keywords: [
      'ai motorcycle rental assistant',
      'motorcycle rental search ai',
      'compare rental shops',
    ] as string[],
  },
} as const;

export interface DailyPriceRange {
  minPrice: number;
  maxPrice: number;
  currency: string;
}

/**
 * Extracts a genuine daily price range from motorcycle listings without fabricating
 * daily conversions from monthly, hourly, or package-only offers.
 */
export function extractDailyPriceRange(
  motorcycles: Array<{
    availability_status?: string | null;
    rental_rate_per_day?: number | null;
    rental_rate_currency?: string | null;
    rental_offers?: unknown;
  }>
): DailyPriceRange | null {
  const byCurrency = new Map<string, number[]>();

  for (const bike of motorcycles) {
    const status = typeof bike.availability_status === 'string'
      ? bike.availability_status.trim().toLowerCase()
      : null;
    if (status && status !== 'available') {
      continue;
    }

    const hydratedOffers = Array.isArray(bike.rental_offers)
      ? hydrateRentalOffersFromRows(bike.rental_offers as any[])
      : [];

    if (hydratedOffers.length > 0) {
      const dailyByCurrency = new Map<string, number>();
      for (const offer of hydratedOffers) {
        if (
          offer.offerType === 'daily' &&
          offer.billingBasis === 'per_day' &&
          typeof offer.amount === 'number' &&
          Number.isFinite(offer.amount) &&
          offer.amount > 0 &&
          typeof offer.currency === 'string' &&
          offer.currency.trim().length > 0
        ) {
          const code = offer.currency.trim().toUpperCase();
          const currentMin = dailyByCurrency.get(code);
          if (currentMin === undefined || offer.amount < currentMin) {
            dailyByCurrency.set(code, offer.amount);
          }
        }
      }

      for (const [code, amount] of dailyByCurrency.entries()) {
        const list = byCurrency.get(code) ?? [];
        list.push(amount);
        byCurrency.set(code, list);
      }
      continue;
    }

    if (
      typeof bike.rental_rate_per_day === 'number' &&
      Number.isFinite(bike.rental_rate_per_day) &&
      bike.rental_rate_per_day > 0 &&
      typeof bike.rental_rate_currency === 'string' &&
      bike.rental_rate_currency.trim().length > 0
    ) {
      const code = bike.rental_rate_currency.trim().toUpperCase();
      const list = byCurrency.get(code) ?? [];
      list.push(bike.rental_rate_per_day);
      byCurrency.set(code, list);
    }
  }

  let dominantCurrency: string | null = null;
  let dominantPrices: number[] = [];

  for (const [currency, prices] of byCurrency.entries()) {
    if (prices.length > dominantPrices.length) {
      dominantCurrency = currency;
      dominantPrices = prices;
    }
  }

  if (!dominantCurrency || dominantPrices.length === 0) {
    return null;
  }

  return {
    minPrice: Math.min(...dominantPrices),
    maxPrice: Math.max(...dominantPrices),
    currency: dominantCurrency,
  };
}

/**
 * Generate SEO metadata config for city listing pages.
 * Title cascade (max 60 chars, no GMR abbreviation):
 * 1. Motorcycle Rental {City}, {Country} | Global Moto Rentals
 * 2. Motorcycle Rental {City}, {Country}
 * 3. Motorcycle Rental {City}
 * 4. Word-boundary truncation to <= 60 chars
 */
export function generateCitySEO(params: {
  city: string;
  country: string;
  citySlug: string;
  countrySlug: string;
  shopCount?: number;
  motorcycleCount?: number;
  minPrice?: number;
  maxPrice?: number;
  currency?: string;
}): SEOConfig {
  const city = normalizeWhitespace(params.city);
  const country = normalizeWhitespace(params.country);
  const shopCount = typeof params.shopCount === 'number' && params.shopCount > 0 ? params.shopCount : 0;
  const motorcycleCount =
    typeof params.motorcycleCount === 'number' && params.motorcycleCount > 0 ? params.motorcycleCount : 0;
  const minPrice =
    typeof params.minPrice === 'number' && Number.isFinite(params.minPrice) && params.minPrice > 0
      ? params.minPrice
      : undefined;
  const maxPrice =
    typeof params.maxPrice === 'number' && Number.isFinite(params.maxPrice) && params.maxPrice > 0
      ? params.maxPrice
      : undefined;
  const currency = params.currency?.trim() ? params.currency.trim().toUpperCase() : undefined;

  const cityCountryTitle = `Motorcycle Rental ${city}, ${country}`;
  const fullWithBrand = `${cityCountryTitle} | ${SITE_CONFIG.name}`;
  const cityOnlyTitle = `Motorcycle Rental ${city}`;

  let title: string;
  if (fullWithBrand.length <= MAX_SEO_TITLE_LENGTH) {
    title = fullWithBrand;
  } else if (cityCountryTitle.length <= MAX_SEO_TITLE_LENGTH) {
    title = cityCountryTitle;
  } else if (cityOnlyTitle.length <= MAX_SEO_TITLE_LENGTH) {
    title = cityOnlyTitle;
  } else {
    title = truncateAtWordBoundary(cityOnlyTitle, MAX_SEO_TITLE_LENGTH);
  }

  const shopWord = shopCount === 1 ? 'shop' : 'shops';
  const bikeWord = motorcycleCount === 1 ? 'bike' : 'bikes';

  let description: string;
  if (shopCount > 0 && motorcycleCount > 0) {
    if (minPrice !== undefined && currency) {
      const hasRange = maxPrice !== undefined && maxPrice > minPrice;
      const rangeClause = hasRange
        ? ` from ${currency} ${formatNumber(minPrice)}–${formatNumber(maxPrice)}/day`
        : ` from ${currency} ${formatNumber(minPrice)}/day`;
      const withRange = `Compare ${shopCount} motorcycle rental ${shopWord} and ${motorcycleCount} ${bikeWord} in ${city}, ${country}${rangeClause}. Check daily rates and contact local shops directly.`;
      if (withRange.length <= MAX_SEO_DESCRIPTION_LENGTH) {
        description = withRange;
      } else {
        description = `Compare ${shopCount} motorcycle rental ${shopWord} and ${motorcycleCount} ${bikeWord} in ${city}, ${country} from ${currency} ${formatNumber(minPrice)}/day. Check daily rates and contact shops directly.`;
      }
    } else {
      description = `Compare ${shopCount} motorcycle rental ${shopWord} and ${motorcycleCount} ${bikeWord} in ${city}, ${country}. Browse models, compare rates, and contact local shops directly.`;
    }
  } else if (shopCount > 0) {
    description = `Compare ${shopCount} motorcycle rental ${shopWord} in ${city}, ${country}. Check bike listings, rental conditions, and contact local shops directly.`;
  } else {
    description = `Find and compare motorcycle rental shops in ${city}, ${country}. Browse scooters and touring bikes, check rates and conditions, and contact shops directly.`;
  }

  return {
    title,
    disableBrandSuffix: true,
    description: formatSEODescription(description, MAX_SEO_DESCRIPTION_LENGTH),
    keywords: ['motorcycle rental', city, country, 'bike rental', 'scooter rental'],
    url: `/${params.countrySlug}/${params.citySlug}`,
  };
}

/**
 * Generate SEO metadata config for country listing pages.
 */
export function generateCountrySEO(params: {
  country: string;
  countrySlug: string;
  shopCount?: number;
  cityCount?: number;
}): SEOConfig {
  const country = normalizeWhitespace(params.country);
  const shopCount = typeof params.shopCount === 'number' && params.shopCount > 0 ? params.shopCount : 0;
  const cityCount = typeof params.cityCount === 'number' && params.cityCount > 0 ? params.cityCount : 0;

  const title = formatSEOTitle(`Motorcycle Rental ${country}`);
  const shopWord = shopCount === 1 ? 'shop' : 'shops';
  const cityWord = cityCount === 1 ? 'city' : 'cities';

  let description: string;
  if (shopCount > 0 && cityCount > 0) {
    description = `Compare ${shopCount} motorcycle rental ${shopWord} across ${cityCount} ${cityWord} in ${country}. Browse bikes, check rates and conditions, and contact shops directly.`;
  } else if (shopCount > 0) {
    description = `Compare ${shopCount} motorcycle rental ${shopWord} in ${country}. Browse available scooters and touring bikes, check rental conditions, and contact shops directly.`;
  } else {
    description = `Find and compare motorcycle rental shops across ${country}. Browse scooters, adventure, and touring bikes, check rates, and contact local shops directly.`;
  }

  return {
    title,
    disableBrandSuffix: true,
    description: formatSEODescription(description, MAX_SEO_DESCRIPTION_LENGTH),
    keywords: ['motorcycle rental', country, 'bike rental', 'scooter rental'],
    url: `/${params.countrySlug}`,
  };
}

/**
 * Generate SEO metadata config for same-model country comparison pages (/motorcycle/[country]/[model]).
 */
export function generateSameModelSEO(params: {
  displayModel: string;
  country: string;
  countrySlug: string;
  modelSlug: string;
  motorcycleCount?: number;
  cityCount?: number;
  cities?: string[];
}): SEOConfig {
  const displayModel = normalizeWhitespace(params.displayModel);
  const country = normalizeWhitespace(params.country);
  const motorcycleCount =
    typeof params.motorcycleCount === 'number' && params.motorcycleCount > 0 ? params.motorcycleCount : 0;
  const cityCount = typeof params.cityCount === 'number' && params.cityCount > 0 ? params.cityCount : 0;

  const baseTitle = `Rent ${displayModel} in ${country}`;
  const fullWithBrand = `${baseTitle} | ${SITE_CONFIG.name}`;
  const compactTitle = `${displayModel} Rental ${country}`;

  let title: string;
  if (fullWithBrand.length <= MAX_SEO_TITLE_LENGTH) {
    title = fullWithBrand;
  } else if (baseTitle.length <= MAX_SEO_TITLE_LENGTH) {
    title = baseTitle;
  } else if (compactTitle.length <= MAX_SEO_TITLE_LENGTH) {
    title = compactTitle;
  } else {
    title = truncateAtWordBoundary(baseTitle, MAX_SEO_TITLE_LENGTH);
  }

  const listingWord = motorcycleCount === 1 ? 'listing' : 'listings';
  const cityWord = cityCount === 1 ? 'city' : 'cities';

  const description =
    motorcycleCount > 0 && cityCount > 0
      ? `Compare ${motorcycleCount} ${displayModel} rental ${listingWord} across ${cityCount} ${cityWord} in ${country}. Check daily rates, shop inclusions, and contact shops directly.`
      : `Find and compare ${displayModel} motorcycle rentals across ${country}. Browse local shops, check daily rates and inclusions, and contact providers directly.`;

  return {
    title,
    disableBrandSuffix: true,
    description: formatSEODescription(description, MAX_SEO_DESCRIPTION_LENGTH),
    keywords: ['rent', displayModel, country, ...(params.cities || [])].filter(Boolean),
    url: `/motorcycle/${params.countrySlug}/${params.modelSlug}`,
  };
}

// Generate dynamic SEO for motorcycles
export function generateMotorcycleSEO(
  motorcycle: MotorcycleYearRangeInput & {
    id: string;
    model?: string;
    brand?: string;
    location?: string;
    pricePerDay?: number;
    currency?: string;
    headlineOffer?: (OfferDurationTerms & {
      amount: number;
      currency: string;
      isFrom?: boolean;
      calendarEligibility?: OfferCalendarEligibility | null;
    }) | null;
    category?: string;
    image?: string;
  }
): SEOConfig {
  const { model, brand, location, pricePerDay, currency, headlineOffer, category, image } = motorcycle;
  const formattedYear = formatMotorcycleYear(motorcycle);

  const bikeName = normalizeWhitespace(`${formattedYear || ''} ${brand || ''} ${model || ''}`) || 'Motorcycle';
  const cleanLocation = location ? normalizeWhitespace(location) : '';
  const locationText = cleanLocation ? ` in ${cleanLocation}` : '';

  // Format price with accurate billing unit when headlineOffer is provided, falling back to legacy pricePerDay
  let priceText = '';
  if (headlineOffer && headlineOffer.amount > 0 && headlineOffer.currency) {
    const formattedAmt = formatNumber(headlineOffer.amount);
    const unitPhrase = formatOfferBillingUnitPhrase(headlineOffer);
    const calendarSuffix = headlineOffer.calendarEligibility
      ? ` (${formatCalendarEligibilityLabel(headlineOffer.calendarEligibility, 'short')})`
      : '';
    const prefix = headlineOffer.isFrom ? 'from' : 'at';
    priceText = ` ${prefix} ${headlineOffer.currency.trim()} ${formattedAmt} ${unitPhrase}${calendarSuffix}`;
  } else if (pricePerDay && currency) {
    priceText = ` from ${currency}${pricePerDay}/day`;
  } else if (pricePerDay) {
    priceText = ` from $${pricePerDay}/day`;
  }

  const withLocationTitle = `${bikeName} Rental${locationText}`;
  const withoutLocationTitle = `${bikeName} Rental`;
  const withBrandTitle = `${withLocationTitle} | ${SITE_CONFIG.name}`;

  let title: string;
  if (withBrandTitle.length <= MAX_SEO_TITLE_LENGTH) {
    title = withBrandTitle;
  } else if (withLocationTitle.length <= MAX_SEO_TITLE_LENGTH) {
    title = withLocationTitle;
  } else if (withoutLocationTitle.length <= MAX_SEO_TITLE_LENGTH) {
    title = withoutLocationTitle;
  } else {
    title = truncateAtWordBoundary(withoutLocationTitle, MAX_SEO_TITLE_LENGTH);
  }

  const categoryPhrase = category ? `${normalizeWhitespace(category)} motorcycle rental` : 'Motorcycle rental';
  const rawDescription = `Rent a ${bikeName}${locationText}${priceText}. ${categoryPhrase} from a local shop on ${SITE_CONFIG.name}. Compare rates and inclusions.`;

  return {
    title,
    disableBrandSuffix: true,
    description: formatSEODescription(rawDescription, MAX_SEO_DESCRIPTION_LENGTH),
    keywords: [
      brand ? `${brand.toLowerCase()} rental` : '',
      model ? `${model.toLowerCase()} hire` : '',
      category ? `${category.toLowerCase()} rental` : '',
      cleanLocation ? `motorcycle rental ${cleanLocation.toLowerCase()}` : '',
      'bike rental',
      'motorcycle hire',
      brand && model ? `${brand.toLowerCase()} ${model.toLowerCase()}` : '',
    ].filter(Boolean) as string[],
    images: image ? [image] : undefined,
    type: 'article',
  };
}

// Generate dynamic SEO for shops
export function generateShopSEO(shop: {
  id: string;
  name?: string;
  location?: string;
  city?: string;
  country?: string;
  description?: string;
  image?: string;
  rating?: number;
  shopType?: ShopType;
  tourCount?: number;
}): SEOConfig {
  const { name, location, city, country, description, image, rating, shopType, tourCount = 0 } = shop;

  const defaultShopLabel =
    shopType === 'tour_operator' ? 'Motorcycle Tour Operator' : 'Motorcycle Rental Shop';
  const shopName = normalizeWhitespace(name || defaultShopLabel);
  const cleanCity = city ? normalizeWhitespace(city) : '';
  const cleanCountry = country ? normalizeWhitespace(country) : '';
  const locationText =
    cleanCity && cleanCountry ? `${cleanCity}, ${cleanCountry}` : normalizeWhitespace(location || '');

  const withFullLocation =
    shopType === 'tour_operator'
      ? locationText
        ? `${shopName} Motorcycle Tours - ${locationText}`
        : `${shopName} Motorcycle Tours`
      : locationText
        ? `${shopName} - ${locationText}`
        : shopName;
  const withCityOnly = cleanCity ? `${shopName} - ${cleanCity}` : shopName;
  const withBrand = `${withFullLocation} | ${SITE_CONFIG.name}`;

  let title: string;
  if (withBrand.length <= MAX_SEO_TITLE_LENGTH) {
    title = withBrand;
  } else if (withFullLocation.length <= MAX_SEO_TITLE_LENGTH) {
    title = withFullLocation;
  } else if (withCityOnly.length <= MAX_SEO_TITLE_LENGTH) {
    title = withCityOnly;
  } else {
    title = truncateAtWordBoundary(shopName, MAX_SEO_TITLE_LENGTH);
  }

  const ratingText = rating ? ` (${rating.toFixed(1)}/5)` : '';
  const locationInText = locationText ? ` in ${locationText}` : '';
  const cleanedDescription = description ? normalizeWhitespace(description) : '';
  const tourWord = tourCount === 1 ? 'tour' : 'tours';

  let fallbackDescription: string;
  if (shopType === 'tour_operator') {
    const countPhrase = tourCount > 0 ? `${tourCount} guided motorcycle ${tourWord}` : 'guided motorcycle tours';
    fallbackDescription = `Explore ${countPhrase} with ${shopName}${locationInText}${ratingText}. Compare tour durations, pricing, and request a booking directly.`;
  } else if (shopType === 'both') {
    const countPhrase = tourCount > 0 ? `${tourCount} guided ${tourWord}` : 'guided tours';
    fallbackDescription = `Rent motorcycles and book ${countPhrase} from ${shopName}${locationInText}${ratingText}. Browse bikes, compare rates and tour options, and contact the shop directly.`;
  } else {
    fallbackDescription = `Rent motorcycles from ${shopName}${locationInText}${ratingText}. Browse available bikes, compare daily rental rates and conditions, and contact the shop directly.`;
  }

  const chosenDescription =
    cleanedDescription.length >= 80 ? cleanedDescription : fallbackDescription;

  const keywords =
    shopType === 'tour_operator'
      ? [
          cleanCity ? `motorcycle tours ${cleanCity.toLowerCase()}` : '',
          cleanCountry ? `guided motorcycle tours ${cleanCountry.toLowerCase()}` : '',
          shopName.toLowerCase(),
          'motorcycle tours',
          'tour operator',
          locationText ? `tours ${locationText.toLowerCase()}` : '',
        ]
      : [
          cleanCity ? `motorcycle rental ${cleanCity.toLowerCase()}` : '',
          cleanCountry ? `bike hire ${cleanCountry.toLowerCase()}` : '',
          shopName.toLowerCase(),
          'rental shop',
          'motorcycle dealer',
          ...(shopType === 'both' ? ['motorcycle tours', 'guided tours'] : []),
          locationText ? `bikes ${locationText.toLowerCase()}` : '',
        ];

  return {
    title,
    disableBrandSuffix: true,
    description: formatSEODescription(chosenDescription, MAX_SEO_DESCRIPTION_LENGTH),
    keywords: keywords.filter(Boolean) as string[],
    images: image ? [image] : undefined,
    type: 'article',
  };
}

// Generate dynamic SEO for search results
export function generateSearchSEO(params: {
  location?: string;
  category?: string;
  brand?: string;
  priceRange?: string;
  resultsCount?: number;
}): SEOConfig {
  const { location, category, brand, resultsCount } = params;

  let title = 'Search Motorcycle Rentals';
  let description =
    'Search and filter motorcycle rentals by city, brand, category, and price to compare bikes from trusted local rental shops.';

  const filters: string[] = [];
  if (category) filters.push(category);
  if (brand) filters.push(brand);
  if (location) filters.push(`in ${location}`);

  if (filters.length > 0) {
    title = `${filters.join(' ')} Rentals`;
    description = `Find ${filters.join(' ').toLowerCase()} motorcycle rentals. Compare daily rates, inclusions, and local shops on ${SITE_CONFIG.name}.`;
  }

  if (resultsCount !== undefined) {
    const optionWord = resultsCount === 1 ? 'option' : 'options';
    description += ` ${resultsCount} ${optionWord} available.`;
  }

  return {
    title: formatSEOTitle(title),
    disableBrandSuffix: true,
    description: formatSEODescription(description, MAX_SEO_DESCRIPTION_LENGTH),
    url: '/search',
    noIndex: true,
    keywords: [
      'motorcycle search',
      'find rentals',
      category?.toLowerCase(),
      brand?.toLowerCase(),
      location?.toLowerCase(),
    ].filter(Boolean) as string[],
  };
}
