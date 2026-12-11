import React from 'react';
import { createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import ShopDetails from '@/components/shop/ShopDetails';
import MotorcycleDetails from '@/components/motorcycle/MotorcycleDetails';
import ShopCard from '@/components/shop/ShopCard';
import GoogleMap from '@/components/shop/GoogleMap';
import SearchResults from '@/components/search/SearchResults';
import CountryShopsGrid from '@/app/[country]/CountryShopsGrid';
import CityShopsGrid from '@/app/[country]/[city]/CityShopsGrid';
import { acceptAllCookies, declineAllCookies } from '@/lib/analytics/consent';

const mockPush = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: jest.fn(),
    prefetch: jest.fn(),
    back: jest.fn(),
    forward: jest.fn(),
    refresh: jest.fn(),
  }),
}));

jest.mock('@/components/common/FlagButton', () => ({
  FlagButton: () => <button type="button">Report Issue</button>,
}));

jest.mock('@/components/motorcycle/SameModelWidget', () => ({
  __esModule: true,
  default: () => <div data-testid="same-model-widget" />,
}));

jest.mock('@/lib/supabase/client', () => ({ supabase: {} }));
jest.mock('@/services/search', () => ({ searchService: { searchByLocation: jest.fn() } }));

const ORIGINAL_GA_ID = process.env.NEXT_PUBLIC_GA4_TRACKING_ID;
const TEST_GA_ID = 'G-TESTUI258';

function buildShop(overrides: Record<string, any> = {}): any {
  return {
    id: '11111111-2222-3333-4444-555555555555',
    slug: 'patoy-moto',
    provider_name: 'Patoy Moto',
    business_description: 'Trusted scooters in Bangkok',
    full_address: '123 Sukhumvit Rd, Bangkok',
    phone: '+66 81-234-5678',
    website: 'https://patoymoto.com/book',
    rating: 4.8,
    review_count: 120,
    latitude: 13.7563,
    longitude: 100.5018,
    google_maps_url: 'https://maps.google.com/?cid=123456',
    place_id: 'place-123',
    cities: {
      id: 'city-1',
      name: 'Bangkok',
      slug: 'bangkok',
      provinces: {
        id: 'prov-1',
        name: 'Bangkok',
        countries: { id: 'ctry-1', name: 'Thailand', slug: 'thailand' },
      },
    },
    business_statuses: { status_code: 'active' },
    rental_shop_inclusions: [],
    rental_shop_tours: [],
    rental_shop_service_locations: [],
    rental_shop_conditions: [],
    motorcycle_rentals: [],
    ...overrides,
  };
}

function buildMotorcycle(overrides: Record<string, any> = {}): any {
  const shop = buildShop(overrides.rental_shops ?? {});
  return {
    id: 'bike-uuid-777',
    shop_id: shop.id,
    model: 'Forza 350',
    year: 2024,
    year_to: null,
    engine_capacity_cc: 330,
    availability_status: 'available',
    rental_rate_per_day: 500,
    rental_rate_currency: 'THB',
    brands: { id: 'brand-honda', name: 'Honda' },
    categories: { id: 'cat-scooter', name: 'Scooter' },
    motorcycle_features: [],
    motorcycle_conditions: [],
    motorcycle_images: [],
    rental_rate_tiers: [],
    rental_offers: [],
    specifications_details: null,
    conditions_details: null,
    ...overrides,
    rental_shops: overrides.rental_shops === null ? null : shop,
  };
}

