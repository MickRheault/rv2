import { isAnalyticsConsentGranted } from './consent';
import { gtag } from './gtag';
import { sendReferralTallyBeacon } from './referral-tally';

export const SHOP_REFERRAL_CLICK_EVENT = 'shop_referral_click' as const;
export const SHOP_MAP_CLICK_EVENT = 'shop_map_click' as const;

export type ReferralChannel = 'phone' | 'website' | 'messaging' | 'social' | 'email';

export type MapAction = 'open_map' | 'directions';

export type DestinationPlatform =
  | 'phone'
  | 'email'
  | 'website'
  | 'whatsapp'
  | 'messenger'
  | 'line'
  | 'telegram'
  | 'zalo'
  | 'viber'
  | 'signal'
  | 'kakaotalk'
  | 'wechat'
  | 'facebook'
  | 'instagram'
  | 'tiktok'
  | 'x'
  | 'youtube'
  | 'linkedin'
  | 'threads'
  | 'pinterest'
  | 'vk'
  | 'google_maps'
  | 'apple_maps';

export type ReferralSurface = 'bike_listing' | 'shop_page' | 'shop_card';

export type ReferralPlacement =
  | 'shop_sidebar'
  | 'header'
  | 'contact_info'
  | 'map_card'
  | 'search_results'
  | 'country_grid'
  | 'city_grid'
  | 'card'
  | 'shop_tour_card';

export type ClassifiedDestination =
  | {
      kind: 'referral';
      channel: ReferralChannel;
      platform: DestinationPlatform;
      actionLabel: string;
      href: string;
      external: boolean;
    }
  | {
      kind: 'map';
      mapAction: MapAction;
      platform: 'google_maps' | 'apple_maps';
      actionLabel: string;
      href: string;
      external: true;
    }
  | {
      kind: 'internal';
      href: string;
    }
  | {
      kind: 'unsupported';
    };

export interface ShopContactAction {
  source: 'phone' | 'website';
  classification: Extract<ClassifiedDestination, { kind: 'referral' | 'map' }>;
  href: string;
  actionLabel: string;
  displayText: string;
  external: boolean;
}

export interface ReferralTrackingContext {
  shopId?: string | null;
  surface: ReferralSurface;
  placement?: ReferralPlacement;
  listingId?: string | null;
}

export interface ShopReferralEventParams {
  shop_id: string;
  referral_channel: ReferralChannel;
  destination_platform: DestinationPlatform;
  surface: ReferralSurface;
  placement?: ReferralPlacement;
  listing_id?: string;
  transport_type: 'beacon';
}

export interface ShopMapEventParams {
  shop_id: string;
  map_action: MapAction;
  destination_platform: 'google_maps' | 'apple_maps';
  surface: ReferralSurface;
  placement?: ReferralPlacement;
  listing_id?: string;
  transport_type: 'beacon';
}

const INTERNAL_HOSTS = new Set([
  'globalmotorentals.com',
  'www.globalmotorentals.com',
]);

