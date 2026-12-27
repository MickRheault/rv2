import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ShopDetails from '@/components/shop/ShopDetails';
import { acceptAllCookies, clearConsent } from '@/lib/analytics/consent';
import { getGADisableKey, syncGAConsentState } from '@/lib/analytics/gtag';
import type { PublicShopTour } from '@/lib/tours';

const replaceMock = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: jest.fn(),
    replace: replaceMock,
    prefetch: jest.fn(),
    back: jest.fn(),
    forward: jest.fn(),
    refresh: jest.fn(),
  }),
  useSearchParams: () => ({
    get: (key: string) =>
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get(key) : null,
    toString: () =>
      typeof window !== 'undefined' ? window.location.search.replace(/^\?/, '') : '',
  }),
  usePathname: () => '/shop/thailand/chiang-mai/chiang-mai-bikes',
  useParams: () => ({}),
}));

jest.mock('@/components/motorcycle/MotorcycleTable', () => ({
  __esModule: true,
  default: ({ motorcycles }: { motorcycles: any[] }) => (
    <div data-testid="motorcycle-table">Motorcycles count: {motorcycles.length}</div>
  ),
}));

jest.mock('@/components/shop/GoogleMap', () => ({
  __esModule: true,
  default: () => <div data-testid="google-map" />,
}));

function makeTour(overrides: Partial<PublicShopTour> = {}): PublicShopTour {
  return {
    id: 'tour-1',
    shop_id: 'shop-1',
    slug: 'chiang-mai-bikes-mae-hong-son',
    name: 'Mae Hong Son Loop',
    summary: 'Five days across northern mountain passes.',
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
        id: 'price-1',
        label: 'Rider with CB500X',
        amount: 1480,
        currency: 'USD',
        basis: 'rental_included',
        unit: 'per_person',
        is_from: true,
        sort_order: 0,
      },
    ],
    ...overrides,
  };
}

function makeShop(overrides: Record<string, any> = {}) {
  return {
    id: 'shop-1',
    slug: 'chiang-mai-bikes',
    provider_name: 'Chiang Mai Bikes',
    full_address: '123 Nimman Rd, Chiang Mai',
    business_description: 'Quality rentals and tours.',
    phone: '+66 81-234-5678',
    website: 'https://chiangmaibikes.com',
    rating: 4.8,
    review_count: 42,
    latitude: 18.7961,
    longitude: 98.9675,
    google_maps_url: null,
    place_id: null,
    cities: {
      name: 'Chiang Mai',
      provinces: {
        name: 'Chiang Mai',
        countries: { name: 'Thailand', code: 'TH' },
      },
    },
    business_statuses: null,
    rental_shop_inclusions: [],
    tours: [],
    rental_shop_service_locations: [],
    rental_shop_conditions: [],
    motorcycle_rentals: [],
    ...overrides,
  } as any;
}

