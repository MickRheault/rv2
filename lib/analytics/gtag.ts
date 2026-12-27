import { hasUserConsented, isAnalyticsAllowed } from './consent';

const PLACEHOLDER_GA_ID = 'G-PLACEHOLDER123';

// Google Analytics 4 configuration and utilities
export const GA_TRACKING_ID = process.env.NEXT_PUBLIC_GA4_TRACKING_ID;

// Dynamic helper so runtime/test env changes are respected
export const getGATrackingId = (): string | undefined => {
  const id = process.env.NEXT_PUBLIC_GA4_TRACKING_ID?.trim();
  if (!id || id === PLACEHOLDER_GA_ID) {
    return undefined;
  }
  return id;
};

// Check if GA4 is enabled (has tracking ID and not placeholder)
export const isGAEnabled = Boolean(getGATrackingId());

export const isGATrackingConfigured = (): boolean => Boolean(getGATrackingId());

export const getGADisableKey = (trackingId: string): string => `ga-disable-${trackingId}`;

type AnalyticsWindow = Window &
  typeof globalThis & {
    gtag?: (...args: unknown[]) => void;
    [key: string]: unknown;
  };

// Synchronize Google Analytics runtime disable switch and Consent Mode state
export const syncGAConsentState = (allowed: boolean): void => {
  if (typeof window === 'undefined') return;
  const analyticsWindow = window as AnalyticsWindow;

  const trackingId = getGATrackingId();
  if (trackingId) {
    try {
      analyticsWindow[getGADisableKey(trackingId)] = !allowed;
    } catch {
      // Never throw on analytics state sync
    }
  }

  try {
    if (typeof analyticsWindow.gtag === 'function') {
      analyticsWindow.gtag('consent', 'update', {
        analytics_storage: allowed ? 'granted' : 'denied',
      });
    }
  } catch {
    // Never throw on analytics consent update
  }
};

// Check whether GA4 events are permitted right now (configuration + live opt-in consent)
export const canSendAnalytics = (): boolean => {
  if (typeof window === 'undefined') return false;
  const analyticsWindow = window as AnalyticsWindow;

  const trackingId = getGATrackingId();
  if (!trackingId) return false;

  try {
    if (!hasUserConsented() || !isAnalyticsAllowed()) {
      return false;
    }

    if (analyticsWindow[getGADisableKey(trackingId)] === true) {
      return false;
    }

    return typeof analyticsWindow.gtag === 'function';
  } catch {
    return false;
  }
};

// Consent-gated, crash-safe wrapper around window.gtag
export const gtag = (...args: unknown[]): boolean => {
  if (!canSendAnalytics()) {
    return false;
  }

  try {
    const analyticsWindow = window as AnalyticsWindow;
    analyticsWindow.gtag?.(...args);
    return true;
  } catch {
    return false;
  }
};

// Page view tracking
export const pageview = (url: string) => {
  const trackingId = getGATrackingId();
  if (!trackingId) return;

  gtag('config', trackingId, {
    page_location: url,
  });
};

// Custom event tracking
export const event = ({
  action,
  category,
  label,
  value,
  custom_parameters = {},
}: {
  action: string;
  category: string;
  label?: string;
  value?: number;
  custom_parameters?: Record<string, unknown>;
}) => {
  if (!isGATrackingConfigured()) return;

  gtag('event', action, {
    event_category: category,
    event_label: label,
    value: value,
    ...custom_parameters,
  });
};

