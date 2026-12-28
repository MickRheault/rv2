import { generateTourSchema } from '@/lib/seo/structured-data';
import { generateShopSEO } from '@/lib/seo/config';
import type { PublicShopTour } from '@/lib/tours';

const baseTour: PublicShopTour = {
  id: 'tour-1',
  shop_id: 'shop-1',
  slug: 'chiang-mai-bikes-mae-hong-son',
  name: 'Mae Hong Son Loop',
  summary: null,
  status: 'active',
  bike_included: true,
  tour_type: 'guided',
  riding: 'on_road',
  style: 'loop',
  duration_days: 5,
  duration_nights: 4,
  duration_hours: null,
  duration_text: '5 days / 4 nights',
  distance_km: 650,
  group_min: 2,
  group_max: 8,
  difficulty: 3,
  booking_url: null,
  booking_mode: 'request_form',
  price_note: null,
  tour_prices: [
    {
      id: 'p1',
      label: 'Rider with CB500X',
      amount: 1480,
      currency: 'USD',
      basis: 'rental_included',
      unit: 'per_person',
      is_from: true,
      sort_order: 0,
    },
  ],
};

describe('SEO & Structured Data for Tours', () => {
  describe('generateTourSchema', () => {
    it('omits description when summary is null (never emits "motorcycle tour") and attributes provider to the shop', () => {
      const schemas = generateTourSchema([baseTour], {
        shopName: 'Chiang Mai Bikes',
        shopUrl: '/shop/thailand/chiang-mai/chiang-mai-bikes',
      });

      expect(schemas).toHaveLength(1);
      const schema = schemas[0];

      expect(schema['@type']).toBe('TouristTrip');
      expect(schema.name).toBe('Mae Hong Son Loop');
      expect('description' in schema).toBe(false);
      expect(JSON.stringify(schema)).not.toContain('motorcycle tour');
      expect(schema.duration).toBe('P5D');
      expect(schema.distance).toBe('650 km');
      expect(schema.provider).toEqual({
        '@type': 'LocalBusiness',
        name: 'Chiang Mai Bikes',
        url: expect.stringMatching(/\/shop\/thailand\/chiang-mai\/chiang-mai-bikes$/),
      });
      expect(schema.offers).toEqual({
        '@type': 'Offer',
        price: '1480',
        priceCurrency: 'USD',
        url: expect.stringMatching(/\/shop\/thailand\/chiang-mai\/chiang-mai-bikes#tours$/),
      });
      expect('availability' in (schema.offers as Record<string, unknown>)).toBe(false);
    });

    it('includes description when summary is present, emits PT{H}H for hourly tours, and uses outbound booking_url', () => {
      const hourlyTour: PublicShopTour = {
        ...baseTour,
        id: 'tour-2',
        name: 'City Evening Ride',
        summary: 'Guided sunset loop around the old city walls.',
        duration_days: null,
        duration_nights: null,
        duration_hours: 4,
        distance_km: null,
        booking_mode: 'outbound_link',
        booking_url: 'https://chiangmaibikes.com/tours/city-evening',
      };

      const [schema] = generateTourSchema([hourlyTour], {
        shopName: 'Chiang Mai Bikes',
        shopUrl: '/shop/thailand/chiang-mai/chiang-mai-bikes',
      });

      expect(schema.description).toBe('Guided sunset loop around the old city walls.');
      expect(schema.duration).toBe('PT4H');
      expect('distance' in schema).toBe(false);
      expect((schema.offers as any).url).toBe('https://chiangmaibikes.com/tours/city-evening');
    });

    it('omits offers entirely for Price on request tours', () => {
      const unpricedTour: PublicShopTour = {
        ...baseTour,
        tour_prices: [],
        price_note: 'Price on request',
      };

      const [schema] = generateTourSchema([unpricedTour], {
        shopName: 'Chiang Mai Bikes',
        shopUrl: '/shop/thailand/chiang-mai/chiang-mai-bikes',
      });

      expect('offers' in schema).toBe(false);
    });
  });

  describe('generateShopSEO with shopType & tourCount', () => {
    it('mentions guided tours in fallback description when shopType is both', () => {
      const seo = generateShopSEO({
        id: 'shop-1',
        name: 'Chiang Mai Bikes',
        city: 'Chiang Mai',
        country: 'Thailand',
        shopType: 'both',
        tourCount: 5,
      });

      expect(seo.description.toLowerCase()).toContain('guided tours');
    });

    it('uses tour-focused title and description for tour_operator shops', () => {
      const seo = generateShopSEO({
        id: 'shop-2',
        name: 'Alps Moto Expeditions',
        city: 'Innsbruck',
        country: 'Austria',
        shopType: 'tour_operator',
        tourCount: 4,
      });

      expect(seo.title).toContain('Motorcycle Tours');
      expect(seo.description.toLowerCase()).toContain('motorcycle tours');
      expect(seo.description.toLowerCase()).not.toContain('daily rental rates');
    });
  });
});
