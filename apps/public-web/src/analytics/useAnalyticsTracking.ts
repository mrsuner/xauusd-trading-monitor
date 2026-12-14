import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { CONSENT_CHANGE_EVENT } from "./consent";
import { syncAnalyticsConsent, trackPageView } from "./tracking";

/**
 * Keeps the consent gate and the single page_view per navigation in sync.
 * Only public content routes are emitted; account, auth, digest and
 * notification screens resolve to no route and never send a page view.
 */
export function useAnalyticsTracking(lang: string): void {
  const location = useLocation();

  useEffect(() => {
    const pathname = location.pathname;
    syncAnalyticsConsent(pathname);

    function onConsentChange() {
      syncAnalyticsConsent(pathname);
      trackPageView({
        pathname,
        lang,
        navigationKey: location.key,
      });
    }

    window.addEventListener(CONSENT_CHANGE_EVENT, onConsentChange);
    return () => {
      window.removeEventListener(CONSENT_CHANGE_EVENT, onConsentChange);
    };
  }, [lang, location.key, location.pathname]);

  useEffect(() => {
    trackPageView({
      pathname: location.pathname,
      lang,
      navigationKey: location.key,
    });
  }, [lang, location.key, location.pathname]);
}