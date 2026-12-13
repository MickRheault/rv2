import { fireEvent, render, screen } from '@testing-library/react';
import MotorcycleDetails from '@/components/motorcycle/MotorcycleDetails';
import ShopDetails from '@/components/shop/ShopDetails';
import ShopCard from '@/components/shop/ShopCard';
import GoogleAnalytics from '@/components/analytics/GoogleAnalytics';
import CookieConsentBanner from '@/components/analytics/CookieConsentBanner';
import {
  acceptAllCookies,
  clearConsent,
  declineAllCookies,
  openCookiePreferences,
} from '@/lib/analytics/consent';
import { getGADisableKey, syncGAConsentState } from '@/lib/analytics/gtag';
import {
  SHOP_MAP_CLICK_EVENT,
  SHOP_REFERRAL_CLICK_EVENT,
} from '@/lib/analytics/referrals';

jest.mock('@next/third-parties/google', () => ({
  GoogleAnalytics: ({ gaId }: { gaId: string }) => <div data-testid="ga-script" data-ga-id={gaId} />,
}));

jest.mock('@/components/motorcycle/SameModelWidget', () => ({
  __esModule: true,
  default: () => <div data-testid="same-model-widget" />,
}));

jest.mock('@/components/common/FlagButton', () => ({
  FlagButton: () => <button type="button">Flag</button>,
}));

jest.mock('@/components/motorcycle/MotorcycleTable', () => ({
  __esModule: true,
  default: () => <div data-testid="motorcycle-table" />,
}));

const makeShop = (overrides: Record<string, any> = {}) =>
  ({
    id: 'shop-1',
    slug: 'chiang-mai-bikes',
    provider_name: 'Chiang Mai Bikes',
    full_address: '123 Nimman Rd, Chiang Mai',
    business_description: 'Quality rentals',
    phone: '+66 81-234-5678',
    website: 'https://chiangmaibikes.com',
    rating: 4.8,
    review_count: 42,
    latitude: 18.7961,
    longitude: 98.9675,
    google_maps_url: 'https://maps.app.goo.gl/chiangmaibikes',
    place_id: 'place-123',
    cities: {
      name: 'Chiang Mai',
      provinces: {
        name: 'Chiang Mai',
        countries: { name: 'Thailand', code: 'TH' },
      },
    },
    business_statuses: null,
    rental_shop_inclusions: [],
    rental_shop_tours: [],
    rental_shop_service_locations: [],
    rental_shop_conditions: [],
    motorcycle_rentals: [],
    ...overrides,
  }) as any;

const makeMotorcycle = (shopOverrides: Record<string, any> = {}, overrides: Record<string, any> = {}) =>
  ({
    id: 'bike-1',
    model: 'CRF300L',
    year: 2024,
    engine_capacity_cc: 286,
    rental_rate_per_day: 900,
    rental_rate_currency: 'THB',
    availability_status: 'available',
    brands: { id: 'b1', name: 'Honda' },
    categories: { id: 'c1', name: 'Dual Sport' },
    rental_shops: makeShop(shopOverrides),
    motorcycle_images: [],
    motorcycle_features: [],
    motorcycle_conditions: [],
    rental_rate_tiers: [],
    ...overrides,
  }) as any;

