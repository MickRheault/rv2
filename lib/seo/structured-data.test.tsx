import fs from 'fs';
import path from 'path';
import { render, screen } from '@testing-library/react';
import { PageLoading } from '@/components/ui/LoadingStates';
import ShopFaqSection from '@/components/seo/ShopFaqSection';
import { getCityGuideContent } from './city-content';
import { SITE_CONFIG } from './config';
import { generateShopFAQs } from './shop-faq';
import {
  generateBreadcrumbSchema,
  generateFAQSchema,
  generateLocationShopListingSchema,
} from './structured-data';

describe('Structured data, shop FAQ, loading fallback, and llms.txt (#277)', () => {
  const origin = SITE_CONFIG.url.replace(/\/+$/, '');

  it('emits CollectionPage using SITE_CONFIG.url origin without nested breadcrumb', () => {
    const schema = generateLocationShopListingSchema({
      location: 'Bangkok, Thailand',
      locationType: 'city',
      url: '/thailand/bangkok',
      shops: [
        {
          id: 'shop-1',
          provider_name: 'Bangkok Bikes',
          slug: 'bangkok-bikes',
          full_address: '123 Sukhumvit Rd',
          cities: {
            name: 'Bangkok',
            provinces: {
              name: 'Bangkok',
              countries: { name: 'Thailand', code: 'TH' },
            },
          },
        },
      ],
    });

    expect(schema['@type']).toBe('CollectionPage');
    expect(schema.url).toBe(`${origin}/thailand/bangkok`);
    expect(schema['@id']).toBe(`${origin}/thailand/bangkok`);
    expect('breadcrumb' in schema).toBe(false);
    expect(schema.mainEntity.itemListElement[0].item.url).toBe(
      `${origin}/shop/thailand/bangkok/bangkok-bikes`
    );
  });

  it('omits aggregateRating from LocalBusiness items even when a shop has a rating (#288)', () => {
    const shopsWithRatings = [
      {
        id: 'shop-1',
        provider_name: 'Top Rated Bikes',
        slug: 'top-rated-bikes',
        full_address: '456 Nimman Rd',
        rating: 5,
        cities: {
          name: 'Chiang Mai',
          provinces: {
            name: 'Chiang Mai',
            countries: { name: 'Thailand', code: 'TH' },
          },
        },
      },
    ];

    const schema = generateLocationShopListingSchema({
      location: 'Chiang Mai, Thailand',
      locationType: 'city',
      url: '/thailand/chiang-mai',
      shops: shopsWithRatings,
    });

    expect(JSON.stringify(schema)).not.toContain('aggregateRating');
    expect(schema.mainEntity.itemListElement).toHaveLength(1);
    for (const listItem of schema.mainEntity.itemListElement) {
      expect(listItem.item['@type']).toBe('LocalBusiness');
      expect('aggregateRating' in listItem.item).toBe(false);
    }
  });

  it('emits standalone BreadcrumbList with SITE_CONFIG.url origin and clean root URL', () => {
    const breadcrumb = generateBreadcrumbSchema([
      { name: 'Home', url: '/' },
      { name: 'Browse Locations', url: '/browse' },
      { name: 'Thailand', url: '/thailand' },
      { name: 'Bangkok, Thailand', url: '/thailand/bangkok' },
    ]);

    expect(breadcrumb['@context']).toBe('https://schema.org');
    expect(breadcrumb['@type']).toBe('BreadcrumbList');
    expect(breadcrumb.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Home', item: origin },
      { '@type': 'ListItem', position: 2, name: 'Browse Locations', item: `${origin}/browse` },
      { '@type': 'ListItem', position: 3, name: 'Thailand', item: `${origin}/thailand` },
      {
        '@type': 'ListItem',
        position: 4,
        name: 'Bangkok, Thailand',
        item: `${origin}/thailand/bangkok`,
      },
    ]);
  });

  it('emits FAQPage JSON-LD matching the exact visible FAQ array on city and shop pages', () => {
    const cityGuide = getCityGuideContent({
      cityName: 'Chiang Mai',
      countryName: 'Thailand',
      citySlug: 'chiang-mai',
      countrySlug: 'thailand',
      metrics: { shopCount: 8, motorcycleCount: 100, minPrice: 250, maxPrice: 1500, currency: 'THB' },
    });
    const cityFaqSchema = generateFAQSchema(cityGuide.faqs);

    expect(cityFaqSchema['@type']).toBe('FAQPage');
    expect(cityFaqSchema.mainEntity).toHaveLength(cityGuide.faqs.length);
    cityGuide.faqs.forEach((faq, index) => {
      expect(cityFaqSchema.mainEntity[index].name).toBe(faq.question);
      expect(cityFaqSchema.mainEntity[index].acceptedAnswer.text).toBe(faq.answer);
    });

    const shopFaqs = generateShopFAQs({
      provider_name: 'Pop Car Rent',
      full_address: '51 Kotchasarn Rd, Chiang Mai',
      phone: '+66 53 276 014',
      website: 'https://example.com',
      cities: { name: 'Chiang Mai', provinces: { countries: { name: 'Thailand' } } },
      motorcycle_rentals: [
        {
          availability_status: 'available',
          brands: { name: 'Honda' },
          categories: { name: 'Adventure' },
        },
      ],
      rental_shop_inclusions: [{ inclusion_text: 'Two helmets' }],
      rental_shop_conditions: [
        { condition_types: { name: 'Deposit' }, condition_value: 'THB 5,000 cash' },
      ],
    });

    const shopFaqSchema = generateFAQSchema(shopFaqs);
    expect(shopFaqSchema['@type']).toBe('FAQPage');
    expect(shopFaqSchema.mainEntity).toHaveLength(4);
    expect(shopFaqs[0].answer).toContain('1 published motorcycle');
    expect(shopFaqs[1].answer).toContain('Two helmets');
    expect(shopFaqs[2].answer).toContain('Deposit: THB 5,000 cash');

    render(<ShopFaqSection shopName="Pop Car Rent" faqs={shopFaqs} />);
    expect(
      screen.getByRole('heading', { level: 2, name: 'Frequently Asked Questions about Pop Car Rent' })
    ).toBeInTheDocument();
    for (const faq of shopFaqs) {
      expect(screen.getByText(faq.question)).toBeInTheDocument();
      expect(screen.getByText(faq.answer)).toBeInTheDocument();
    }
  });

  it('renders PageLoading without using an H2 heading for Loading text', () => {
    render(<PageLoading message="Loading shops..." />);
    expect(screen.getByText('Loading')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Loading' })).not.toBeInTheDocument();
  });

  it('ships static public/llms.txt with canonical www links, sitemap.xml, and openapi.json', () => {
    const llmsPath = path.join(process.cwd(), 'public', 'llms.txt');
    const content = fs.readFileSync(llmsPath, 'utf8');

    expect(content).toContain('# Global Moto Rentals');
    expect(content).toContain('https://www.globalmotorentals.com/sitemap.xml');
    expect(content).toContain('https://www.globalmotorentals.com/openapi.json');
    expect(content).toContain('https://www.globalmotorentals.com/thailand/bangkok');
    expect(content).toContain('https://www.globalmotorentals.com/thailand/chiang-mai');
    expect(content).not.toContain('https://globalmotorentals.com/');
  });
});
