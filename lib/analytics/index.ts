// Export all analytics utilities for easy importing
export * from './gtag';
export * from './consent';
export * from './referrals';
export * from './referral-metrics';
export * from './referral-tally';
export * from './referral-recap';

// Re-export the main tracking events for convenience
export { trackEvents } from './gtag';
export { 
  acceptAllCookies, 
  declineAllCookies, 
  isAnalyticsAllowed,
  isAnalyticsConsentGranted,
  hasUserConsented,
  openCookiePreferences,
} from './consent';