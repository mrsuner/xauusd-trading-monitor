import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import {
  CONSENT_CHANGE_EVENT,
  CONSENT_STORAGE_KEY,
  getAnalyticsConsentExpiresAt,
} from "./consent";
import { syncAnalyticsConsent, trackPageView } from "./tracking";

/**
 * Keeps the consent gate and the single page_view per navigation in sync.
 * Only public content routes are emitted; account, auth, digest and
 * notification screens resolve to no route and never send a page view.
 *
 * Storage events and an expiry timer make withdrawal and the 180-day limit
 * effective in tabs that were already open.
 */
export function useAnalyticsTracking(lang: string): void {
  const location = useLocation();

  useEffect(() => {
    const pathname = location.pathname;
    let expiryTimer: number | undefined;

    function track() {
      trackPageView({
        pathname,
        lang,
        navigationKey: location.key,
      });
    }

    function sync() {
      syncAnalyticsConsent(pathname);
      track();
    }

    function scheduleExpiry() {
      if (expiryTimer !== undefined) {
        window.clearTimeout(expiryTimer);
      }
      const expiresAt = getAnalyticsConsentExpiresAt();
      if (expiresAt === null) return;
      // Browser timers overflow above 2^31-1 ms. Re-check before the real
      // expiry instead of scheduling the full 180 days at once.
      const remaining = Math.max(0, expiresAt - Date.now() + 1000);
      expiryTimer = window.setTimeout(() => {
        syncAnalyticsConsent(pathname);
        scheduleExpiry();
      }, Math.min(remaining, 2_147_000_000));
    }

    function onConsentChange() {
      sync();
      scheduleExpiry();
    }

    function onStorage(event: StorageEvent) {
      if (event.key !== CONSENT_STORAGE_KEY && event.key !== null) return;
      sync();
      scheduleExpiry();
    }

    syncAnalyticsConsent(pathname);
    scheduleExpiry();
    window.addEventListener(CONSENT_CHANGE_EVENT, onConsentChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CONSENT_CHANGE_EVENT, onConsentChange);
      window.removeEventListener("storage", onStorage);
      if (expiryTimer !== undefined) {
        window.clearTimeout(expiryTimer);
      }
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