describe('Shop outbound referral & map tracking across UI surfaces (#258)', () => {
  let gtagMock: jest.Mock;

  beforeEach(() => {
    localStorage.clear();
    mockPush.mockClear();
    process.env.NEXT_PUBLIC_GA4_TRACKING_ID = TEST_GA_ID;
    delete (window as any)[`ga-disable-${TEST_GA_ID}`];
    gtagMock = jest.fn();
    (window as any).gtag = gtagMock;
    acceptAllCookies();
  });

  afterAll(() => {
    if (ORIGINAL_GA_ID === undefined) {
      delete process.env.NEXT_PUBLIC_GA4_TRACKING_ID;
    } else {
      process.env.NEXT_PUBLIC_GA4_TRACKING_ID = ORIGINAL_GA_ID;
    }
  });

  describe('ShopDetails (header_cta, contact_card, and GoogleMap)', () => {
    it('tracks header_cta and contact_card links with accurate channels and separate map/directions events', () => {
      const shop = buildShop({
        website: 'https://www.instagram.com/patoymoto',
      });

      render(<ShopDetails shop={shop} />);

      // Header CTAs: native <a> links without nested <button>
      const callHeaderLink = screen.getByRole('link', { name: /Call Shop/i });
      const instagramHeaderLink = screen.getByRole('link', { name: /Visit Instagram/i });
      expect(callHeaderLink.getAttribute('href')).toBe('tel:+66 81-234-5678');
      expect(callHeaderLink.querySelector('button')).toBeNull();
      expect(instagramHeaderLink.getAttribute('href')).toBe('https://www.instagram.com/patoymoto');
      expect(instagramHeaderLink.getAttribute('target')).toBe('_blank');
      expect(instagramHeaderLink.getAttribute('rel')).toBe('noopener noreferrer');
      expect(instagramHeaderLink.querySelector('button')).toBeNull();

      // Click header phone CTA (verify native behavior not prevented)
      const phoneClickEvent = createEvent.click(callHeaderLink);
      fireEvent(callHeaderLink, phoneClickEvent);
      expect(phoneClickEvent.defaultPrevented).toBe(false);

      // Cmd+click header social CTA (new tab)
      fireEvent.click(instagramHeaderLink, { metaKey: true });

      // Sidebar Contact Information placement
      const contactHeading = screen.getByText('Contact Information');
      const contactCard = contactHeading.closest('div')!.parentElement!;
      const contactPhoneLink = within(contactCard).getByRole('link', { name: '+66 81-234-5678' });
      const contactSocialLink = within(contactCard).getByRole('link', {
        name: /instagram\.com\/patoymoto/i,
      });

      fireEvent.click(contactPhoneLink);
      // Middle-click (auxclick button === 1) emits once; right-click (button === 2) emits zero
      fireEvent(contactSocialLink, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
      fireEvent(contactSocialLink, new MouseEvent('auxclick', { bubbles: true, button: 2 }));

      // GoogleMap separate Map & Directions actions
      const mapLink = screen.getByRole('link', { name: /View on Google Maps/i });
      const directionsLink = screen.getByRole('link', { name: /Get Directions/i });
      expect(mapLink.getAttribute('href')).toBe('https://maps.google.com/?cid=123456');
      expect(mapLink.getAttribute('target')).toBe('_blank');
      expect(directionsLink.getAttribute('href')).toBe(
        'https://www.google.com/maps/dir/?api=1&destination=13.7563,100.5018'
      );

      fireEvent.click(mapLink);
      fireEvent.click(directionsLink);

      expect(gtagMock.mock.calls).toEqual([
        [
          'event',
          'shop_referral_click',
          {
            shop_id: shop.id,
            channel: 'phone',
            surface: 'shop_detail',
            placement: 'header_cta',
          },
        ],
        [
          'event',
          'shop_referral_click',
          {
            shop_id: shop.id,
            channel: 'social',
            surface: 'shop_detail',
            placement: 'header_cta',
          },
        ],
        [
          'event',
          'shop_referral_click',
          {
            shop_id: shop.id,
            channel: 'phone',
            surface: 'shop_detail',
            placement: 'contact_card',
          },
        ],
        [
          'event',
          'shop_referral_click',
          {
            shop_id: shop.id,
            channel: 'social',
            surface: 'shop_detail',
            placement: 'contact_card',
          },
        ],
        [
          'event',
          'shop_map_click',
          {
            shop_id: shop.id,
            channel: 'map',
            surface: 'shop_detail',
            placement: 'location_map',
          },
        ],
        [
          'event',
          'shop_map_click',
          {
            shop_id: shop.id,
            channel: 'directions',
            surface: 'shop_detail',
            placement: 'location_map',
          },
        ],
      ]);

      // Verify zero raw URLs or phone numbers leaked in any call
      const serializedCalls = JSON.stringify(gtagMock.mock.calls);
      expect(serializedCalls).not.toContain('instagram.com');
      expect(serializedCalls).not.toContain('66 81-234-5678');
      expect(serializedCalls).not.toContain('maps.google.com');
      expect(serializedCalls).not.toContain('contact_shop');

      // Revoke consent mid-session while window.gtag remains defined -> zero further events
      declineAllCookies();
      fireEvent.click(callHeaderLink);
      fireEvent.click(mapLink);
      expect(gtagMock).toHaveBeenCalledTimes(6);
    });
  });

  describe('MotorcycleDetails (prominent real CTAs, drop Contact Shop, demote View Shop Details)', () => {
    it('promotes real website/messaging/phone CTAs with accurate labels, drops inert Contact Shop, demotes View Shop Details, and attaches motorcycle_id', () => {
      const motorcycle = buildMotorcycle({
        rental_shops: {
          website: 'https://wa.me/66812345678',
          phone: '+66 81-234-5678',
        },
      });

      render(<MotorcycleDetails motorcycle={motorcycle} />);

      // Inert Contact Shop button is gone
      expect(screen.queryByText(/Contact Shop/i)).not.toBeInTheDocument();

      // Real available messaging CTA is prominent primary native link with accurate label
      const whatsappLink = screen.getByRole('link', { name: /Message on WhatsApp/i });
      expect(whatsappLink.getAttribute('href')).toBe('https://wa.me/66812345678');
      expect(whatsappLink.getAttribute('target')).toBe('_blank');
      expect(whatsappLink.getAttribute('rel')).toBe('noopener noreferrer');
      expect(whatsappLink.className).toContain('bg-blue-600');
      expect(whatsappLink.querySelector('button')).toBeNull();

      // Real phone CTA is prominent native link
      const phoneLink = screen.getByRole('link', { name: /Call \+66 81-234-5678/i });
      expect(phoneLink.getAttribute('href')).toBe('tel:+66 81-234-5678');
      expect(phoneLink.querySelector('button')).toBeNull();

      // Internal View Shop Details is demoted (subtle ghost link, not primary blue button) and emits no referral event
      const shopDetailsLink = screen.getByRole('link', { name: /View Shop Details/i });
      expect(shopDetailsLink.getAttribute('href')).toBe('/shop/thailand/bangkok/patoy-moto');
      expect(shopDetailsLink.className).not.toContain('bg-blue-600');
      expect(shopDetailsLink.querySelector('button')).toBeNull();

      fireEvent.click(shopDetailsLink);
      expect(gtagMock).not.toHaveBeenCalled();

      // Click outbound CTAs -> emit shop_referral_click with shop_id + motorcycle_id
      const clickEv = createEvent.click(whatsappLink);
      fireEvent(whatsappLink, clickEv);
      expect(clickEv.defaultPrevented).toBe(false);

      fireEvent.click(phoneLink);

      expect(gtagMock.mock.calls).toEqual([
        [
          'event',
          'shop_referral_click',
          {
            shop_id: motorcycle.rental_shops.id,
            channel: 'messaging',
            surface: 'motorcycle_detail',
            placement: 'shop_card',
            motorcycle_id: 'bike-uuid-777',
          },
        ],
        [
          'event',
          'shop_referral_click',
          {
            shop_id: motorcycle.rental_shops.id,
            channel: 'phone',
            surface: 'motorcycle_detail',
            placement: 'shop_card',
            motorcycle_id: 'bike-uuid-777',
          },
        ],
      ]);
    });

    it('promotes phone CTA to primary style when website is unavailable and handles shops with no contact links cleanly', () => {
      const phoneOnlyBike = buildMotorcycle({
        rental_shops: {
          website: null,
          phone: '+66 89-000-1111',
        },
      });

      const { rerender } = render(<MotorcycleDetails motorcycle={phoneOnlyBike} />);
      const phoneLink = screen.getByRole('link', { name: /Call \+66 89-000-1111/i });
      expect(phoneLink.className).toContain('bg-blue-600');
      expect(screen.queryByText(/Visit Website/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Contact Shop/i)).not.toBeInTheDocument();

      const noContactBike = buildMotorcycle({
        rental_shops: {
          website: null,
          phone: null,
        },
      });
      rerender(<MotorcycleDetails motorcycle={noContactBike} />);
      expect(screen.queryByText(/Contact Shop/i)).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: /View Shop Details/i })).toBeInTheDocument();
    });

    it('preserves native link click even if window.gtag throws an exception', () => {
      (window as any).gtag = jest.fn(() => {
        throw new Error('analytics failure');
      });

      const motorcycle = buildMotorcycle({
        rental_shops: {
          website: 'https://patoymoto.com',
          phone: null,
        },
      });

      render(<MotorcycleDetails motorcycle={motorcycle} />);
      const websiteLink = screen.getByRole('link', { name: /Visit Website/i });
      const clickEv = createEvent.click(websiteLink);
      expect(() => fireEvent(websiteLink, clickEv)).not.toThrow();
      expect(clickEv.defaultPrevented).toBe(false);
    });
  });

  describe('ShopCard across search, country, and city surfaces', () => {
    it('tracks SearchResults ShopCard links with surface="search_results" without triggering card navigation', () => {
      const shop = buildShop({ website: 'https://line.me/R/ti/p/@patoymoto' });

      render(
        <SearchResults
          results={{
            motorcycles: { motorcycles: [], total: 0, hasMore: false },
            shops: { shops: [shop], total: 1, hasMore: false },
            appliedFilters: {},
          } as any}
          filters={{ offset: 0, limit: 20 } as any}
          onFiltersChange={jest.fn()}
        />
      );

      // Switch to Rental Shops tab in SearchResults
      const shopsTab = screen.getByRole('button', { name: /View Rental Shops/i });
      fireEvent.click(shopsTab);

      const phoneLink = screen.getByRole('link', { name: '+66 81-234-5678' });
      const lineLink = screen.getByRole('link', { name: /line\.me\/R\/ti\/p\/@patoymoto/i });

      fireEvent.click(phoneLink);
      fireEvent.click(lineLink);

      // Clicking internal View Details / Browse Bikes emits zero referral events
      fireEvent.click(screen.getByRole('link', { name: /View Details/i }));
      fireEvent.click(screen.getByRole('link', { name: /Browse Bikes/i }));

      expect(mockPush).not.toHaveBeenCalled();
      expect(gtagMock.mock.calls).toEqual([
        [
          'event',
          'shop_referral_click',
          {
            shop_id: shop.id,
            channel: 'phone',
            surface: 'search_results',
            placement: 'shop_card',
          },
        ],
        [
          'event',
          'shop_referral_click',
          {
            shop_id: shop.id,
            channel: 'messaging',
            surface: 'search_results',
            placement: 'shop_card',
          },
        ],
      ]);
    });

    it('tracks CountryShopsGrid and CityShopsGrid ShopCard links with location surfaces', () => {
      const shop = buildShop({ website: 'https://www.facebook.com/patoymoto' });

      const { unmount } = render(
        <CountryShopsGrid shops={[shop]} countryDisplayName="Thailand" />
      );
      fireEvent.click(screen.getByRole('link', { name: /facebook\.com\/patoymoto/i }));
      unmount();

      render(
        <CityShopsGrid
          shops={[shop]}
          cityDisplayName="Bangkok"
          countryDisplayName="Thailand"
        />
      );
      fireEvent.click(screen.getByRole('link', { name: '+66 81-234-5678' }));

      expect(gtagMock.mock.calls).toEqual([
        [
          'event',
          'shop_referral_click',
          {
            shop_id: shop.id,
            channel: 'social',
            surface: 'country_page',
            placement: 'shop_card',
          },
        ],
        [
          'event',
          'shop_referral_click',
          {
            shop_id: shop.id,
            channel: 'phone',
            surface: 'city_page',
            placement: 'shop_card',
          },
        ],
      ]);
    });

    it('supports middle-click new tab on ShopCard and ignores unsafe website values', () => {
      const shop = buildShop({ website: 'javascript:alert(1)' });
      render(<ShopCard shop={shop} trackingSurface="country_page" />);

      // Unsafe website link is not rendered
      expect(screen.queryByText(/javascript:/i)).not.toBeInTheDocument();

      // Middle-click on phone link tracks once
      const phoneLink = screen.getByRole('link', { name: '+66 81-234-5678' });
      fireEvent(phoneLink, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
      expect(gtagMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('GoogleMap standalone', () => {
    it('falls back to safe URL when googleMapsUrl has unsafe scheme and omits event when shopId is absent', () => {
      render(
        <GoogleMap
          shopName="Patoy Moto"
          address="Bangkok"
          latitude={13.7563}
          longitude={100.5018}
          googleMapsUrl="javascript:alert(1)"
        />
      );

      const mapLink = screen.getByRole('link', { name: /View on Google Maps/i });
      expect(mapLink.getAttribute('href')).toBe('https://www.google.com/maps?q=13.7563,100.5018');

      fireEvent.click(mapLink);
      expect(gtagMock).not.toHaveBeenCalled();
    });
  });
});
