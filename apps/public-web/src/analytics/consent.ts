/**
 * Analytics consent state for the public news site.
 *
 * Google Analytics is opt-in only. The site reads this record at call time so a
 * runtime `env.js` change or a fresh acceptance never requires a rebuild.
 */

export const CONSENT_STORAGE_KEY = "tickbase-news-analytics-consent";
export const CONSENT_CHANGE_EVENT = "tickbase-news-analytics-consent-change";

const CONSENT_VERSION = 1;
const CONSENT_TTL_MS = 180 * 24 * 60 * 60 * 1000;

declare const __TICKBASE_PRODUCTION_BUILD__: boolean | undefined;

export function isProductionBuild(): boolean {
  return (
    typeof __TICKBASE_PRODUCTION_BUILD__ !== "undefined" &&
    __TICKBASE_PRODUCTION_BUILD__ === true
  );
}

export const OFFICIAL_GA_HOSTS = ["news.thetickbase.com"] as const;
export const SITE_ORIGIN = "https://news.thetickbase.com";

export type AnalyticsConsent = "granted" | "denied";

interface ConsentRecord {
  version: number;
  choice: AnalyticsConsent;
  decidedAt: number;
  expiresAt: number | null;
}

export function readAnalyticsConsent(now = Date.now()): AnalyticsConsent | null {
  return readConsentRecord(now)?.choice ?? null;
}

export function getAnalyticsConsentExpiresAt(
  now = Date.now(),
): number | null {
  const record = readConsentRecord(now);
  return record?.choice === "granted" ? record.expiresAt : null;
}

function readConsentRecord(now: number): ConsentRecord | null {
  try {
    const raw = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const record = JSON.parse(raw) as Partial<ConsentRecord> | null;
    if (!record) {
      removeStoredConsent();
      return null;
    }
    const decidedAt = record.decidedAt;
    if (
      record.version !== CONSENT_VERSION ||
      (record.choice !== "granted" && record.choice !== "denied") ||
      typeof decidedAt !== "number" ||
      !Number.isFinite(decidedAt)
    ) {
      removeStoredConsent();
      return null;
    }
    if (record.choice === "granted") {
      const expiresAt = record.expiresAt;
      if (
        typeof expiresAt !== "number" ||
        !Number.isFinite(expiresAt) ||
        expiresAt <= now ||
        expiresAt > decidedAt + CONSENT_TTL_MS
      ) {
        // Expired or implausible consent is treated as no consent. It is never
        // refreshed implicitly, so an old granted record cannot resurrect
        // tracking.
        removeStoredConsent();
        return null;
      }
    }
    return record as ConsentRecord;
  } catch {
    return null;
  }
}

export function writeAnalyticsConsent(
  choice: AnalyticsConsent,
  now = Date.now(),
): void {
  const record: ConsentRecord = {
    version: CONSENT_VERSION,
    choice,
    decidedAt: now,
    expiresAt: choice === "granted" ? now + CONSENT_TTL_MS : null,
  };
  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Storage can be unavailable (private mode, disabled cookies). The UI still
    // reflects the in-memory choice through the change event.
  }
  window.dispatchEvent(
    new CustomEvent(CONSENT_CHANGE_EVENT, { detail: { choice } }),
  );
}

export function getMeasurementId(): string | null {
  const configured =
    window.__TICKBASE_NEWS_CONFIG__?.PUBLIC_GA_MEASUREMENT_ID ??
    import.meta.env.VITE_PUBLIC_GA_MEASUREMENT_ID;
  return validMeasurementId(configured) ? configured.trim() : null;
}

export function validMeasurementId(value: unknown): value is string {
  return typeof value === "string" && /^G-[A-Z0-9]{6,16}$/.test(value.trim());
}

export function isOfficialHost(hostname: string): boolean {
  return (OFFICIAL_GA_HOSTS as readonly string[]).includes(hostname);
}

export function isTrackingAllowed({
  choice,
  hostname,
  measurementId,
  production = isProductionBuild(),
}: {
  choice: AnalyticsConsent | null;
  hostname: string;
  measurementId: string | null;
  production?: boolean;
}): boolean {
  return (
    production &&
    choice === "granted" &&
    isOfficialHost(hostname) &&
    validMeasurementId(measurementId)
  );
}

function removeStoredConsent(): void {
  try {
    window.localStorage.removeItem(CONSENT_STORAGE_KEY);
  } catch {
    // Ignore unavailable storage.
  }
}