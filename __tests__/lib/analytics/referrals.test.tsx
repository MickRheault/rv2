import React from 'react';
import { render, act } from '@testing-library/react';
import {
  acceptAllCookies,
  clearConsent,
  declineAllCookies,
  setConsentPreferences,
} from '@/lib/analytics/consent';
import { canDispatchGAEvent } from '@/lib/analytics/gtag';
import {
  classifyShopLink,
  classifyShopPhone,
  trackClassifiedShopLinkClick,
  trackShopMapClick,
  trackShopReferralClick,
} from '@/lib/analytics/referrals';
import GoogleAnalytics from '@/components/analytics/GoogleAnalytics';

jest.mock('@next/third-parties/google', () => ({
  GoogleAnalytics: ({ gaId }: { gaId: string }) => (
    <div data-testid="next-ga-script" data-ga-id={gaId} />
  ),
}));

const ORIGINAL_GA_ID = process.env.NEXT_PUBLIC_GA4_TRACKING_ID;
const TEST_GA_ID = 'G-TESTREF258';

describe('Shop referral link classification and GA4 dispatch (#258)', () => {
  beforeEach(() => {
    localStorage.clear();
    process.env.NEXT_PUBLIC_GA4_TRACKING_ID = TEST_GA_ID;
    delete (window as any).gtag;
    delete (window as any).dataLayer;
    delete (window as any)[`ga-disable-${TEST_GA_ID}`];
  });

  afterAll(() => {
    if (ORIGINAL_GA_ID === undefined) {
      delete process.env.NEXT_PUBLIC_GA4_TRACKING_ID;
    } else {
      process.env.NEXT_PUBLIC_GA4_TRACKING_ID = ORIGINAL_GA_ID;
    }
  });

  describe('classifyShopPhone', () => {
    it('classifies valid phone numbers and strips duplicate tel: prefixes', () => {
      expect(classifyShopPhone('+66 81-234-5678')).toEqual({
        eventName: 'shop_referral_click',
        channel: 'phone',
        href: 'tel:+66 81-234-5678',
        label: 'Call Shop',
        displayLabel: '+66 81-234-5678',
        isExternal: false,
      });

      expect(classifyShopPhone('tel:+66812345678')).toEqual({
        eventName: 'shop_referral_click',
        channel: 'phone',
        href: 'tel:+66812345678',
        label: 'Call Shop',
        displayLabel: '+66812345678',
        isExternal: false,
      });
    });

    it('rejects empty, whitespace, and non-dialable phone strings', () => {
      expect(classifyShopPhone(null)).toBeNull();
      expect(classifyShopPhone('')).toBeNull();
      expect(classifyShopPhone('   ')).toBeNull();
      expect(classifyShopPhone('N/A')).toBeNull();
      expect(classifyShopPhone('tel:   ')).toBeNull();
    });
  });

  describe('classifyShopLink', () => {
    it('classifies standard websites including bare hostnames', () => {
      expect(classifyShopLink('https://patoymoto.com/rentals?bike=1')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'website',
        href: 'https://patoymoto.com/rentals?bike=1',
        label: 'Visit Website',
        isExternal: true,
      });

      expect(classifyShopLink('www.chiangmaibikes.com')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'website',
        href: 'https://www.chiangmaibikes.com/',
        label: 'Visit Website',
        isExternal: true,
      });
    });

    it('classifies social channels with accurate labels', () => {
      expect(classifyShopLink('https://www.facebook.com/patoymoto')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'social',
        label: 'Visit Facebook',
      });
      expect(classifyShopLink('https://fb.me/patoymoto')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'social',
        label: 'Visit Facebook',
      });
      expect(classifyShopLink('https://instagram.com/patoymoto')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'social',
        label: 'Visit Instagram',
      });
      expect(classifyShopLink('https://www.tiktok.com/@patoymoto')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'social',
        label: 'Visit TikTok',
      });
      expect(classifyShopLink('https://youtu.be/abc123')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'social',
        label: 'Visit YouTube',
      });
      expect(classifyShopLink('https://x.com/patoymoto')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'social',
        label: 'Visit X',
      });
      expect(classifyShopLink('https://www.linkedin.com/company/patoymoto')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'social',
        label: 'Visit LinkedIn',
      });
    });

    it('classifies messaging channels (URLs and schemes) with accurate labels', () => {
      expect(classifyShopLink('https://wa.me/66812345678')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'messaging',
        label: 'Message on WhatsApp',
      });
      expect(classifyShopLink('https://api.whatsapp.com/send?phone=66812345678')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'messaging',
        label: 'Message on WhatsApp',
      });
      expect(classifyShopLink('https://line.me/R/ti/p/@patoymoto')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'messaging',
        label: 'Message on LINE',
      });
      expect(classifyShopLink('https://lin.ee/abc123')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'messaging',
        label: 'Message on LINE',
      });
      expect(classifyShopLink('https://m.me/patoymoto')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'messaging',
        label: 'Message on Messenger',
      });
      expect(classifyShopLink('https://www.facebook.com/messages/t/patoymoto')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'messaging',
        label: 'Message on Messenger',
      });
      expect(classifyShopLink('https://t.me/patoymoto')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'messaging',
        label: 'Message on Telegram',
      });
      expect(classifyShopLink('https://zalo.me/84901234567')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'messaging',
        label: 'Message on Zalo',
      });
      expect(classifyShopLink('mailto:bookings@patoymoto.com')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'messaging',
        label: 'Email Shop',
        isExternal: false,
      });
      expect(classifyShopLink('tel:+66812345678')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'phone',
        label: 'Call Shop',
        isExternal: false,
      });
    });

    it('routes Google Maps URLs to shop_map_click instead of shop_referral_click', () => {
      expect(classifyShopLink('https://maps.app.goo.gl/abc123')).toMatchObject({
        eventName: 'shop_map_click',
        channel: 'map',
        label: 'View on Google Maps',
      });
      expect(classifyShopLink('https://www.google.com/maps/place/Patoy+Moto')).toMatchObject({
        eventName: 'shop_map_click',
        channel: 'map',
        label: 'View on Google Maps',
      });
      expect(
        classifyShopLink('https://www.google.com/maps/dir/?api=1&destination=13.75,100.5')
      ).toMatchObject({
        eventName: 'shop_map_click',
        channel: 'directions',
        label: 'Get Directions',
      });
    });

    it('does not misclassify lookalike domains as social or messaging', () => {
      expect(classifyShopLink('https://fakewhatsapp.com')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'website',
        label: 'Visit Website',
      });
      expect(classifyShopLink('https://notfacebook.com/shop')).toMatchObject({
        eventName: 'shop_referral_click',
        channel: 'website',
        label: 'Visit Website',
      });
    });

    it('returns null for empty, internal relative, or unsafe links', () => {
      expect(classifyShopLink(null)).toBeNull();
      expect(classifyShopLink('')).toBeNull();
      expect(classifyShopLink('   ')).toBeNull();
      expect(classifyShopLink('/shop/thailand/bangkok/patoy-moto')).toBeNull();
      expect(classifyShopLink('#contact')).toBeNull();
      expect(classifyShopLink('javascript:alert(1)')).toBeNull();
      expect(classifyShopLink('data:text/html,<script>alert(1)</script>')).toBeNull();
      expect(classifyShopLink('not a url at all')).toBeNull();
    });
  });

  describe('consent, readiness, revocation, failure isolation, and payload hygiene', () => {
    it('never sends before consent or after declining even if global window.gtag is already present', () => {
      const gtagMock = jest.fn();
      (window as any).gtag = gtagMock;

      // No consent recorded yet
      expect(
        trackShopReferralClick({
          shopId: 'shop-uuid-1',
          channel: 'website',
          surface: 'shop_detail',
          placement: 'header_cta',
        })
      ).toBe(false);
      expect(gtagMock).not.toHaveBeenCalled();

      // Explicitly declined
      declineAllCookies();
      expect(
        trackShopReferralClick({
          shopId: 'shop-uuid-1',
          channel: 'phone',
          surface: 'shop_detail',
          placement: 'contact_card',
        })
      ).toBe(false);
      expect(gtagMock).not.toHaveBeenCalled();

      // Partial consent with analytics disabled
      setConsentPreferences('partial', {
        analytics: false,
        marketing: true,
        functional: true,
      });
      expect(
        trackShopMapClick({
          shopId: 'shop-uuid-1',
          channel: 'map',
          surface: 'shop_detail',
          placement: 'location_map',
        })
      ).toBe(false);
      expect(gtagMock).not.toHaveBeenCalled();
    });

    it('checks consent on every activation and stops immediately after revocation even if window.gtag remains defined', () => {
      const gtagMock = jest.fn();
      (window as any).gtag = gtagMock;

      acceptAllCookies();
      expect(
        trackShopReferralClick({
          shopId: 'shop-uuid-1',
          channel: 'website',
          surface: 'shop_detail',
          placement: 'header_cta',
        })
      ).toBe(true);
      expect(gtagMock).toHaveBeenCalledTimes(1);

      // Revoke analytics consent while window.gtag stays on window
      declineAllCookies();
      expect(
        trackShopReferralClick({
          shopId: 'shop-uuid-1',
          channel: 'phone',
          surface: 'shop_detail',
          placement: 'contact_card',
        })
      ).toBe(false);
      expect(gtagMock).toHaveBeenCalledTimes(1);

      // Also test clearConsent()
      acceptAllCookies();
      expect(
        trackShopReferralClick({
          shopId: 'shop-uuid-1',
          channel: 'messaging',
          surface: 'motorcycle_detail',
          placement: 'shop_card',
          motorcycleId: 'bike-uuid-9',
        })
      ).toBe(true);
      expect(gtagMock).toHaveBeenCalledTimes(2);

      clearConsent();
      expect(
        trackShopMapClick({
          shopId: 'shop-uuid-1',
          channel: 'directions',
          surface: 'shop_detail',
          placement: 'location_map',
        })
      ).toBe(false);
      expect(gtagMock).toHaveBeenCalledTimes(2);
    });

    it('does not send when GA4 is unconfigured, placeholder, or window.gtag is not ready', () => {
      acceptAllCookies();

      // Consented + real GA ID, but window.gtag is not loaded yet -> do not send or create dataLayer
      expect(canDispatchGAEvent()).toBe(false);
      expect(
        trackShopReferralClick({
          shopId: 'shop-uuid-1',
          channel: 'website',
          surface: 'shop_detail',
          placement: 'header_cta',
        })
      ).toBe(false);
      expect((window as any).dataLayer).toBeUndefined();

      // Placeholder GA ID even when window.gtag exists
      const gtagMock = jest.fn();
      (window as any).gtag = gtagMock;
      process.env.NEXT_PUBLIC_GA4_TRACKING_ID = 'G-PLACEHOLDER123';
      expect(
        trackShopReferralClick({
          shopId: 'shop-uuid-1',
          channel: 'website',
          surface: 'shop_detail',
          placement: 'header_cta',
        })
      ).toBe(false);
      expect(gtagMock).not.toHaveBeenCalled();

      // Missing GA ID even when window.gtag exists
      delete process.env.NEXT_PUBLIC_GA4_TRACKING_ID;
      expect(
        trackShopReferralClick({
          shopId: 'shop-uuid-1',
          channel: 'website',
          surface: 'shop_detail',
          placement: 'header_cta',
        })
      ).toBe(false);
      expect(gtagMock).not.toHaveBeenCalled();
    });

    it('swallows gtag runtime errors so navigation is never disrupted', () => {
      acceptAllCookies();
      (window as any).gtag = jest.fn(() => {
        throw new Error('gtag blocked by extension');
      });

      expect(() =>
        trackShopReferralClick({
          shopId: 'shop-uuid-1',
          channel: 'website',
          surface: 'shop_detail',
          placement: 'header_cta',
        })
      ).not.toThrow();

      expect(
        trackShopReferralClick({
          shopId: 'shop-uuid-1',
          channel: 'website',
          surface: 'shop_detail',
          placement: 'header_cta',
        })
      ).toBe(false);
    });

    it('emits only clean structured parameters with no raw URLs, phone numbers, or generic GA fields', () => {
      acceptAllCookies();
      const gtagMock = jest.fn();
      (window as any).gtag = gtagMock;

      const link = classifyShopLink('https://wa.me/66812345678?text=Book%20Forza');
      trackClassifiedShopLinkClick({
        link,
        shopId: 'shop-uuid-42',
        surface: 'motorcycle_detail',
        placement: 'shop_card',
        motorcycleId: 'bike-uuid-99',
      });

      expect(gtagMock).toHaveBeenCalledTimes(1);
      expect(gtagMock).toHaveBeenCalledWith('event', 'shop_referral_click', {
        shop_id: 'shop-uuid-42',
        channel: 'messaging',
        surface: 'motorcycle_detail',
        placement: 'shop_card',
        motorcycle_id: 'bike-uuid-99',
      });

      const [, eventName, payload] = gtagMock.mock.calls[0];
      expect(eventName).toBe('shop_referral_click');
      expect(Object.keys(payload).sort()).toEqual([
        'channel',
        'motorcycle_id',
        'placement',
        'shop_id',
        'surface',
      ]);
      expect(JSON.stringify(payload)).not.toContain('wa.me');
      expect(JSON.stringify(payload)).not.toContain('66812345678');

      // When motorcycleId is absent, key is omitted completely
      gtagMock.mockClear();
      trackShopReferralClick({
        shopId: 'shop-uuid-42',
        channel: 'phone',
        surface: 'shop_detail',
        placement: 'header_cta',
      });
      expect(gtagMock).toHaveBeenCalledWith('event', 'shop_referral_click', {
        shop_id: 'shop-uuid-42',
        channel: 'phone',
        surface: 'shop_detail',
        placement: 'header_cta',
      });
      expect('motorcycle_id' in gtagMock.mock.calls[0][2]).toBe(false);
      expect('event_category' in gtagMock.mock.calls[0][2]).toBe(false);
      expect('event_label' in gtagMock.mock.calls[0][2]).toBe(false);
    });

    it('refuses to send when shopId is missing or blank', () => {
      acceptAllCookies();
      const gtagMock = jest.fn();
      (window as any).gtag = gtagMock;

      expect(
        trackShopReferralClick({
          shopId: '',
          channel: 'website',
          surface: 'shop_detail',
          placement: 'header_cta',
        })
      ).toBe(false);
      expect(
        trackShopMapClick({
          shopId: '   ',
          channel: 'map',
          surface: 'shop_detail',
          placement: 'location_map',
        })
      ).toBe(false);
      expect(gtagMock).not.toHaveBeenCalled();
    });

    it('syncs GoogleAnalytics component loading and ga-disable flag across grant and revocation', () => {
      const { queryByTestId } = render(<GoogleAnalytics />);

      expect(queryByTestId('next-ga-script')).not.toBeInTheDocument();
      expect((window as any)[`ga-disable-${TEST_GA_ID}`]).toBe(true);

      act(() => {
        acceptAllCookies();
      });
      expect(queryByTestId('next-ga-script')).toBeInTheDocument();
      expect((window as any)[`ga-disable-${TEST_GA_ID}`]).toBe(false);

      // Simulate gtag having loaded while consented, then user revokes
      const gtagMock = jest.fn();
      (window as any).gtag = gtagMock;

      act(() => {
        declineAllCookies();
      });

      expect(queryByTestId('next-ga-script')).not.toBeInTheDocument();
      expect((window as any)[`ga-disable-${TEST_GA_ID}`]).toBe(true);
      expect(
        trackShopReferralClick({
          shopId: 'shop-uuid-1',
          channel: 'website',
          surface: 'shop_detail',
          placement: 'header_cta',
        })
      ).toBe(false);
      expect(gtagMock).not.toHaveBeenCalled();
    });
  });
});
