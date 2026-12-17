import {
  extractDailyPriceRange,
  formatSEODescription,
  formatSEOTitle,
  generateCitySEO,
  generateCountrySEO,
  generateMetadata,
  generateMotorcycleSEO,
  generateSameModelSEO,
  generateSearchSEO,
  generateShopSEO,
  MAX_SEO_DESCRIPTION_LENGTH,
  MAX_SEO_TITLE_LENGTH,
  PAGE_CONFIGS,
  SITE_CONFIG,
  truncateAtWordBoundary,
} from './config';

describe('SEO config & metadata helpers (#277)', () => {
  describe('truncateAtWordBoundary & formatSEOTitle', () => {
    it('keeps the full Global Moto Rentals suffix when total length is <= 60 chars', () => {
      const title = formatSEOTitle('Motorcycle Rental Bangkok, Thailand');
      expect(title).toBe('Motorcycle Rental Bangkok, Thailand | Global Moto Rentals');
      expect(title.length).toBeLessThanOrEqual(MAX_SEO_TITLE_LENGTH);
    });

    it('drops the brand suffix instead of abbreviating to GMR when adding it exceeds 60 chars', () => {
      const title = formatSEOTitle('Motorcycle Rental Ho Chi Minh City, Vietnam');
      expect(title).toBe('Motorcycle Rental Ho Chi Minh City, Vietnam');
      expect(title).not.toContain('GMR');
      expect(title.length).toBeLessThanOrEqual(MAX_SEO_TITLE_LENGTH);
    });

    it('truncates overly long titles at a word boundary without leaving trailing punctuation', () => {
      const truncated = truncateAtWordBoundary(
        'Motorcycle Rental Very Long Destination Name, With Extra Words Beyond Sixty Characters',
        60
      );
      expect(truncated.length).toBeLessThanOrEqual(60);
      expect(truncated).not.toMatch(/[,:;\-|]$/);
      expect(truncated).toBe('Motorcycle Rental Very Long Destination Name, With Extra');
    });
  });

  describe('formatSEODescription', () => {
    it('leaves descriptions <= 155 chars untouched after whitespace normalization', () => {
      const desc = 'Compare 17 motorcycle rental shops in Bangkok, Thailand. Check daily rates and contact local shops directly.';
      expect(formatSEODescription(desc)).toBe(desc);
    });

    it('truncates long descriptions to <= 155 chars cleanly at a sentence or word boundary', () => {
      const longDesc =
        'Rent motorcycles from the largest touring rental shop in Northern Thailand with dozens of adventure bikes, scooters, helmets, panniers, and cross-border support across Chiang Mai and Mae Hong Son.';
      const formatted = formatSEODescription(longDesc);
      expect(formatted.length).toBeLessThanOrEqual(MAX_SEO_DESCRIPTION_LENGTH);
      expect(formatted.endsWith('...') || formatted.endsWith('.')).toBe(true);
    });
  });

  describe('generateCitySEO', () => {
    it('keeps full Global Moto Rentals suffix for Bangkok (57 chars) and Chiang Mai (60 chars)', () => {
      const bangkok = generateCitySEO({
        city: 'Bangkok',
        country: 'Thailand',
        citySlug: 'bangkok',
        countrySlug: 'thailand',
        shopCount: 17,
        motorcycleCount: 100,
        minPrice: 250,
        maxPrice: 2500,
        currency: 'THB',
      });
      expect(bangkok.title).toBe('Motorcycle Rental Bangkok, Thailand | Global Moto Rentals');
      expect(bangkok.title.length).toBe(57);
      expect(bangkok.url).toBe('/thailand/bangkok');
      expect(bangkok.description.length).toBeGreaterThanOrEqual(120);
      expect(bangkok.description.length).toBeLessThanOrEqual(MAX_SEO_DESCRIPTION_LENGTH);
      expect(bangkok.description).toContain('17 motorcycle rental shops');
      expect(bangkok.description).toContain('100 bikes');
      expect(bangkok.description).toContain('THB 250');

      const chiangMai = generateCitySEO({
        city: 'Chiang Mai',
        country: 'Thailand',
        citySlug: 'chiang-mai',
        countrySlug: 'thailand',
        shopCount: 8,
        motorcycleCount: 100,
      });
      expect(chiangMai.title).toBe('Motorcycle Rental Chiang Mai, Thailand | Global Moto Rentals');
      expect(chiangMai.title.length).toBe(60);
      expect(chiangMai.description.length).toBeGreaterThanOrEqual(120);
      expect(chiangMai.description.length).toBeLessThanOrEqual(MAX_SEO_DESCRIPTION_LENGTH);
    });

    it('cascades cleanly: drops brand -> drops country -> word-boundary truncates without GMR', () => {
      const hcmc = generateCitySEO({
        city: 'Ho Chi Minh City',
        country: 'Vietnam',
        citySlug: 'ho-chi-minh-city',
        countrySlug: 'vietnam',
      });
      expect(hcmc.title).toBe('Motorcycle Rental Ho Chi Minh City, Vietnam');
      expect(hcmc.title).not.toContain('GMR');

      const longCountryCombo = generateCitySEO({
        city: 'Bandar Seri Begawan',
        country: 'Negara Brunei Darussalam Super Long Name',
        citySlug: 'bandar-seri-begawan',
        countrySlug: 'brunei',
      });
      expect(longCountryCombo.title).toBe('Motorcycle Rental Bandar Seri Begawan');
      expect(longCountryCombo.title.length).toBeLessThanOrEqual(MAX_SEO_TITLE_LENGTH);

      const ultraLongCity = generateCitySEO({
        city: 'Krung Thep Mahanakhon Amon Rattanakosin Mahinthara Ayuthaya',
        country: 'Thailand',
        citySlug: 'krung-thep',
        countrySlug: 'thailand',
      });
      expect(ultraLongCity.title.length).toBeLessThanOrEqual(MAX_SEO_TITLE_LENGTH);
      expect(ultraLongCity.title).not.toContain('GMR');
    });

    it('handles singular and zero counts cleanly in city descriptions', () => {
      const singular = generateCitySEO({
        city: 'Pai',
        country: 'Thailand',
        citySlug: 'pai',
        countrySlug: 'thailand',
        shopCount: 1,
        motorcycleCount: 1,
        minPrice: 200,
        maxPrice: 200,
        currency: 'THB',
      });
      expect(singular.description).toContain('1 motorcycle rental shop and 1 bike');
      expect(singular.description).toContain('from THB 200/day');
      expect(singular.description).not.toContain('200–200');
      expect(singular.description.length).toBeGreaterThanOrEqual(120);
      expect(singular.description.length).toBeLessThanOrEqual(MAX_SEO_DESCRIPTION_LENGTH);

      const zero = generateCitySEO({
        city: 'Krabi',
        country: 'Thailand',
        citySlug: 'krabi',
        countrySlug: 'thailand',
        shopCount: 0,
        motorcycleCount: 0,
      });
      expect(zero.description).not.toContain('0 ');
      expect(zero.description.length).toBeGreaterThanOrEqual(120);
      expect(zero.description.length).toBeLessThanOrEqual(MAX_SEO_DESCRIPTION_LENGTH);
    });
  });

  describe('generateCountrySEO, generateSameModelSEO, generateShopSEO, generateMotorcycleSEO', () => {
    it('keeps country titles <= 60 chars and descriptions 120-155 chars with singular/plural guards', () => {
      const thailand = generateCountrySEO({
        country: 'Thailand',
        countrySlug: 'thailand',
        shopCount: 50,
        cityCount: 12,
      });
      expect(thailand.title).toBe('Motorcycle Rental Thailand | Global Moto Rentals');
      expect(thailand.title.length).toBeLessThanOrEqual(MAX_SEO_TITLE_LENGTH);
      expect(thailand.description.length).toBeGreaterThanOrEqual(120);
      expect(thailand.description.length).toBeLessThanOrEqual(MAX_SEO_DESCRIPTION_LENGTH);

      const single = generateCountrySEO({
        country: 'Laos',
        countrySlug: 'laos',
        shopCount: 1,
        cityCount: 1,
      });
      expect(single.description).toContain('1 motorcycle rental shop across 1 city');
      expect(single.description.length).toBeGreaterThanOrEqual(120);
      expect(single.description.length).toBeLessThanOrEqual(MAX_SEO_DESCRIPTION_LENGTH);
    });

    it('keeps same-model titles <= 60 chars even when available in many cities', () => {
      const seo = generateSameModelSEO({
        displayModel: 'Honda PCX 160',
        country: 'Thailand',
        countrySlug: 'thailand',
        modelSlug: 'honda-pcx-160',
        motorcycleCount: 14,
        cityCount: 8,
        cities: ['Bangkok', 'Chiang Mai', 'Phuket', 'Pattaya', 'Krabi', 'Pai', 'Koh Samui', 'Hua Hin'],
      });
      expect(seo.title).toBe('Rent Honda PCX 160 in Thailand | Global Moto Rentals');
      expect(seo.title.length).toBeLessThanOrEqual(MAX_SEO_TITLE_LENGTH);
      expect(seo.description.length).toBeGreaterThanOrEqual(120);
      expect(seo.description.length).toBeLessThanOrEqual(MAX_SEO_DESCRIPTION_LENGTH);

      const single = generateSameModelSEO({
        displayModel: 'Honda CB500X',
        country: 'Thailand',
        countrySlug: 'thailand',
        modelSlug: 'honda-cb500x',
        motorcycleCount: 1,
        cityCount: 1,
      });
      expect(single.description).toContain('1 Honda CB500X rental listing across 1 city');
    });

    it('caps shop and motorcycle titles to <= 60 chars and descriptions to <= 155 chars', () => {
      const shopSeo = generateShopSEO({
        id: 'shop-1',
        name: 'Pop Car Rent',
        city: 'Chiang Mai',
        country: 'Thailand',
        rating: 4.8,
      });
      expect(shopSeo.title).toBe('Pop Car Rent - Chiang Mai, Thailand | Global Moto Rentals');
      expect(shopSeo.title.length).toBeLessThanOrEqual(MAX_SEO_TITLE_LENGTH);
      expect(shopSeo.description.length).toBeGreaterThanOrEqual(120);
      expect(shopSeo.description.length).toBeLessThanOrEqual(MAX_SEO_DESCRIPTION_LENGTH);

      const longShop = generateShopSEO({
        id: 'shop-2',
        name: 'Super Long International Adventure Motorcycle Rental Company',
        city: 'Chiang Mai',
        country: 'Thailand',
        description:
          'A very long shop business description that goes on and on about every single motorcycle model, helmet size, jacket brand, deposit option, border crossing permit, and insurance tier available for travelers in Thailand.',
      });
      expect(longShop.title.length).toBeLessThanOrEqual(MAX_SEO_TITLE_LENGTH);
      expect(longShop.description.length).toBeLessThanOrEqual(MAX_SEO_DESCRIPTION_LENGTH);

      const bikeSeo = generateMotorcycleSEO({
        id: 'bike-1',
        brand: 'Honda',
        model: 'PCX 160',
        year: 2024,
        location: 'Bangkok',
        pricePerDay: 300,
        currency: 'THB ',
      });
      expect(bikeSeo.title.length).toBeLessThanOrEqual(MAX_SEO_TITLE_LENGTH);
      expect(bikeSeo.description.length).toBeLessThanOrEqual(MAX_SEO_DESCRIPTION_LENGTH);
      expect(bikeSeo.description).not.toContain('  ');
    });
  });

  describe('extractDailyPriceRange', () => {
    it('extracts daily price range without fabricating daily rates from monthly or package offers', () => {
      const range = extractDailyPriceRange([
        {
          availability_status: 'available',
          rental_offers: [
            {
              offer_type: 'monthly',
              amount: 6000,
              currency: 'THB',
              billing_basis: 'per_calendar_month',
              duration_unit: 'calendar_month',
              min_duration: 1,
              max_duration: null,
            },
          ],
        },
        {
          availability_status: 'available',
          rental_offers: [
            {
              offer_type: 'daily',
              amount: 250,
              currency: 'THB',
              billing_basis: 'per_day',
              duration_unit: 'day',
              min_duration: 1,
              max_duration: 6,
            },
          ],
        },
        {
          availability_status: 'available',
          rental_rate_per_day: 1200,
          rental_rate_currency: 'THB',
          rental_offers: [],
        },
        {
          availability_status: 'unavailable',
          rental_rate_per_day: 50,
          rental_rate_currency: 'THB',
          rental_offers: [],
        },
      ]);

      expect(range).toEqual({ minPrice: 250, maxPrice: 1200, currency: 'THB' });
    });

    it('returns null when only non-daily or price-on-request listings exist', () => {
      const range = extractDailyPriceRange([
        {
          availability_status: 'available',
          rental_rate_per_day: null,
          rental_offers: [
            {
              offer_type: 'package',
              amount: 3000,
              currency: 'THB',
              billing_basis: 'package_total',
              duration_unit: 'day',
              min_duration: 7,
              max_duration: 7,
            },
          ],
        },
      ]);

      expect(range).toBeNull();
    });
  });

  describe('PAGE_CONFIGS & generateMetadata canonicals and robots', () => {
    it('does not default canonical to homepage when url and canonical are omitted', () => {
      const metadata = generateMetadata({
        title: 'Some Child Page',
        description: 'A page that forgot to pass a url.',
      });

      expect(metadata.alternates).toBeUndefined();
      expect(metadata.openGraph?.url).toBeUndefined();
    });

    it('emits self-canonicals, valid lengths, and expected robots for every PAGE_CONFIGS entry', () => {
      const baseUrl = SITE_CONFIG.url.replace(/\/+$/, '');

      for (const [key, config] of Object.entries(PAGE_CONFIGS)) {
        const metadata = generateMetadata(config);
        const title = String(metadata.title);
        const description = String(metadata.description);

        expect(title.length).toBeLessThanOrEqual(MAX_SEO_TITLE_LENGTH);
        expect(title).not.toContain('| GMR');
        expect(description.length).toBeGreaterThanOrEqual(120);
        expect(description.length).toBeLessThanOrEqual(MAX_SEO_DESCRIPTION_LENGTH);

        const expectedCanonical = config.url === '/' ? baseUrl : `${baseUrl}${config.url}`;
        expect(metadata.alternates?.canonical).toBe(expectedCanonical);

        const robots = metadata.robots as {
          index: boolean;
          follow: boolean;
          googleBot: { index: boolean; follow: boolean };
        };

        if (key === 'search' || key === 'favorites') {
          expect(robots.index).toBe(false);
          expect(robots.follow).toBe(true);
          expect(robots.googleBot.index).toBe(false);
          expect(robots.googleBot.follow).toBe(true);
        } else {
          expect(robots.index).toBe(true);
          expect(robots.follow).toBe(true);
          expect(robots.googleBot.index).toBe(true);
          expect(robots.googleBot.follow).toBe(true);
        }
      }
    });

    it('marks generateSearchSEO as noindex, follow with /search self-canonical', () => {
      const baseUrl = SITE_CONFIG.url.replace(/\/+$/, '');
      const metadata = generateMetadata(
        generateSearchSEO({ location: 'Bangkok', category: 'Scooter', resultsCount: 12 })
      );
      const robots = metadata.robots as { index: boolean; follow: boolean };
      expect(metadata.alternates?.canonical).toBe(`${baseUrl}/search`);
      expect(robots.index).toBe(false);
      expect(robots.follow).toBe(true);
    });
  });
});