function matchesDomain(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

function matchesAnyDomain(hostname: string, domains: readonly string[]): boolean {
  return domains.some((domain) => matchesDomain(hostname, domain));
}

function getConfiguredSiteHost(): string | null {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!siteUrl) return null;
  try {
    return new URL(siteUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isInternalHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  if (INTERNAL_HOSTS.has(normalized)) return true;

  const configuredHost = getConfiguredSiteHost();
  if (configuredHost && normalized === configuredHost) return true;

  if (typeof window !== 'undefined' && window.location?.hostname) {
    if (normalized === window.location.hostname.toLowerCase()) {
      return true;
    }
  }

  return false;
}

/**
 * Normalize a raw phone value into a safe, dialable `tel:` URI.
 * Returns null if the input does not contain any digits.
 */
export function normalizePhoneHref(rawPhone: string | null | undefined): string | null {
  if (!rawPhone) return null;
  const trimmed = rawPhone.trim();
  if (!trimmed) return null;

  const withoutScheme = trimmed.replace(/^tel:/i, '').trim();
  const hasLeadingPlus = withoutScheme.startsWith('+');
  const digitsOnly = withoutScheme.replace(/[^\d]/g, '');

  if (digitsOnly.length < 3) {
    return null;
  }

  return `tel:${hasLeadingPlus ? '+' : ''}${digitsOnly}`;
}

/**
 * Normalize an external URL string safely.
 * Rejects dangerous protocols (`javascript:`, `data:`, `vbscript:`) and blank inputs.
 * Preserves `http:`, `https:`, `tel:`, `mailto:`, and recognized messaging deep-link schemes.
 */
export function normalizeOutboundUrl(rawValue: string | null | undefined): string | null {
  if (!rawValue) return null;
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  // Relative paths are internal links, not external URLs
  if (trimmed.startsWith('/') || trimmed.startsWith('#') || trimmed.startsWith('?')) {
    return trimmed;
  }

  // Handle tel: directly
  if (/^tel:/i.test(trimmed)) {
    return normalizePhoneHref(trimmed);
  }

  // Handle mailto:
  if (/^mailto:/i.test(trimmed)) {
    const address = trimmed.slice('mailto:'.length).split('?')[0].trim();
    return address.includes('@') ? `mailto:${address}` : null;
  }

  // Handle explicit messaging app deep links
  if (/^(whatsapp|tg|line|viber):/i.test(trimmed)) {
    return trimmed;
  }

  // Reject any other non-http(s) explicit scheme (javascript:, data:, vbscript:, file:, etc.)
  const explicitSchemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z\d+\-.]*):/);
  if (explicitSchemeMatch) {
    const scheme = explicitSchemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      return null;
    }
  }

  const candidate = explicitSchemeMatch ? trimmed : `https://${trimmed}`;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    // Require a dot in the hostname (or localhost for local dev) so plain words like "N/A" don't become URLs
    if (!parsed.hostname || (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost')) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function isGoogleMapsUrl(hostname: string, pathname: string): boolean {
  if (matchesAnyDomain(hostname, ['maps.app.goo.gl', 'g.page'])) {
    return true;
  }

  if (matchesDomain(hostname, 'goo.gl') && pathname.toLowerCase().startsWith('/maps')) {
    return true;
  }

  if (hostname.startsWith('maps.google.')) {
    return true;
  }

  const isGoogleDomain =
    hostname === 'google.com' ||
    hostname.endsWith('.google.com') ||
    /^(?:www\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(hostname);

  if (isGoogleDomain && pathname.toLowerCase().startsWith('/maps')) {
    return true;
  }

  return false;
}

function isGoogleMapsDirections(pathname: string, searchParams: URLSearchParams): boolean {
  const lowerPath = pathname.toLowerCase();
  return (
    lowerPath.startsWith('/maps/dir') ||
    searchParams.has('daddr') ||
    (searchParams.has('destination') && lowerPath.includes('dir'))
  );
}

/**
 * Single authoritative destination classifier shared across UI labeling and analytics.
 * Classifies strictly by destination URL/scheme — never by DB column name or button label.
 */
export function classifyOutboundDestination(
  rawDestination: string | null | undefined,
  options?: { treatAsPhone?: boolean }
): ClassifiedDestination {
  if (!rawDestination || !rawDestination.trim()) {
    return { kind: 'unsupported' };
  }

  if (options?.treatAsPhone) {
    const phoneHref = normalizePhoneHref(rawDestination);
    if (!phoneHref) return { kind: 'unsupported' };
    return {
      kind: 'referral',
      channel: 'phone',
      platform: 'phone',
      actionLabel: 'Call Shop',
      href: phoneHref,
      external: false,
    };
  }

  const normalized = normalizeOutboundUrl(rawDestination);
  if (!normalized) {
    return { kind: 'unsupported' };
  }

  if (normalized.startsWith('/') || normalized.startsWith('#') || normalized.startsWith('?')) {
    return { kind: 'internal', href: normalized };
  }

  if (normalized.startsWith('tel:')) {
    return {
      kind: 'referral',
      channel: 'phone',
      platform: 'phone',
      actionLabel: 'Call Shop',
      href: normalized,
      external: false,
    };
  }

  if (normalized.startsWith('mailto:')) {
    return {
      kind: 'referral',
      channel: 'email',
      platform: 'email',
      actionLabel: 'Email Shop',
      href: normalized,
      external: false,
    };
  }

  if (/^whatsapp:/i.test(normalized)) {
    return {
      kind: 'referral',
      channel: 'messaging',
      platform: 'whatsapp',
      actionLabel: 'Message on WhatsApp',
      href: normalized,
      external: true,
    };
  }

  if (/^tg:/i.test(normalized)) {
    return {
      kind: 'referral',
      channel: 'messaging',
      platform: 'telegram',
      actionLabel: 'Message on Telegram',
      href: normalized,
      external: true,
    };
  }

  if (/^line:/i.test(normalized)) {
    return {
      kind: 'referral',
      channel: 'messaging',
      platform: 'line',
      actionLabel: 'Message on LINE',
      href: normalized,
      external: true,
    };
  }

  if (/^viber:/i.test(normalized)) {
    return {
      kind: 'referral',
      channel: 'messaging',
      platform: 'viber',
      actionLabel: 'Message on Viber',
      href: normalized,
      external: true,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return { kind: 'unsupported' };
  }

  const hostname = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname;

  if (isInternalHostname(hostname)) {
    return { kind: 'internal', href: normalized };
  }

  // Maps & Directions (always separate from Referral Clicks)
  if (isGoogleMapsUrl(hostname, pathname)) {
    const mapAction: MapAction = isGoogleMapsDirections(pathname, parsed.searchParams)
      ? 'directions'
      : 'open_map';
    return {
      kind: 'map',
      mapAction,
      platform: 'google_maps',
      actionLabel: mapAction === 'directions' ? 'Get Directions' : 'View on Google Maps',
      href: normalized,
      external: true,
    };
  }

  if (matchesDomain(hostname, 'maps.apple.com')) {
    const mapAction: MapAction = parsed.searchParams.has('daddr') ? 'directions' : 'open_map';
    return {
      kind: 'map',
      mapAction,
      platform: 'apple_maps',
      actionLabel: mapAction === 'directions' ? 'Get Directions' : 'Open in Apple Maps',
      href: normalized,
      external: true,
    };
  }

  // Recognizable messaging destinations
  if (matchesAnyDomain(hostname, ['wa.me', 'whatsapp.com'])) {
    return {
      kind: 'referral',
      channel: 'messaging',
      platform: 'whatsapp',
      actionLabel: 'Message on WhatsApp',
      href: normalized,
      external: true,
    };
  }

  if (
    matchesAnyDomain(hostname, ['m.me', 'messenger.com']) ||
    (matchesAnyDomain(hostname, ['facebook.com', 'fb.com']) &&
      pathname.toLowerCase().startsWith('/messages'))
  ) {
    return {
      kind: 'referral',
      channel: 'messaging',
      platform: 'messenger',
      actionLabel: 'Message on Messenger',
      href: normalized,
      external: true,
    };
  }

  if (matchesAnyDomain(hostname, ['line.me', 'lin.ee', 'line.naver.jp'])) {
    return {
      kind: 'referral',
      channel: 'messaging',
      platform: 'line',
      actionLabel: 'Message on LINE',
      href: normalized,
      external: true,
    };
  }

  if (matchesAnyDomain(hostname, ['t.me', 'telegram.me', 'telegram.dog', 'telegram.org'])) {
    return {
      kind: 'referral',
      channel: 'messaging',
      platform: 'telegram',
      actionLabel: 'Message on Telegram',
      href: normalized,
      external: true,
    };
  }

  if (matchesAnyDomain(hostname, ['zalo.me'])) {
    return {
      kind: 'referral',
      channel: 'messaging',
      platform: 'zalo',
      actionLabel: 'Message on Zalo',
      href: normalized,
      external: true,
    };
  }

  if (matchesAnyDomain(hostname, ['viber.com'])) {
    return {
      kind: 'referral',
      channel: 'messaging',
      platform: 'viber',
      actionLabel: 'Message on Viber',
      href: normalized,
      external: true,
    };
  }

  if (matchesAnyDomain(hostname, ['signal.me', 'signal.group'])) {
    return {
      kind: 'referral',
      channel: 'messaging',
      platform: 'signal',
      actionLabel: 'Message on Signal',
      href: normalized,
      external: true,
    };
  }

  if (matchesAnyDomain(hostname, ['open.kakao.com', 'pf.kakao.com'])) {
    return {
      kind: 'referral',
      channel: 'messaging',
      platform: 'kakaotalk',
      actionLabel: 'Message on KakaoTalk',
      href: normalized,
      external: true,
    };
  }

  if (matchesAnyDomain(hostname, ['u.wechat.com', 'weixin.qq.com'])) {
    return {
      kind: 'referral',
      channel: 'messaging',
      platform: 'wechat',
      actionLabel: 'Message on WeChat',
      href: normalized,
      external: true,
    };
  }

  // Recognizable social destinations
  if (matchesAnyDomain(hostname, ['facebook.com', 'fb.com', 'fb.me', 'fb.watch'])) {
    return {
      kind: 'referral',
      channel: 'social',
      platform: 'facebook',
      actionLabel: 'Visit Facebook',
      href: normalized,
      external: true,
    };
  }

  if (matchesAnyDomain(hostname, ['instagram.com', 'instagr.am'])) {
    return {
      kind: 'referral',
      channel: 'social',
      platform: 'instagram',
      actionLabel: 'Visit Instagram',
      href: normalized,
      external: true,
    };
  }

  if (matchesAnyDomain(hostname, ['tiktok.com'])) {
    return {
      kind: 'referral',
      channel: 'social',
      platform: 'tiktok',
      actionLabel: 'Visit TikTok',
      href: normalized,
      external: true,
    };
  }

  if (matchesAnyDomain(hostname, ['x.com', 'twitter.com'])) {
    return {
      kind: 'referral',
      channel: 'social',
      platform: 'x',
      actionLabel: 'Visit X',
      href: normalized,
      external: true,
    };
  }

  if (matchesAnyDomain(hostname, ['youtube.com', 'youtu.be'])) {
    return {
      kind: 'referral',
      channel: 'social',
      platform: 'youtube',
      actionLabel: 'Visit YouTube',
      href: normalized,
      external: true,
    };
  }

  if (matchesAnyDomain(hostname, ['linkedin.com'])) {
    return {
      kind: 'referral',
      channel: 'social',
      platform: 'linkedin',
      actionLabel: 'Visit LinkedIn',
      href: normalized,
      external: true,
    };
  }

  if (matchesAnyDomain(hostname, ['threads.net'])) {
    return {
      kind: 'referral',
      channel: 'social',
      platform: 'threads',
      actionLabel: 'Visit Threads',
      href: normalized,
      external: true,
    };
  }

  if (matchesAnyDomain(hostname, ['pinterest.com'])) {
    return {
      kind: 'referral',
      channel: 'social',
      platform: 'pinterest',
      actionLabel: 'Visit Pinterest',
      href: normalized,
      external: true,
    };
  }

  if (matchesAnyDomain(hostname, ['vk.com'])) {
    return {
      kind: 'referral',
      channel: 'social',
      platform: 'vk',
      actionLabel: 'Visit VK',
      href: normalized,
      external: true,
    };
  }

  // Ordinary external website
  return {
    kind: 'referral',
    channel: 'website',
    platform: 'website',
    actionLabel: 'Visit Website',
    href: normalized,
    external: true,
  };
}

/**
 * Resolve all available, valid outbound contact actions for a shop listing.
 * Deduplicates identical normalized destinations (e.g. if website duplicates tel: phone).
 */
export function resolveShopContactActions(input: {
  phone?: string | null;
  website?: string | null;
}): ShopContactAction[] {
  const actions: ShopContactAction[] = [];
  const seenHrefs = new Set<string>();

  if (input.phone) {
    const phoneResult = classifyOutboundDestination(input.phone, { treatAsPhone: true });
    if (phoneResult.kind === 'referral' || phoneResult.kind === 'map') {
      seenHrefs.add(phoneResult.href.toLowerCase());
      actions.push({
        source: 'phone',
        classification: phoneResult,
        href: phoneResult.href,
        actionLabel: phoneResult.actionLabel,
        displayText: input.phone.trim(),
        external: phoneResult.external,
      });
    }
  }

  if (input.website) {
    const websiteResult = classifyOutboundDestination(input.website);
    if (websiteResult.kind === 'referral' || websiteResult.kind === 'map') {
      const key = websiteResult.href.toLowerCase();
      if (!seenHrefs.has(key)) {
        seenHrefs.add(key);
        actions.push({
          source: 'website',
          classification: websiteResult,
          href: websiteResult.href,
          actionLabel: websiteResult.actionLabel,
          displayText: input.website.trim().replace(/^https?:\/\//i, ''),
          external: websiteResult.external,
        });
      }
    }
  }

  return actions;
}

/**
 * Emit a single consent-gated GA4 `shop_referral_click` event and feed the independent
 * GMR aggregate tally from the exact same qualifying action definition.
 * Never includes raw phone numbers, emails, chat text, or destination URLs.
 * Never throws or blocks navigation; GMR tally does not depend on GA4 availability.
 */
export function trackShopReferralClick(params: {
  shopId?: string | null;
  channel: ReferralChannel;
  platform: DestinationPlatform;
  surface: ReferralSurface;
  placement?: ReferralPlacement;
  listingId?: string | null;
}): boolean {
  const shopId = params.shopId?.trim();
  if (!shopId) return false;

  const ga4Eligible = isAnalyticsConsentGranted();

  const payload: ShopReferralEventParams = {
    shop_id: shopId,
    referral_channel: params.channel,
    destination_platform: params.platform,
    surface: params.surface,
    ...(params.placement ? { placement: params.placement } : {}),
    ...(params.listingId?.trim() ? { listing_id: params.listingId.trim() } : {}),
    transport_type: 'beacon',
  };

  const gaSent = ga4Eligible ? gtag('event', SHOP_REFERRAL_CLICK_EVENT, payload) : false;

  sendReferralTallyBeacon({
    shopId,
    eventKind: 'referral',
    channel: params.channel,
    ga4Eligible,
  });

  return gaSent;
}

/**
 * Emit a single consent-gated GA4 `shop_map_click` event (kept separate from Referral Clicks)
 * and record the separate map/directions count in the independent GMR tally.
 * Never includes raw addresses, coordinates, or destination URLs.
 * Never throws or blocks navigation.
 */
export function trackShopMapClick(params: {
  shopId?: string | null;
  mapAction: MapAction;
  platform?: 'google_maps' | 'apple_maps';
  surface: ReferralSurface;
  placement?: ReferralPlacement;
  listingId?: string | null;
}): boolean {
  const shopId = params.shopId?.trim();
  if (!shopId) return false;

  const ga4Eligible = isAnalyticsConsentGranted();

  const payload: ShopMapEventParams = {
    shop_id: shopId,
    map_action: params.mapAction,
    destination_platform: params.platform ?? 'google_maps',
    surface: params.surface,
    ...(params.placement ? { placement: params.placement } : {}),
    ...(params.listingId?.trim() ? { listing_id: params.listingId.trim() } : {}),
    transport_type: 'beacon',
  };

  const gaSent = ga4Eligible ? gtag('event', SHOP_MAP_CLICK_EVENT, payload) : false;

  sendReferralTallyBeacon({
    shopId,
    eventKind: 'map',
    channel: params.mapAction,
    ga4Eligible,
  });

  return gaSent;
}

/**
 * Track a qualifying activation of a classified outbound shop action.
 * Automatically routes referral destinations to `shop_referral_click`
 * and map/directions destinations to `shop_map_click`.
 */
export function trackClassifiedShopAction(
  classification: ClassifiedDestination,
  context: ReferralTrackingContext
): boolean {
  if (classification.kind === 'referral') {
    return trackShopReferralClick({
      shopId: context.shopId,
      channel: classification.channel,
      platform: classification.platform,
      surface: context.surface,
      placement: context.placement,
      listingId: context.listingId,
    });
  }

  if (classification.kind === 'map') {
    return trackShopMapClick({
      shopId: context.shopId,
      mapAction: classification.mapAction,
      platform: classification.platform,
      surface: context.surface,
      placement: context.placement,
      listingId: context.listingId,
    });
  }

  return false;
}

/**
 * Helper for React `onAuxClick` handlers so middle-click (button === 1)
 * counts as a qualifying activation while right-click context menu does not.
 */
export function isMiddleClickActivation(event: { button: number }): boolean {
  return event.button === 1;
}
