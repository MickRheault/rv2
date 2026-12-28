import { TextEncoder, TextDecoder } from 'util';
if (typeof globalThis.TextEncoder === 'undefined') {
  (globalThis as any).TextEncoder = TextEncoder;
}
if (typeof globalThis.TextDecoder === 'undefined') {
  (globalThis as any).TextDecoder = TextDecoder;
}

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import ShopDetails from '@/components/shop/ShopDetails';
import TourLeadModal from '@/components/shop/TourLeadModal';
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
    const checkBtn = screen.getByRole('button', { name: 'Check availability' });
    fireEvent.click(checkBtn);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Escape closes modal
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Reopen and test client validation + live error clearing
    fireEvent.click(checkBtn);
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Your name/i)).toHaveAttribute('autocomplete', 'name');
    expect(screen.getByLabelText(/^Email/i)).toHaveAttribute('autocomplete', 'email');
    expect(screen.getByLabelText(/Phone \/ WhatsApp/i)).toHaveAttribute('autocomplete', 'tel');

    // Message is collapsed by default and expands on toggle
    expect(screen.queryByLabelText(/^Message/i)).not.toBeInTheDocument();
    const messageToggle = screen.getByRole('button', {
      name: /Add a question or bike preference/i,
    });
    expect(messageToggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(messageToggle);
    expect(messageToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText(/^Message/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Send free inquiry' }));
    expect(screen.getByText('Your name is required')).toBeInTheDocument();

    // Live error clearing when typing
    fireEvent.change(screen.getByLabelText(/Your name/i), { target: { value: 'Alex Rider' } });
    expect(screen.queryByText('Your name is required')).not.toBeInTheDocument();

    // Date quick-pick + rider pill + multi-shop comparison opt-in
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    expect(screen.getByTestId('tour-lead-riders-value')).toHaveTextContent('2 riders');
    fireEvent.change(screen.getByLabelText(/^Email/i), { target: { value: 'alex@example.com' } });
    fireEvent.click(
      screen.getByLabelText(/Also check similar tour shops in Chiang Mai/i)
    );
    fireEvent.click(screen.getByLabelText(/I agree Global Moto Rentals/i));

    fireEvent.click(screen.getByRole('button', { name: 'Send free inquiry' }));

    await waitFor(() => {
      expect(screen.getByText('Inquiry sent!')).toBeInTheDocument();
      expect(screen.getByText('alex@example.com')).toBeInTheDocument();
      expect(screen.getByText('Yes (Chiang Mai)')).toBeInTheDocument();
    });

    const leadFetchCall = (global.fetch as jest.Mock).mock.calls.find(
      (call) => call[0] === '/api/tours/leads'
    );
    expect(leadFetchCall).toBeDefined();
    const submittedPayload = JSON.parse(leadFetchCall[1].body);
    expect(submittedPayload.riders).toBe(2);
    expect(submittedPayload.include_similar_shops).toBe(true);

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

  it('hydrates a static mixed-shop page at ?view=tours and #tours without hydration mismatch, then handles browser history navigation', async () => {
    const mixedShop = makeShop({
      motorcycle_rentals: [{ id: 'bike-1' }, { id: 'bike-2' }],
      tours: [makeTour()],
    });

    // 1. Static/SSR markup renders Motorcycles deterministically regardless of URL
    const { renderToString } = require('react-dom/server.node') as typeof import('react-dom/server');
    const ssrHtml = renderToString(<ShopDetails shop={mixedShop} />);
    expect(ssrHtml).toContain('data-testid="motorcycle-table"');

    // 2. Client opens static HTML at ?view=tours
    window.history.replaceState({}, '', '/shop/thailand/chiang-mai/chiang-mai-bikes?view=tours');
    const container = document.createElement('div');
    container.innerHTML = ssrHtml;
    document.body.appendChild(container);

    const consoleErrSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | null = null;
    try {
      await act(async () => {
        root = hydrateRoot(container, <ShopDetails shop={mixedShop} />);
      });

      const hydrationErrors = consoleErrSpy.mock.calls.filter((args) =>
        args.some((arg) => typeof arg === 'string' && /hydrat/i.test(arg))
      );
      expect(hydrationErrors).toHaveLength(0);

      // Post-hydration effect switches active tab to Tours
      await waitFor(() => {
        expect(screen.getByRole('tab', { name: /Tours/i })).toHaveAttribute(
          'aria-selected',
          'true'
        );
      });

      // Browser history back to ?view=motorcycles switches back to Motorcycles
      await act(async () => {
        window.history.pushState(
          {},
          '',
          '/shop/thailand/chiang-mai/chiang-mai-bikes?view=motorcycles'
        );
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      expect(screen.getByRole('tab', { name: /Motorcycles/i })).toHaveAttribute(
        'aria-selected',
        'true'
      );

      // Hash #tours navigation activates Tours tab
      await act(async () => {
        window.history.pushState({}, '', '/shop/thailand/chiang-mai/chiang-mai-bikes#tours');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      });
      expect(screen.getByRole('tab', { name: /Tours/i })).toHaveAttribute('aria-selected', 'true');
    } finally {
      if (root) {
        await act(async () => {
          root!.unmount();
        });
      }
      container.remove();
      consoleErrSpy.mockRestore();
    }
  });

  it('locks TourLeadModal while submitting and isolates async results by modal session', async () => {
    let resolveFirstRequest!: (value: any) => void;
    (global.fetch as jest.Mock).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFirstRequest = resolve;
        })
    );

    const onClose = jest.fn();
    const tourA = makeTour({ id: 'tour-a', name: 'Tour Alpha' });
    const tourB = makeTour({ id: 'tour-b', name: 'Tour Beta' });
    const shop = { id: 'shop-1', provider_name: 'Chiang Mai Bikes' };

    const { rerender } = render(
      <TourLeadModal
        isOpen={true}
        onClose={onClose}
        tour={tourA}
        shop={shop}
        sourcePage="/shop/thailand/chiang-mai/chiang-mai-bikes"
      />
    );

    const futureDate = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
    fireEvent.change(screen.getByLabelText(/Preferred start date/i), {
      target: { value: futureDate },
    });
    fireEvent.change(screen.getByLabelText(/Your name/i), { target: { value: 'Alex Rider' } });
    fireEvent.change(screen.getByLabelText(/^Email/i), { target: { value: 'alex@example.com' } });
    fireEvent.click(screen.getByLabelText(/I agree Global Moto Rentals/i));

    // Start submit (fetch remains pending)
    fireEvent.click(screen.getByRole('button', { name: 'Send free inquiry' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Sending/i })).toBeDisabled();
    });

    // Escape, close button, and backdrop are all blocked while submitting
    fireEvent.keyDown(document, { key: 'Escape' });
    const closeBtn = screen.getByRole('button', { name: 'Close availability dialog' });
    expect(closeBtn).toBeDisabled();
    fireEvent.click(closeBtn);
    const backdrop = document.querySelector('[aria-hidden="true"].fixed.inset-0') as HTMLElement;
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();

    // Even if parent switches to Tour Beta before Tour Alpha's fetch resolves,
    // the late response must NOT mark Tour Beta submitted or emit analytics.
    rerender(
      <TourLeadModal
        isOpen={true}
        onClose={onClose}
        tour={tourB}
        shop={shop}
        sourcePage="/shop/thailand/chiang-mai/chiang-mai-bikes"
      />
    );
    expect(screen.getByText('Tour Beta')).toBeInTheDocument();

    await act(async () => {
      resolveFirstRequest({
        ok: true,
        status: 201,
        json: async () => ({ accepted: true, id: 'stale-lead-id' }),
      });
    });

    // Tour Beta must still show the blank form, NOT the success screen
    expect(screen.queryByText('Inquiry sent!')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send free inquiry' })).toBeEnabled();
    expect(gtagMock).not.toHaveBeenCalledWith(
      'event',
      'tour_lead_submit',
      expect.anything()
    );
  });

  it('initializes focus and traps Tab/Shift+Tab inside the contact-only dialog', () => {
    const contactTour = makeTour({
      id: 'tour-contact-trap',
      name: 'Contact Trap Tour',
      booking_mode: 'contact_only',
      tour_prices: [],
      price_note: null,
    });

    render(
      <ShopDetails
        shop={makeShop({
          motorcycle_rentals: [],
          tours: [contactTour],
        })}
      />
    );

    const triggerBtn = screen.getByRole('button', { name: 'Contact shop to book' });
    triggerBtn.focus();
    fireEvent.click(triggerBtn);

    const dialog = screen.getByRole('dialog');
    expect(dialog.contains(document.activeElement)).toBe(true);

    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
      )
    );
    expect(focusables.length).toBeGreaterThanOrEqual(2);

    // Focus should initialize on the first focusable element inside the dialog
    expect(document.activeElement).toBe(focusables[0]);

    // Shift+Tab from first wraps to last
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(focusables[focusables.length - 1]);

    // Tab from last wraps back to first
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: false });
    expect(document.activeElement).toBe(focusables[0]);

    // Escape closes dialog and restores focus to trigger button
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(triggerBtn);
  });

  it('focuses the preferred start date input on open and clamps the rider stepper to 1..20', async () => {
    render(
      <TourLeadModal
        isOpen={true}
        onClose={jest.fn()}
        tour={makeTour()}
        shop={{ id: 'shop-1', provider_name: 'Chiang Mai Bikes', cityName: 'Chiang Mai' }}
        sourcePage="/shop/thailand/chiang-mai/chiang-mai-bikes"
      />
    );

    const dateInput = screen.getByLabelText(/Preferred start date/i);
    await waitFor(() => {
      expect(document.activeElement).toBe(dateInput);
    });

    const decBtn = screen.getByRole('button', { name: 'Decrease riders' });
    const incBtn = screen.getByRole('button', { name: 'Increase riders' });
    expect(decBtn).toBeDisabled();
    expect(screen.getByTestId('tour-lead-riders-value')).toHaveTextContent('1 rider');

    fireEvent.click(incBtn);
    expect(screen.getByTestId('tour-lead-riders-value')).toHaveTextContent('2 riders');
    expect(decBtn).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: '4+' }));
    expect(screen.getByTestId('tour-lead-riders-value')).toHaveTextContent('4 riders');
  });
});
