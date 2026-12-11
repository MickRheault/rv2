import type { MouseEvent } from 'react';
import { dispatchGAEvent } from './gtag';

export type ReferralChannel = 'website' | 'phone' | 'social' | 'messaging';
export type MapChannel = 'map' | 'directions';

export type ShopOutboundEventName = 'shop_referral_click' | 'shop_map_click';

export type ReferralSurface =
  | 'shop_detail'
  | 'motorcycle_detail'
  | 'search_results'
  | 'country_page'
  | 'city_page'
  | 'shop_list';

export type ReferralPlacement =
  | 'header_cta'
  | 'contact_card'
  | 'shop_card'
  | 'location_map';

export interface ClassifiedReferralLink {
  eventName: 'shop_referral_click';
  channel: ReferralChannel;
  href: string;
  label: string;
  displayLabel: string;
  isExternal: boolean;
}

export interface ClassifiedMapLink {
  eventName: 'shop_map_click';
  channel: MapChannel;
  href: string;
  label: string;
  displayLabel: string;
  isExternal: true;
}

export type ClassifiedShopLink = ClassifiedReferralLink | ClassifiedMapLink;

export interface ShopReferralEventPayload {
  shop_id: string;
  channel: ReferralChannel;
  surface: ReferralSurface;
  placement: ReferralPlacement;
  motorcycle_id?: string;
}

export interface ShopMapEventPayload {
  shop_id: string;
  channel: MapChannel;
  surface: ReferralSurface;
  placement: ReferralPlacement;
  motorcycle_id?: string;
}

export interface TrackShopReferralParams {
  shopId: string | null | undefined;
  channel: ReferralChannel;
  surface: ReferralSurface;
  placement: ReferralPlacement;
  motorcycleId?: string | null;
}

export interface TrackShopMapParams {
  shopId: string | null | undefined;
  channel: MapChannel;
  surface: ReferralSurface;
  placement: ReferralPlacement;
  motorcycleId?: string | null;
}

const VALID_REFERRAL_CHANNELS: ReadonlySet<ReferralChannel> = new Set([
  'website',
  'phone',
  'social',
  'messaging',
]);

const VALID_MAP_CHANNELS: ReadonlySet<MapChannel> = new Set([
  'map',
  'directions',
]);

