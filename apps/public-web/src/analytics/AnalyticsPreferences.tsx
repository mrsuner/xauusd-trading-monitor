import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import {
  CONSENT_CHANGE_EVENT,
  CONSENT_STORAGE_KEY,
  getAnalyticsConsentExpiresAt,
  readAnalyticsConsent,
  writeAnalyticsConsent,
  type AnalyticsConsent,
} from "./consent";

/**
 * Small, footer-level analytics preference control. It is closed by default so
 * the public feed stays unobstructed, and the site never tracks until the
 * reader explicitly chooses "Allow analytics".
 */
export function AnalyticsPreferences() {
  const t = useI18n();
  const [choice, setChoice] = useState<AnalyticsConsent | null>(() =>
    readAnalyticsConsent(),
  );
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let expiryTimer: number | undefined;

    function scheduleExpiry() {
      if (expiryTimer !== undefined) {
        window.clearTimeout(expiryTimer);
      }
      const expiresAt = getAnalyticsConsentExpiresAt();
      if (expiresAt === null) return;
      const remaining = Math.max(0, expiresAt - Date.now() + 1000);
      expiryTimer = window.setTimeout(
        refresh,
        Math.min(remaining, 2_147_000_000),
      );
    }

    function refresh() {
      setChoice(readAnalyticsConsent());
      scheduleExpiry();
    }

    function onStorage(event: StorageEvent) {
      if (event.key !== CONSENT_STORAGE_KEY && event.key !== null) return;
      refresh();
    }

    refresh();
    window.addEventListener(CONSENT_CHANGE_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CONSENT_CHANGE_EVENT, refresh);
      window.removeEventListener("storage", onStorage);
      if (expiryTimer !== undefined) {
        window.clearTimeout(expiryTimer);
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function choose(next: AnalyticsConsent) {
    writeAnalyticsConsent(next);
    setChoice(next);
  }

  return (
    <div className="relative inline-block">
      <button
        type="button"
        className="link link-hover text-xs text-base-content/50"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {t.analytics.preferences}
      </button>
      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-labelledby="analytics-preferences-title"
          className="absolute bottom-full right-0 z-50 mb-2 w-80 max-w-[calc(100vw-2rem)] rounded-box border border-base-300 bg-base-200 p-4 shadow-lg sm:left-0 sm:right-auto"
        >
          <div className="flex items-start justify-between gap-3">
            <h3 id="analytics-preferences-title" className="text-sm font-semibold">
              {t.analytics.title}
            </h3>
            <button
              type="button"
              className="btn btn-ghost btn-xs btn-circle"
              aria-label={t.analytics.close}
              onClick={() => setOpen(false)}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-2 text-xs leading-5 text-base-content/65">
            {t.analytics.body}
          </p>
          <p className="mt-2 text-xs font-medium" aria-live="polite">
            {choice === "granted"
              ? t.analytics.statusOn
              : t.analytics.statusOff}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {choice !== "granted" && (
              <button
                type="button"
                className="btn btn-primary btn-xs"
                onClick={() => choose("granted")}
              >
                {t.analytics.accept}
              </button>
            )}
            {choice === "granted" ? (
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => choose("denied")}
              >
                {t.analytics.revoke}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => choose("denied")}
              >
                {t.analytics.decline}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}