describe('Shop referral tracking and contact actions (#258)', () => {
  const originalGaId = process.env.NEXT_PUBLIC_GA4_TRACKING_ID;
  let gtagMock: jest.Mock;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_GA4_TRACKING_ID = 'G-STAGE12345';
    gtagMock = jest.fn();
    (window as any).gtag = gtagMock;
    delete (window as any)[getGADisableKey('G-STAGE12345')];
    clearConsent();
  });

  afterAll(() => {
    process.env.NEXT_PUBLIC_GA4_TRACKING_ID = originalGaId;
  });

  describe('Bike listing (MotorcycleDetails)', () => {
    it('replaces inert Contact Shop button with prominent native contact links and keeps View Shop Details secondary and internal', () => {
      acceptAllCookies();
      syncGAConsentState(true);
      gtagMock.mockClear();

      render(<MotorcycleDetails motorcycle={makeMotorcycle()} />);

      // Inert Contact Shop button is gone
      expect(screen.queryByRole('button', { name: /Contact Shop/i })).not.toBeInTheDocument();

      const callLink = screen.getByRole('link', { name: /Call Shop/i });
      const websiteLink = screen.getByRole('link', { name: /Visit Website/i });
      const viewShopLink = screen.getByRole('link', { name: /View Shop Details/i });

      expect(callLink).toHaveAttribute('href', 'tel:+66812345678');
      expect(websiteLink).toHaveAttribute('href', 'https://chiangmaibikes.com/');
      expect(websiteLink).toHaveAttribute('target', '_blank');
      expect(websiteLink).toHaveAttribute('rel', 'noopener noreferrer');
      expect(viewShopLink.getAttribute('href')).toContain('/shop/');

      // Native <a> links without nested <button> elements
      expect(callLink.querySelector('button')).toBeNull();
      expect(websiteLink.querySelector('button')).toBeNull();
      expect(viewShopLink.querySelector('button')).toBeNull();

      // Prominent contact links appear before secondary View Shop Details
      expect(
        callLink.compareDocumentPosition(viewShopLink) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();

      // Clicking Call Shop emits one shop_referral_click with listing context & no raw phone
      fireEvent.click(callLink);
      expect(gtagMock).toHaveBeenCalledTimes(1);
      expect(gtagMock).toHaveBeenCalledWith('event', SHOP_REFERRAL_CLICK_EVENT, {
        shop_id: 'shop-1',
        referral_channel: 'phone',
        destination_platform: 'phone',
        surface: 'bike_listing',
        placement: 'shop_sidebar',
        listing_id: 'bike-1',
        transport_type: 'beacon',
      });

      // Middle-click on Visit Website emits one shop_referral_click
      fireEvent.mouseUp(websiteLink, { button: 1 });
      fireEvent(websiteLink, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
      expect(gtagMock).toHaveBeenCalledTimes(2);
      expect(gtagMock).toHaveBeenLastCalledWith('event', SHOP_REFERRAL_CLICK_EVENT, {
        shop_id: 'shop-1',
        referral_channel: 'website',
        destination_platform: 'website',
        surface: 'bike_listing',
        placement: 'shop_sidebar',
        listing_id: 'bike-1',
        transport_type: 'beacon',
      });

      // Right-click (button 2) does not emit a referral
      fireEvent(websiteLink, new MouseEvent('auxclick', { bubbles: true, button: 2 }));
      expect(gtagMock).toHaveBeenCalledTimes(2);

      // Internal View Shop Details never emits a referral event
      fireEvent.click(viewShopLink);
      expect(gtagMock).toHaveBeenCalledTimes(2);
    });

    it('renders only available channels and labels messaging/social destinations accurately', () => {
      acceptAllCookies();
      syncGAConsentState(true);
      gtagMock.mockClear();

      const { rerender } = render(
        <MotorcycleDetails
          motorcycle={makeMotorcycle({
            phone: null,
            website: 'https://wa.me/66812345678',
          })}
        />
      );

      expect(screen.queryByRole('link', { name: /Call Shop/i })).not.toBeInTheDocument();
      const waLink = screen.getByRole('link', { name: /Message on WhatsApp/i });
      expect(waLink).toHaveAttribute('href', 'https://wa.me/66812345678');

      fireEvent.click(waLink);
      expect(gtagMock).toHaveBeenCalledWith('event', SHOP_REFERRAL_CLICK_EVENT, {
        shop_id: 'shop-1',
        referral_channel: 'messaging',
        destination_platform: 'whatsapp',
        surface: 'bike_listing',
        placement: 'shop_sidebar',
        listing_id: 'bike-1',
        transport_type: 'beacon',
      });

      // Shop with neither phone nor website renders zero outbound links and keeps View Shop Details
      rerender(
        <MotorcycleDetails
          motorcycle={makeMotorcycle({
            phone: '   ',
            website: null,
          })}
        />
      );

      expect(screen.queryByRole('link', { name: /Call Shop/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Visit Website/i })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: /View Shop Details/i })).toBeInTheDocument();
    });

    it('credits each shop listing ID even when two branches share the exact same phone and website', () => {
      acceptAllCookies();
      syncGAConsentState(true);
      gtagMock.mockClear();

      const sharedContact = {
        phone: '+66 81-999-0000',
        website: 'https://shared-rental-brand.com',
      };

      const { rerender } = render(
        <MotorcycleDetails
          motorcycle={makeMotorcycle({ id: 'branch-chiang-mai', ...sharedContact }, { id: 'bike-cm' })}
        />
      );
      fireEvent.click(screen.getByRole('link', { name: /Visit Website/i }));

      rerender(
        <MotorcycleDetails
          motorcycle={makeMotorcycle({ id: 'branch-pai', ...sharedContact }, { id: 'bike-pai' })}
        />
      );
      fireEvent.click(screen.getByRole('link', { name: /Visit Website/i }));

      expect(gtagMock).toHaveBeenNthCalledWith(
        1,
        'event',
        SHOP_REFERRAL_CLICK_EVENT,
        expect.objectContaining({ shop_id: 'branch-chiang-mai', listing_id: 'bike-cm' })
      );
      expect(gtagMock).toHaveBeenNthCalledWith(
        2,
        'event',
        SHOP_REFERRAL_CLICK_EVENT,
        expect.objectContaining({ shop_id: 'branch-pai', listing_id: 'bike-pai' })
      );
    });
  });

  describe('Shop page (ShopDetails & GoogleMap)', () => {
    it('tracks outbound contact actions and emits separate shop_map_click for Maps and Directions', () => {
      acceptAllCookies();
      syncGAConsentState(true);
      gtagMock.mockClear();

      render(
        <ShopDetails
          shop={makeShop({
            website: 'https://www.facebook.com/chiangmaibikes',
          })}
        />
      );

      const headerFacebook = screen.getByRole('link', { name: /Visit Facebook/i });
      expect(headerFacebook).toHaveAttribute('href', 'https://www.facebook.com/chiangmaibikes');
      fireEvent.click(headerFacebook);

      expect(gtagMock).toHaveBeenCalledWith('event', SHOP_REFERRAL_CLICK_EVENT, {
        shop_id: 'shop-1',
        referral_channel: 'social',
        destination_platform: 'facebook',
        surface: 'shop_page',
        placement: 'header',
        transport_type: 'beacon',
      });

      // Contact info sidebar phone link
      const sidebarPhone = screen.getByRole('link', { name: '+66 81-234-5678' });
      fireEvent.click(sidebarPhone);
      expect(gtagMock).toHaveBeenLastCalledWith('event', SHOP_REFERRAL_CLICK_EVENT, {
        shop_id: 'shop-1',
        referral_channel: 'phone',
        destination_platform: 'phone',
        surface: 'shop_page',
        placement: 'contact_info',
        transport_type: 'beacon',
      });

      // Maps & Directions use native links and emit shop_map_click (NOT shop_referral_click)
      const mapsLink = screen.getByRole('link', { name: /View on Google Maps/i });
      const directionsLink = screen.getByRole('link', { name: /Get Directions/i });
      expect(mapsLink).toHaveAttribute('href', 'https://maps.app.goo.gl/chiangmaibikes');
      expect(directionsLink).toHaveAttribute(
        'href',
        'https://www.google.com/maps/dir/?api=1&destination=18.7961,98.9675'
      );

      fireEvent.click(mapsLink);
      expect(gtagMock).toHaveBeenLastCalledWith('event', SHOP_MAP_CLICK_EVENT, {
        shop_id: 'shop-1',
        map_action: 'open_map',
        destination_platform: 'google_maps',
        surface: 'shop_page',
        placement: 'map_card',
        transport_type: 'beacon',
      });

      fireEvent.click(directionsLink);
      expect(gtagMock).toHaveBeenLastCalledWith('event', SHOP_MAP_CLICK_EVENT, {
        shop_id: 'shop-1',
        map_action: 'directions',
        destination_platform: 'google_maps',
        surface: 'shop_page',
        placement: 'map_card',
        transport_type: 'beacon',
      });

      // Verify none of the calls contained raw contact details
      const allPayloads = JSON.stringify(gtagMock.mock.calls);
      expect(allPayloads).not.toContain('66812345678');
      expect(allPayloads).not.toContain('facebook.com/chiangmaibikes');
      expect(allPayloads).not.toContain('maps.app.goo.gl');
    });
  });

  describe('ShopCard (search & location grids)', () => {
    it('tracks outbound phone/website clicks with surface and placement while excluding internal card actions', () => {
      acceptAllCookies();
      syncGAConsentState(true);
      gtagMock.mockClear();

      render(<ShopCard shop={makeShop()} trackingPlacement="search_results" />);

      fireEvent.click(screen.getByRole('link', { name: '+66 81-234-5678' }));
      expect(gtagMock).toHaveBeenCalledWith('event', SHOP_REFERRAL_CLICK_EVENT, {
        shop_id: 'shop-1',
        referral_channel: 'phone',
        destination_platform: 'phone',
        surface: 'shop_card',
        placement: 'search_results',
        transport_type: 'beacon',
      });

      fireEvent.click(screen.getByRole('link', { name: 'chiangmaibikes.com' }));
      expect(gtagMock).toHaveBeenLastCalledWith('event', SHOP_REFERRAL_CLICK_EVENT, {
        shop_id: 'shop-1',
        referral_channel: 'website',
        destination_platform: 'website',
        surface: 'shop_card',
        placement: 'search_results',
        transport_type: 'beacon',
      });

      // Internal card links do not emit referrals
      fireEvent.click(screen.getByRole('button', { name: /View Details/i }));
      fireEvent.click(screen.getByRole('button', { name: /Browse Bikes/i }));
      expect(gtagMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('Consent revocation and analytics failure resilience', () => {
    it('emits zero GA4 referral events after decline or mid-session revocation via Cookie Preferences while preserving links', () => {
      render(
        <>
          <GoogleAnalytics />
          <CookieConsentBanner />
          <MotorcycleDetails motorcycle={makeMotorcycle()} />
        </>
      );

      // Before consent: GA not loaded, runtime disable switch active, clicks emit no GA4 events
      expect(screen.queryByTestId('ga-script')).not.toBeInTheDocument();
      expect((window as any)[getGADisableKey('G-STAGE12345')]).toBe(true);
      gtagMock.mockClear();
      fireEvent.click(screen.getByRole('link', { name: /Call Shop/i }));
      expect(gtagMock).not.toHaveBeenCalled();

      // Accept all via banner
      fireEvent.click(screen.getByRole('button', { name: /Accept All/i }));
      expect(screen.getByTestId('ga-script')).toHaveAttribute('data-ga-id', 'G-STAGE12345');
      expect((window as any)[getGADisableKey('G-STAGE12345')]).toBe(false);
      gtagMock.mockClear();

      // Opted-in click emits event
      fireEvent.click(screen.getByRole('link', { name: /Call Shop/i }));
      expect(gtagMock).toHaveBeenCalledWith(
        'event',
        SHOP_REFERRAL_CLICK_EVENT,
        expect.objectContaining({ shop_id: 'shop-1', referral_channel: 'phone' })
      );

      // Reopen Cookie Preferences and revoke consent
      gtagMock.mockClear();
      fireEvent(window, new CustomEvent('openCookiePreferences'));
      fireEvent.click(screen.getByRole('button', { name: /Decline All/i }));

      expect(screen.queryByTestId('ga-script')).not.toBeInTheDocument();
      expect((window as any)[getGADisableKey('G-STAGE12345')]).toBe(true);
      expect(gtagMock).toHaveBeenCalledWith('consent', 'update', {
        analytics_storage: 'denied',
      });
      gtagMock.mockClear();

      // Clicking after revocation emits zero GA4 events and link href remains intact
      const callLink = screen.getByRole('link', { name: /Call Shop/i });
      expect(callLink).toHaveAttribute('href', 'tel:+66812345678');
      fireEvent.click(callLink);
      expect(gtagMock).not.toHaveBeenCalled();
    });

    it('keeps navigation intact even if gtag throws an error', () => {
      acceptAllCookies();
      syncGAConsentState(true);
      (window as any).gtag = jest.fn(() => {
        throw new Error('GA script error');
      });

      render(<MotorcycleDetails motorcycle={makeMotorcycle()} />);
      const websiteLink = screen.getByRole('link', { name: /Visit Website/i });

      expect(() => fireEvent.click(websiteLink)).not.toThrow();
      expect(websiteLink).toHaveAttribute('href', 'https://chiangmaibikes.com/');

      // Also verify openCookiePreferences helper is callable
      expect(() => openCookiePreferences()).not.toThrow();
      declineAllCookies();
    });
  });
});