describe('Shop Page Tours UI & Booking Flows', () => {
  const originalGaId = process.env.NEXT_PUBLIC_GA4_TRACKING_ID;
  let gtagMock: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    window.history.replaceState({}, '', '/shop/thailand/chiang-mai/chiang-mai-bikes');
    process.env.NEXT_PUBLIC_GA4_TRACKING_ID = 'G-TOURS12345';
    gtagMock = jest.fn();
    (window as any).gtag = gtagMock;
    delete (window as any)[getGADisableKey('G-TOURS12345')];
    clearConsent();
    acceptAllCookies();
    syncGAConsentState(true);
    gtagMock.mockClear();
  });

  afterAll(() => {
    process.env.NEXT_PUBLIC_GA4_TRACKING_ID = originalGaId;
  });

  it('keeps layout unchanged without tab switcher when shop has zero eligible tours', () => {
    const draftTour = makeTour({ id: 'draft-1', status: 'draft' });
    render(
      <ShopDetails
        shop={makeShop({
          motorcycle_rentals: [{ id: 'bike-1' }, { id: 'bike-2' }],
          tours: [draftTour],
        })}
      />
    );

    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Book a tour/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('motorcycle-table')).toBeInTheDocument();
    expect(screen.getByText('Rentals · 2')).toBeInTheDocument();
  });

  it('renders header badges, Book a tour CTA, and defaults to Motorcycles when fleet > 0', () => {
    const bikes = Array.from({ length: 52 }, (_, i) => ({ id: `bike-${i}` }));
    const tours = Array.from({ length: 9 }, (_, i) =>
      makeTour({ id: `tour-${i}`, name: `Guided Tour ${i + 1}`, tour_type: 'guided' })
    );

    render(<ShopDetails shop={makeShop({ motorcycle_rentals: bikes, tours })} />);

    expect(screen.getByText('Rentals · 52')).toBeInTheDocument();
    expect(screen.getByText('Guided tours · 9')).toBeInTheDocument();

    const bookAnchor = screen.getByRole('link', { name: 'Book a tour' });
    expect(bookAnchor).toHaveAttribute('href', '#tours');

    // Default tab is Motorcycles
    expect(screen.getByRole('tab', { name: /Motorcycles/i })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByTestId('motorcycle-table')).toBeInTheDocument();

    // Clicking Book a tour switches to Tours tab and updates URL
    fireEvent.click(bookAnchor);
    expect(screen.getByRole('tab', { name: /Tours/i })).toHaveAttribute('aria-selected', 'true');
    expect(replaceMock).toHaveBeenCalledWith(
      '/shop/thailand/chiang-mai/chiang-mai-bikes?view=tours',
      { scroll: false }
    );
    expect(screen.getByText('Guided Tour 1')).toBeInTheDocument();
  });

  it('defaults to Tours tab with Tours-only notice when fleet = 0 and tours > 0', () => {
    render(
      <ShopDetails
        shop={makeShop({
          motorcycle_rentals: [],
          tours: [makeTour()],
        })}
      />
    );

    expect(screen.queryByText(/Rentals ·/i)).not.toBeInTheDocument();
    expect(screen.getByText('Guided tours · 1')).toBeInTheDocument();
    expect(screen.getByText(/Tours-only operator/i)).toBeInTheDocument();
    expect(screen.queryByTestId('motorcycle-table')).not.toBeInTheDocument();
    expect(screen.getByText('Mae Hong Son Loop')).toBeInTheDocument();
  });

  it('honors initial ?view=tours URL state on mount', () => {
    window.history.replaceState({}, '', '/shop/thailand/chiang-mai/chiang-mai-bikes?view=tours');
    render(
      <ShopDetails
        shop={makeShop({
          motorcycle_rentals: [{ id: 'bike-1' }],
          tours: [makeTour()],
        })}
      />
    );

    expect(screen.getByRole('tab', { name: /Tours/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Mae Hong Son Loop')).toBeInTheDocument();
  });

  it('renders TourCard with verbatim price and populated tags only, omitting null fields and Details button', () => {
    window.history.replaceState({}, '', '/shop/thailand/chiang-mai/chiang-mai-bikes?view=tours');

    const minimalTour = makeTour({
      id: 'tour-minimal',
      name: 'Half Loop Ride',
      summary: null,
      distance_km: null,
      bike_included: null,
      tour_type: 'self_guided',
      riding: null,
      group_min: null,
      group_max: null,
      duration_days: 2,
      duration_nights: null,
      tour_prices: [],
      price_note: 'Custom quote',
    });

    const incompleteTour = makeTour({
      id: 'tour-incomplete',
      name: 'Should Stay Hidden',
      duration_days: null,
      duration_hours: null,
    });

    render(
      <ShopDetails
        shop={makeShop({
          motorcycle_rentals: [],
          tours: [makeTour(), minimalTour, incompleteTour],
        })}
      />
    );

    // Populated tour
    expect(screen.getByText('Mae Hong Son Loop')).toBeInTheDocument();
    expect(screen.getByText('5 days · 4 nights · 650 km')).toBeInTheDocument();
    expect(screen.getByText('From $1,480 per person')).toBeInTheDocument();
    expect(screen.getByText('Bike included')).toBeInTheDocument();
    expect(screen.getByText('2–8 riders')).toBeInTheDocument();

    // Minimal tour omits null distance/summary/bike_included
    expect(screen.getByText('Half Loop Ride')).toBeInTheDocument();
    expect(screen.getByText('Price on request')).toBeInTheDocument();
    expect(screen.getByText('Self-guided')).toBeInTheDocument();

    // Incomplete tour hidden by display gate
    expect(screen.queryByText('Should Stay Hidden')).not.toBeInTheDocument();

    // No Details button or placeholder images in v1
    expect(screen.queryByRole('button', { name: /Details/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('routes outbound_link, request_form modal lifecycle, and contact_only booking modes', async () => {
    const outboundTour = makeTour({
      id: 'tour-outbound',
      name: 'Outbound Tour',
      booking_mode: 'outbound_link',
      booking_url: 'https://chiangmaibikes.com/book/outbound',
    });
    const formTour = makeTour({
      id: 'tour-form',
      name: 'Lead Form Tour',
      booking_mode: 'request_form',
    });
    const contactTour = makeTour({
      id: 'tour-contact',
      name: 'Contact Only Tour',
      booking_mode: 'contact_only',
      tour_prices: [],
      price_note: null,
    });

    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ accepted: true, id: 'lead-123' }),
    });

    render(
      <ShopDetails
        shop={makeShop({
          motorcycle_rentals: [],
          tours: [outboundTour, formTour, contactTour],
        })}
      />
    );

    // 1. Outbound link
    const outboundLink = screen.getByRole('link', { name: /Book on Chiang Mai Bikes site/i });
    expect(outboundLink).toHaveAttribute('href', 'https://chiangmaibikes.com/book/outbound');
    expect(outboundLink).toHaveAttribute('target', '_blank');
    fireEvent.click(outboundLink);
    expect(gtagMock).toHaveBeenCalledWith(
      'event',
      'tour_outbound_click',
      expect.objectContaining({
        tour_id: 'tour-outbound',
        shop_id: 'shop-1',
        transport_type: 'beacon',
      })
    );

    // 2. Contact-only modal
    fireEvent.click(screen.getByRole('button', { name: 'Contact shop to book' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Contact Chiang Mai Bikes')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // 3. Request-form modal: open, Escape-to-close, reopen, validate, submit
    const bookBtn = screen.getByRole('button', { name: 'Book this tour' });
    fireEvent.click(bookBtn);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Escape closes modal
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Reopen and test client validation
    fireEvent.click(bookBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Send tour request' }));
    expect(screen.getByText('Your name is required')).toBeInTheDocument();

    // Fill valid fields and submit
    const futureDate = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
    fireEvent.change(screen.getByLabelText(/Preferred start date/i), {
      target: { value: futureDate },
    });
    fireEvent.change(screen.getByLabelText(/Number of riders/i), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/Your name/i), { target: { value: 'Alex Rider' } });
    fireEvent.change(screen.getByLabelText(/^Email/i), { target: { value: 'alex@example.com' } });
    fireEvent.click(screen.getByRole('checkbox'));

    fireEvent.click(screen.getByRole('button', { name: 'Send tour request' }));

    await waitFor(() => {
      expect(
        screen.getByText(
          /Chiang Mai Bikes — we've received your request for Lead Form Tour\. Expect a reply within 24 hours\./i
        )
      ).toBeInTheDocument();
    });

    expect(gtagMock).toHaveBeenCalledWith(
      'event',
      'tour_lead_submit',
      expect.objectContaining({
        tour_id: 'tour-form',
        shop_id: 'shop-1',
        riders: 2,
      })
    );
  });
});
