'use client';

import { useEffect, useState } from 'react';
import { GoogleAnalytics as GA } from '@next/third-parties/google';
import { isAnalyticsAllowed, hasUserConsented } from '@/lib/analytics/consent';
import { getGATrackingId, syncGAConsentState } from '@/lib/analytics/gtag';

export default function GoogleAnalytics() {
  const [shouldLoadGA, setShouldLoadGA] = useState(false);
  const trackingId = getGATrackingId();

  useEffect(() => {
    // Function to check consent and update GA loading and runtime disable state
    const checkConsent = () => {
      const currentTrackingId = getGATrackingId();
      if (!currentTrackingId) {
        setShouldLoadGA(false);
        return;
      }

      const allowed = hasUserConsented() && isAnalyticsAllowed();
      syncGAConsentState(allowed);
      setShouldLoadGA(allowed);
    };

    // Check consent on mount
    checkConsent();

    // Listen for consent changes (opt-in, decline, or mid-session revocation)
    const handleConsentChange = () => {
      checkConsent();
    };

    window.addEventListener('consentChange', handleConsentChange);

    return () => {
      window.removeEventListener('consentChange', handleConsentChange);
    };
  }, []);

  // Don't render anything if GA is not enabled or consent not given
  if (!trackingId || !shouldLoadGA) {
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
      const canTrackAnalytics = Boolean(
        getGATrackingId() && hasUserConsented() && isAnalyticsAllowed()
      );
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