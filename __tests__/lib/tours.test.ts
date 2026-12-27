import {
  deriveShopType,
  escapeCsvCell,
  formatTourDuration,
  isTourPubliclyEligible,
  normalizeTourCurrency,
  parseLegacyTourDuration,
  parseLegacyTourPrice,
  resolveTourBookingAction,
  selectCardDisplayPrice,
  type TourPriceRow,
} from '@/lib/tours';

describe('Domain helpers, display gate & migration parsers (lib/tours.ts)', () => {
  describe('isTourPubliclyEligible', () => {
    const baseTour = {
      shop_id: 'shop-1',
      name: 'Mae Hong Son Loop',
      status: 'active',
      duration_days: 5,
      duration_hours: null,
      price_note: null,
      booking_mode: 'request_form',
      tour_prices: [
        {
          amount: 1480,
          currency: 'USD',
        },
      ],
    };

    it('passes for an active tour with duration and valid price row', () => {
      expect(isTourPubliclyEligible(baseTour)).toBe(true);
    });

    it('passes with duration_hours and price_note without structured prices', () => {
      expect(
        isTourPubliclyEligible({
          ...baseTour,
          duration_days: null,
          duration_hours: 4,
          tour_prices: [],
          price_note: 'Contact for group pricing',
        })
      ).toBe(true);
    });

    it('passes for contact_only tours even without prices or price_note', () => {
      expect(
        isTourPubliclyEligible({
          ...baseTour,
          tour_prices: [],
          price_note: null,
          booking_mode: 'contact_only',
        })
      ).toBe(true);
    });

    it('rejects draft or unavailable tours', () => {
      expect(isTourPubliclyEligible({ ...baseTour, status: 'draft' })).toBe(false);
      expect(isTourPubliclyEligible({ ...baseTour, status: 'unavailable' })).toBe(false);
    });

    it('rejects active tours missing both duration_days and duration_hours', () => {
      expect(
        isTourPubliclyEligible({
          ...baseTour,
          duration_days: null,
          duration_hours: null,
        })
      ).toBe(false);
    });

    it('rejects tours with zero or negative amounts and no price_note', () => {
      expect(
        isTourPubliclyEligible({
          ...baseTour,
          tour_prices: [{ amount: 0, currency: 'USD' }],
        })
      ).toBe(false);
      expect(
        isTourPubliclyEligible({
          ...baseTour,
          tour_prices: [{ amount: -100, currency: 'EUR' }],
        })
      ).toBe(false);
      expect(
        isTourPubliclyEligible({
          ...baseTour,
          tour_prices: [{ amount: 500, currency: '€' }],
        })
      ).toBe(false);
    });

    it('rejects tours with blank name or missing shop_id', () => {
      expect(isTourPubliclyEligible({ ...baseTour, name: '   ' })).toBe(false);
      expect(isTourPubliclyEligible({ ...baseTour, shop_id: '' })).toBe(false);
    });
  });

  describe('deriveShopType', () => {
    it('returns rental_only when fleet > 0 and tours = 0', () => {
      expect(deriveShopType(12, 0)).toBe('rental_only');
    });

    it('returns tour_operator when fleet = 0 and tours > 0', () => {
      expect(deriveShopType(0, 4)).toBe('tour_operator');
    });

    it('returns both when fleet > 0 and tours > 0', () => {
      expect(deriveShopType(52, 9)).toBe('both');
    });

    it('defaults to rental_only when both are 0', () => {
      expect(deriveShopType(0, 0)).toBe('rental_only');
    });
  });

  describe('selectCardDisplayPrice', () => {
    it('prefers lowest rental_included row over cheaper own_bike, pillion, and extra rows', () => {
      const prices: TourPriceRow[] = [
        {
          label: 'Pillion passenger',
          amount: 450,
          currency: 'USD',
          basis: 'pillion',
          unit: 'per_person',
          is_from: false,
          sort_order: 0,
        },
        {
          label: 'Own bike rider',
          amount: 790,
          currency: 'USD',
          basis: 'own_bike',
          unit: 'per_rider',
          is_from: false,
          sort_order: 1,
        },
        {
          label: 'Rider with CB500X',
          amount: 1480,
          currency: 'USD',
          basis: 'rental_included',
          unit: 'per_person',
          is_from: false,
          sort_order: 2,
        },
        {
          label: 'Rider with R1250GS',
          amount: 1990,
          currency: 'USD',
          basis: 'rental_included',
          unit: 'per_person',
          is_from: false,
          sort_order: 3,
        },
      ];

      const result = selectCardDisplayPrice(prices, null);
      expect(result.kind).toBe('priced');
      if (result.kind === 'priced') {
        expect(result.amount).toBe(1480);
        expect(result.currency).toBe('USD');
        expect(result.isFrom).toBe(true);
        expect(result.displayText).toBe('From $1,480 per person');
      }
    });

    it('omits "From " for a single non-from price row and adds it when is_from is true', () => {
      const exactPrice = selectCardDisplayPrice(
        [
          {
            label: 'Standard',
            amount: 250,
            currency: 'EUR',
            basis: 'rental_included',
            unit: 'per_rider',
            is_from: false,
          },
        ],
        null
      );
      expect(exactPrice.displayText).toBe('€250 per rider');

      const fromPrice = selectCardDisplayPrice(
        [
          {
            label: 'Starting tier',
            amount: 3500,
            currency: 'THB',
            basis: 'unknown',
            unit: 'per_day',
            is_from: true,
          },
        ],
        null
      );
      expect(fromPrice.displayText).toContain('From ');
      expect(fromPrice.displayText).toContain('3,500');
      expect(fromPrice.displayText).toContain('per day');
    });

    it('formats VND without conversion or daily division', () => {
      const vnd = selectCardDisplayPrice(
        [
          {
            label: 'Ha Giang 3-day',
            amount: 4500000,
            currency: 'VND',
            basis: 'rental_included',
            unit: 'per_person',
            is_from: false,
          },
        ],
        null
      );
      expect(vnd.kind).toBe('priced');
      expect(vnd.displayText).toContain('4,500,000');
      expect(vnd.displayText).toContain('per person');
    });

    it('returns Price on request with trimmed note when unpriced', () => {
      const result = selectCardDisplayPrice([], '  Custom quote by group size  ');
      expect(result).toEqual({
        kind: 'on_request',
        displayText: 'Price on request',
        note: 'Custom quote by group size',
      });
    });
  });

  describe('formatTourDuration & resolveTourBookingAction', () => {
    it('formats structured duration without inventing nights or hours', () => {
      expect(formatTourDuration({ duration_days: 5, duration_nights: 4 })).toBe(
        '5 days · 4 nights'
      );
      expect(formatTourDuration({ duration_days: 1, duration_nights: 1 })).toBe('1 day · 1 night');
      expect(formatTourDuration({ duration_days: 3, duration_nights: null })).toBe('3 days');
      expect(formatTourDuration({ duration_days: null, duration_hours: 4 })).toBe('4 hours');
      expect(formatTourDuration({ duration_days: null, duration_hours: 1 })).toBe('1 hour');
    });

    it('resolves outbound_link, contact_only, and request_form fallback', () => {
      expect(
        resolveTourBookingAction(
          { booking_mode: 'outbound_link', booking_url: 'https://shop.example.com/tour-1' },
          {}
        )
      ).toEqual({ mode: 'outbound_link', href: 'https://shop.example.com/tour-1' });

      // Invalid outbound URL falls back safely to request_form
      expect(
        resolveTourBookingAction(
          { booking_mode: 'outbound_link', booking_url: 'javascript:alert(1)' },
          {}
        )
      ).toEqual({ mode: 'request_form' });

      const contact = resolveTourBookingAction(
        { booking_mode: 'contact_only', booking_url: null },
        { phone: '+66 81 234 5678', website: 'https://shop.example.com' }
      );
      expect(contact.mode).toBe('contact_only');
      if (contact.mode === 'contact_only') {
        expect(contact.actions).toHaveLength(2);
      }
    });
  });

  describe('Migration parsing utilities', () => {
    it('normalizes messy currency symbols and whitespace to ISO-3 codes', () => {
      expect(normalizeTourCurrency('€  ')).toBe('EUR');
      expect(normalizeTourCurrency('฿')).toBe('THB');
      expect(normalizeTourCurrency('US$')).toBe('USD');
      expect(normalizeTourCurrency('£')).toBe('GBP');
      expect(normalizeTourCurrency('₫')).toBe('VND');
      expect(normalizeTourCurrency(' eur ')).toBe('EUR');
      expect(normalizeTourCurrency('invalid')).toBeNull();
    });

    it('extracts structured duration without inventing numbers for ambiguous strings', () => {
      expect(parseLegacyTourDuration('5 days / 4 nights')).toEqual({
        duration_days: 5,
        duration_nights: 4,
        duration_hours: null,
        duration_text: '5 days / 4 nights',
      });
      expect(parseLegacyTourDuration('Full day')).toEqual({
        duration_days: 1,
        duration_nights: null,
        duration_hours: null,
        duration_text: 'Full day',
      });
      expect(parseLegacyTourDuration('4 hrs')).toEqual({
        duration_days: null,
        duration_nights: null,
        duration_hours: 4,
        duration_text: '4 hrs',
      });
      expect(parseLegacyTourDuration('Half day')).toEqual({
        duration_days: null,
        duration_nights: null,
        duration_hours: null,
        duration_text: 'Half day',
      });
      expect(parseLegacyTourDuration('Varies')).toEqual({
        duration_days: null,
        duration_nights: null,
        duration_hours: null,
        duration_text: 'Varies',
      });
    });

    it('parses unambiguous single price with unit and routes ranges/multi-band strings to price_note', () => {
      const parsedSingle = parseLegacyTourPrice('From $1,480 per person', null);
      expect(parsedSingle.price_note).toBeNull();
      expect(parsedSingle.price).toEqual({
        label: 'From $1,480 per person',
        amount: 1480,
        currency: 'USD',
        basis: 'unknown',
        unit: 'per_person',
        is_from: true,
        source_text: 'From $1,480 per person',
      });

      const range = parseLegacyTourPrice('From $575 to $770', 'USD');
      expect(range.price).toBeNull();
      expect(range.price_note).toBe('From $575 to $770');

      const multiBand = parseLegacyTourPrice('€ 120 – 3 pers. € 165', '€  ');
      expect(multiBand.price).toBeNull();
      expect(multiBand.price_note).toBe('€ 120 – 3 pers. € 165');

      const unUnited = parseLegacyTourPrice('$200', 'USD');
      expect(unUnited.price).toBeNull();
      expect(unUnited.price_note).toBe('$200');
    });

    it('escapes formula-injection prefixes in CSV cells', () => {
      expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
      expect(escapeCsvCell('+1234')).toBe("'+1234");
      expect(escapeCsvCell('-50')).toBe("'-50");
      expect(escapeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
      expect(escapeCsvCell('Hello, "world"')).toBe('"Hello, ""world"""');
    });
  });
});