// Predefined events for the motorcycle rental platform
export const trackEvents = {
  // Search events
  search: (query: string, filters?: Record<string, any>) => {
    event({
      action: 'search',
      category: 'engagement',
      label: query,
      custom_parameters: {
        search_term: query,
        filters_applied: filters ? Object.keys(filters).length : 0,
        ...filters,
      },
    });
  },

  // Motorcycle detail view
  viewMotorcycle: (motorcycleId: string, brand?: string, model?: string) => {
    event({
      action: 'view_item',
      category: 'engagement',
      custom_parameters: {
        item_id: motorcycleId,
        item_name: `${brand} ${model}`.trim(),
        item_category: 'motorcycle',
        content_type: 'motorcycle_detail',
      },
    });
  },

  // Shop detail view
  viewShop: (shopId: string, shopName?: string, location?: string) => {
    event({
      action: 'view_item',
      category: 'engagement',
      custom_parameters: {
        item_id: shopId,
        item_name: shopName,
        item_category: 'rental_shop',
        content_type: 'shop_detail',
        location: location,
      },
    });
  },

  // Contact shop (conversion event)
  contactShop: (shopId: string, method: 'phone' | 'email' | 'website') => {
    event({
      action: 'contact_shop',
      category: 'conversion',
      label: method,
      custom_parameters: {
        shop_id: shopId,
        contact_method: method,
        event_category: 'lead_generation',
      },
    });
  },

  // Filter usage
  useFilter: (filterType: string, filterValue: string) => {
    event({
      action: 'filter_applied',
      category: 'engagement',
      label: `${filterType}:${filterValue}`,
      custom_parameters: {
        filter_type: filterType,
        filter_value: filterValue,
      },
    });
  },

  // Location search
  searchLocation: (location: string) => {
    event({
      action: 'location_search',
      category: 'engagement',
      label: location,
      custom_parameters: {
        search_location: location,
      },
    });
  },

  // Add to favorites
  addFavorite: (itemType: 'motorcycle' | 'shop', itemId: string) => {
    event({
      action: 'add_to_favorites',
      category: 'engagement',
      custom_parameters: {
        content_type: itemType,
        item_id: itemId,
      },
    });
  },

  // Compare motorcycles
  compareMotorcycles: (motorcycleIds: string[]) => {
    event({
      action: 'compare_items',
      category: 'engagement',
      custom_parameters: {
        item_count: motorcycleIds.length,
        item_ids: motorcycleIds.join(','),
        content_type: 'motorcycle_comparison',
      },
    });
  },

  // Share content
  shareContent: (contentType: 'motorcycle' | 'shop', itemId: string, method: string) => {
    event({
      action: 'share',
      category: 'engagement',
      custom_parameters: {
        content_type: contentType,
        item_id: itemId,
        method: method,
      },
    });
  },

  // Tour events (zero PII)
  tourView: (params: { shopId: string; tourCount: number; placement?: string }) => {
    event({
      action: 'tour_view',
      category: 'engagement',
      custom_parameters: {
        shop_id: params.shopId,
        tour_count: params.tourCount,
        placement: params.placement ?? 'shop_tours_tab',
      },
    });
  },

  tourCardClick: (params: { tourId: string; shopId: string; placement?: string }) => {
    event({
      action: 'tour_card_click',
      category: 'engagement',
      custom_parameters: {
        tour_id: params.tourId,
        shop_id: params.shopId,
        placement: params.placement ?? 'shop_tour_card',
      },
    });
  },

  tourBookClick: (params: {
    tourId: string;
    shopId: string;
    bookingMode: string;
    placement?: string;
  }) => {
    event({
      action: 'tour_book_click',
      category: 'conversion',
      custom_parameters: {
        tour_id: params.tourId,
        shop_id: params.shopId,
        booking_mode: params.bookingMode,
        placement: params.placement ?? 'shop_tour_card',
      },
    });
  },

  tourLeadSubmit: (params: {
    tourId: string;
    shopId: string;
    riders: number;
    placement?: string;
  }) => {
    event({
      action: 'tour_lead_submit',
      category: 'conversion',
      custom_parameters: {
        tour_id: params.tourId,
        shop_id: params.shopId,
        riders: params.riders,
        placement: params.placement ?? 'tour_lead_modal',
      },
    });
  },

  tourOutboundClick: (params: { tourId: string; shopId: string; placement?: string }) => {
    event({
      action: 'tour_outbound_click',
      category: 'conversion',
      custom_parameters: {
        tour_id: params.tourId,
        shop_id: params.shopId,
        placement: params.placement ?? 'shop_tour_card',
        transport_type: 'beacon',
      },
    });
  },
};