function hostMatches(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

function isGoogleMapsUrl(hostname: string, pathname: string): boolean {
  if (hostMatches(hostname, 'maps.app.goo.gl')) return true;
  if (/^maps\.google\.[a-z.]+$/.test(hostname)) return true;
  if (hostname === 'goo.gl' && (pathname === '/maps' || pathname.startsWith('/maps/'))) return true;
  if (/^google\.[a-z.]+$/.test(hostname) && (pathname === '/maps' || pathname.startsWith('/maps/'))) {
    return true;
  }
  return false;
}

/**
 * Classifies a shop phone number into a native `tel:` link for referral tracking.
 * Returns null if the phone value is blank or contains no dialable digits.
 */
export function classifyShopPhone(rawPhone: string | null | undefined): ClassifiedReferralLink | null {
  if (!rawPhone) return null;
  const trimmed = rawPhone.trim();
  if (!trimmed) return null;

  const withoutScheme = /^tel:/i.test(trimmed) ? trimmed.slice(4).trim() : trimmed;
  if (!withoutScheme || !/\d/.test(withoutScheme)) return null;

  return {
    eventName: 'shop_referral_click',
    channel: 'phone',
    href: `tel:${withoutScheme}`,
    label: 'Call Shop',
    displayLabel: withoutScheme,
    isExternal: false,
  };
}

/**
 * Classifies an existing shop outbound link (`website`, social, messaging, `tel:`, `mailto:`,
 * or Google Maps URL) into a safe normalized href, channel, event type, and accurate UI label.
 * Returns null for empty, internal/relative, or unsafe links (e.g. `javascript:`, `data:`).
 */
export function classifyShopLink(rawUrl: string | null | undefined): ClassifiedShopLink | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Reject relative paths, fragments, and query-only strings (internal navigation)
  if (/^(\/|\.|#|\?)/.test(trimmed)) return null;

  const lower = trimmed.toLowerCase();

  if (lower.startsWith('tel:')) {
    return classifyShopPhone(trimmed);
  }

  if (lower.startsWith('mailto:')) {
    const address = trimmed.slice(7).trim();
    if (!address || !address.includes('@')) return null;
    return {
      eventName: 'shop_referral_click',
      channel: 'messaging',
      href: `mailto:${address}`,
      label: 'Email Shop',
      displayLabel: address,
      isExternal: false,
    };
  }

  if (lower.startsWith('sms:')) {
    const target = trimmed.slice(4).trim();
    if (!target || !/\d/.test(target)) return null;
    return {
      eventName: 'shop_referral_click',
      channel: 'messaging',
      href: `sms:${target}`,
      label: 'Text Shop',
      displayLabel: target,
      isExternal: false,
    };
  }

  if (lower.startsWith('whatsapp:')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'messaging',
      href: trimmed,
      label: 'Message on WhatsApp',
      displayLabel: 'WhatsApp',
      isExternal: true,
    };
  }

  if (lower.startsWith('line:')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'messaging',
      href: trimmed,
      label: 'Message on LINE',
      displayLabel: 'LINE',
      isExternal: true,
    };
  }

  if (lower.startsWith('tg:')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'messaging',
      href: trimmed,
      label: 'Message on Telegram',
      displayLabel: 'Telegram',
      isExternal: true,
    };
  }

  if (lower.startsWith('viber:')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'messaging',
      href: trimmed,
      label: 'Message on Viber',
      displayLabel: 'Viber',
      isExternal: true,
    };
  }

  if (lower.startsWith('weixin:')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'messaging',
      href: trimmed,
      label: 'Message on WeChat',
      displayLabel: 'WeChat',
      isExternal: true,
    };
  }

  // Reject any other explicit non-HTTP(S) scheme (e.g. javascript:, data:, blob:, vbscript:, file:)
  const hasScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed);
  if (hasScheme && !/^https?:/i.test(trimmed)) {
    return null;
  }

  // Allow bare hostnames like "www.example.com" or "instagram.com/shop" without spaces
  let candidate = trimmed;
  if (!hasScheme) {
    if (/\s/.test(trimmed) || !trimmed.includes('.')) return null;
    candidate = `https://${trimmed}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (!hostname || !hostname.includes('.')) return null;

  const pathname = parsed.pathname.toLowerCase();
  const displayUrl = parsed.href.replace(/^https?:\/\//i, '');

  // Google Maps URLs route to separate shop_map_click event
  if (isGoogleMapsUrl(hostname, pathname)) {
    const isDirections = pathname.includes('/dir');
    return {
      eventName: 'shop_map_click',
      channel: isDirections ? 'directions' : 'map',
      href: parsed.href,
      label: isDirections ? 'Get Directions' : 'View on Google Maps',
      displayLabel: isDirections ? 'Get Directions' : 'Google Maps',
      isExternal: true,
    };
  }

  // Messaging platforms
  if (hostMatches(hostname, 'wa.me') || hostMatches(hostname, 'whatsapp.com')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'messaging',
      href: parsed.href,
      label: 'Message on WhatsApp',
      displayLabel: displayUrl,
      isExternal: true,
    };
  }

  if (
    hostMatches(hostname, 'line.me') ||
    hostMatches(hostname, 'lin.ee') ||
    hostMatches(hostname, 'line.naver.jp')
  ) {
    return {
      eventName: 'shop_referral_click',
      channel: 'messaging',
      href: parsed.href,
      label: 'Message on LINE',
      displayLabel: displayUrl,
      isExternal: true,
    };
  }

  if (
    hostMatches(hostname, 'm.me') ||
    hostMatches(hostname, 'messenger.com') ||
    ((hostMatches(hostname, 'facebook.com') || hostMatches(hostname, 'fb.com')) &&
      (pathname.startsWith('/messages') || pathname.startsWith('/msg')))
  ) {
    return {
      eventName: 'shop_referral_click',
      channel: 'messaging',
      href: parsed.href,
      label: 'Message on Messenger',
      displayLabel: displayUrl,
      isExternal: true,
    };
  }

  if (
    hostMatches(hostname, 't.me') ||
    hostMatches(hostname, 'telegram.me') ||
    hostMatches(hostname, 'telegram.dog') ||
    hostMatches(hostname, 'telegram.org')
  ) {
    return {
      eventName: 'shop_referral_click',
      channel: 'messaging',
      href: parsed.href,
      label: 'Message on Telegram',
      displayLabel: displayUrl,
      isExternal: true,
    };
  }

  if (hostMatches(hostname, 'viber.com')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'messaging',
      href: parsed.href,
      label: 'Message on Viber',
      displayLabel: displayUrl,
      isExternal: true,
    };
  }

  if (hostMatches(hostname, 'wechat.com') || hostMatches(hostname, 'weixin.qq.com')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'messaging',
      href: parsed.href,
      label: 'Message on WeChat',
      displayLabel: displayUrl,
      isExternal: true,
    };
  }

  if (hostMatches(hostname, 'zalo.me')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'messaging',
      href: parsed.href,
      label: 'Message on Zalo',
      displayLabel: displayUrl,
      isExternal: true,
    };
  }

  if (hostMatches(hostname, 'open.kakao.com') || hostMatches(hostname, 'pf.kakao.com')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'messaging',
      href: parsed.href,
      label: 'Message on KakaoTalk',
      displayLabel: displayUrl,
      isExternal: true,
    };
  }

  // Social platforms
  if (
    hostMatches(hostname, 'facebook.com') ||
    hostMatches(hostname, 'fb.com') ||
    hostMatches(hostname, 'fb.me')
  ) {
    return {
      eventName: 'shop_referral_click',
      channel: 'social',
      href: parsed.href,
      label: 'Visit Facebook',
      displayLabel: displayUrl,
      isExternal: true,
    };
  }

  if (hostMatches(hostname, 'instagram.com') || hostMatches(hostname, 'instagr.am')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'social',
      href: parsed.href,
      label: 'Visit Instagram',
      displayLabel: displayUrl,
      isExternal: true,
    };
  }

  if (hostMatches(hostname, 'tiktok.com')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'social',
      href: parsed.href,
      label: 'Visit TikTok',
      displayLabel: displayUrl,
      isExternal: true,
    };
  }

  if (hostMatches(hostname, 'youtube.com') || hostMatches(hostname, 'youtu.be')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'social',
      href: parsed.href,
      label: 'Visit YouTube',
      displayLabel: displayUrl,
      isExternal: true,
    };
  }

  if (hostMatches(hostname, 'x.com') || hostMatches(hostname, 'twitter.com')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'social',
      href: parsed.href,
      label: 'Visit X',
      displayLabel: displayUrl,
      isExternal: true,
    };
  }

  if (hostMatches(hostname, 'linkedin.com')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'social',
      href: parsed.href,
      label: 'Visit LinkedIn',
      displayLabel: displayUrl,
      isExternal: true,
    };
  }

  if (hostMatches(hostname, 'threads.net')) {
    return {
      eventName: 'shop_referral_click',
      channel: 'social',
      href: parsed.href,
      label: 'Visit Threads',
      displayLabel: displayUrl,
      isExternal: true,
    };
  }

  // Standard shop website
  return {
    eventName: 'shop_referral_click',
    channel: 'website',
    href: parsed.href,
    label: 'Visit Website',
    displayLabel: displayUrl,
    isExternal: true,
  };
}

/**
 * Emits a single consented GA4 `shop_referral_click` event containing only stable
 * non-PII identifiers (never raw URLs, phone numbers, emails, handles, or shop names).
 */
export function trackShopReferralClick({
  shopId,
  channel,
  surface,
  placement,
  motorcycleId,
}: TrackShopReferralParams): boolean {
  const normalizedShopId = shopId?.trim();
  if (!normalizedShopId || !VALID_REFERRAL_CHANNELS.has(channel)) {
    return false;
  }

  const payload: Record<string, string> = {
    shop_id: normalizedShopId,
    channel,
    surface,
    placement,
  };

  const normalizedMotorcycleId = motorcycleId?.trim();
  if (normalizedMotorcycleId) {
    payload.motorcycle_id = normalizedMotorcycleId;
  }

  return dispatchGAEvent('shop_referral_click', payload);
}

/**
 * Emits a single consented GA4 `shop_map_click` event for Google Maps / Directions
 * activations, kept strictly separate from `shop_referral_click`.
 */
export function trackShopMapClick({
  shopId,
  channel,
  surface,
  placement,
  motorcycleId,
}: TrackShopMapParams): boolean {
  const normalizedShopId = shopId?.trim();
  if (!normalizedShopId || !VALID_MAP_CHANNELS.has(channel)) {
    return false;
  }

  const payload: Record<string, string> = {
    shop_id: normalizedShopId,
    channel,
    surface,
    placement,
  };

  const normalizedMotorcycleId = motorcycleId?.trim();
  if (normalizedMotorcycleId) {
    payload.motorcycle_id = normalizedMotorcycleId;
  }

  return dispatchGAEvent('shop_map_click', payload);
}

/**
 * Dispatches the appropriate GA4 event (`shop_referral_click` or `shop_map_click`)
 * for a pre-classified shop link.
 */
export function trackClassifiedShopLinkClick({
  link,
  shopId,
  surface,
  placement,
  motorcycleId,
}: {
  link: ClassifiedShopLink | null | undefined;
  shopId: string | null | undefined;
  surface: ReferralSurface;
  placement: ReferralPlacement;
  motorcycleId?: string | null;
}): boolean {
  if (!link) return false;

  if (link.eventName === 'shop_map_click') {
    return trackShopMapClick({
      shopId,
      channel: link.channel,
      surface,
      placement,
      motorcycleId,
    });
  }

  return trackShopReferralClick({
    shopId,
    channel: link.channel,
    surface,
    placement,
    motorcycleId,
  });
}

/**
 * Builds non-blocking `onClick` and middle-click `onAuxClick` handlers for native `<a>`
 * elements. Preserves native browser navigation, keyboard Enter activation, Cmd/Ctrl+click,
 * and middle-click new tabs without ever calling `preventDefault()` or throwing.
 */
export function createShopLinkActivationHandlers({
  link,
  shopId,
  surface,
  placement,
  motorcycleId,
  stopPropagation = false,
}: {
  link: ClassifiedShopLink;
  shopId: string | null | undefined;
  surface: ReferralSurface;
  placement: ReferralPlacement;
  motorcycleId?: string | null;
  stopPropagation?: boolean;
}) {
  return {
    onClick: (e: MouseEvent<HTMLAnchorElement>) => {
      if (stopPropagation) {
        e.stopPropagation();
      }
      trackClassifiedShopLinkClick({
        link,
        shopId,
        surface,
        placement,
        motorcycleId,
      });
    },
    onAuxClick: (e: MouseEvent<HTMLAnchorElement>) => {
      if (stopPropagation) {
        e.stopPropagation();
      }
      // Only track middle-click (new tab), never right-click context menu (button === 2)
      if (e.button === 1) {
        trackClassifiedShopLinkClick({
          link,
          shopId,
          surface,
          placement,
          motorcycleId,
        });
      }
    },
  };
}
