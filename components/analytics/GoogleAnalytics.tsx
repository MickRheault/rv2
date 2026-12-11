'use client';

import { useEffect, useState } from 'react';
import { GoogleAnalytics as GA } from '@next/third-parties/google';
import { isAnalyticsAllowed, hasUserConsented } from '@/lib/analytics/consent';
import { getGATrackingId, isGA4Configured } from '@/lib/analytics/gtag';

export default function GoogleAnalytics() {
  const [shouldLoadGA, setShouldLoadGA] = useState(false);

  useEffect(() => {
    // Function to check consent and update GA loading state + opt-out flag
    const checkConsent = () => {
      const trackingId = getGATrackingId();
      if (!isGA4Configured() || !trackingId) {
        setShouldLoadGA(false);
        return;
      }

      const win = window as unknown as Record<string, unknown>;

      // If user hasn't consented yet, don't load GA and keep GA disabled
      if (!hasUserConsented()) {
        win[`ga-disable-${trackingId}`] = true;
        setShouldLoadGA(false);
        return;
      }

      // Toggle official GA opt-out flag immediately on grant or revocation
      const allowed = isAnalyticsAllowed();
      win[`ga-disable-${trackingId}`] = !allowed;
      setShouldLoadGA(allowed);
    };

    // Check consent on mount
    checkConsent();

    // Listen for consent changes
    const handleConsentChange = () => {
      checkConsent();
    };

    window.addEventListener('consentChange', handleConsentChange);

    return () => {
      window.removeEventListener('consentChange', handleConsentChange);
    };
  }, []);

  const trackingId = getGATrackingId();

  // Don't render anything if GA is not configured or consent not given
  if (!isGA4Configured() || !trackingId || !shouldLoadGA) {
    return null;
  }

  return (
    <GA 
      gaId={trackingId}
      dataLayerName="dataLayer"
    />
  );
}

// Hook for components to track events safely
export function useAnalytics() {
  const [canTrack, setCanTrack] = useState(false);

  useEffect(() => {
    const checkTrackingPermission = () => {
      const canTrackAnalytics = Boolean(isGA4Configured() && hasUserConsented() && isAnalyticsAllowed());
      setCanTrack(canTrackAnalytics);
    };

    checkTrackingPermission();

    const handleConsentChange = () => {
      checkTrackingPermission();
    };

    window.addEventListener('consentChange', handleConsentChange);

    return () => {
      window.removeEventListener('consentChange', handleConsentChange);
    };
  }, []);

  return { canTrack };
}