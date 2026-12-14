import {
  getMeasurementId,
  isTrackingAllowed,
  readAnalyticsConsent,
  SITE_ORIGIN,
} from "./consent";

export type CtaAction = "open_source" | "visit_tickbase";

export type CtaPlacement =
  | "events_list"
  | "event_detail"
  | "tag_page"
  | "raw_list"
  | "raw_detail"
  | "footer_main_tickbase"
  | "footer_content_policy";

interface TrackedRoute {
  template: string;
  title: string;
}

interface PageContext {
  page_location: string;
  page_title: string;
  page_referrer: string;
}

const TRACKED_LANGUAGES: Record<string, true> = {
  en: true,
  "zh-Hant": true,
  ja: true,
  th: true,
};

const PUBLIC_ROUTES: Array<{ match: RegExp; route: TrackedRoute }> = [
  { match: /^\/events$/, route: { template: "/events", title: "Events" } },
  {
    match: /^\/events\/[^/]+$/,
    route: { template: "/events/:eventId", title: "Event detail" },
  },
  { match: /^\/raw$/, route: { template: "/raw", title: "Raw feed" } },
  {
    match: /^\/raw\/[^/]+$/,
    route: { template: "/raw/:rawItemId", title: "Raw item detail" },
  },
  {
    match: /^\/tags\/[^/]+$/,
    route: { template: "/tags/:tag", title: "Topic" },
  },
  { match: /^\/topics$/, route: { template: "/topics", title: "Topics" } },
  { match: /^\/about$/, route: { template: "/about", title: "About" } },
  { match: /^\/app$/, route: { template: "/app", title: "Mobile app" } },
  { match: /^\/status$/, route: { template: "/status", title: "Status" } },
  { match: /^\/support$/, route: { template: "/support", title: "Support" } },
];

let loadedMeasurementId: string | null = null;
let enabled = false;
let lastPageViewKey: string | null = null;

export function resolvePublicRoute(pathname: string): TrackedRoute | null {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 0 || !TRACKED_LANGUAGES[segments[0]]) {
    return null;
  }
  const localizedPath = `/${segments.slice(1).join("/")}`.toLowerCase();
  return PUBLIC_ROUTES.find(({ match }) => match.test(localizedPath))?.route ?? null;
}

export function buildPageContext(route: TrackedRoute, lang: string): PageContext {
  return {
    page_location: `${SITE_ORIGIN}/${lang}${route.template}`,
    page_title: `${route.title} · TickBase News`,
    page_referrer: `${SITE_ORIGIN}/`,
  };
}

export function syncAnalyticsConsent(
  pathname = window.location.pathname,
  hostname = window.location.hostname,
): void {
  const measurementId = getMeasurementId();
  const route = resolvePublicRoute(pathname);
  if (
    route &&
    measurementId &&
    isTrackingAllowed({
      choice: readAnalyticsConsent(),
      hostname,
      measurementId,
    })
  ) {
    enableAnalytics(measurementId);
  } else {
    disableAnalytics(measurementId);
    // Returning to the same public history entry after a private screen must
    // count as a new public navigation.
    if (!route) lastPageViewKey = null;
  }
}

export function trackPageView({
  pathname,
  lang,
  hostname = window.location.hostname,
}: {
  pathname: string;
  lang: string;
  hostname?: string;
}): void {
  const measurementId = getMeasurementId();
  if (
    !measurementId ||
    !isTrackingAllowed({
      choice: readAnalyticsConsent(),
      hostname,
      measurementId,
    })
  ) {
    return;
  }
  const route = resolvePublicRoute(pathname);
  if (!route) return;
  const key = `${lang}|${canonicalPagePath(pathname)}`;
  if (key === lastPageViewKey) return;
  enableAnalytics(measurementId);
  lastPageViewKey = key;
  window.gtag?.("event", "page_view", buildPageContext(route, lang));
}

function canonicalPagePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "") || "/";
  return trimmed.toLowerCase();
}

export function trackCtaClick({
  action,
  placement,
  lang,
  pathname = window.location.pathname,
  hostname = window.location.hostname,
}: {
  action: CtaAction;
  placement: CtaPlacement;
  lang: string;
  pathname?: string;
  hostname?: string;
}): void {
  const measurementId = getMeasurementId();
  if (
    !measurementId ||
    !isTrackingAllowed({
      choice: readAnalyticsConsent(),
      hostname,
      measurementId,
    })
  ) {
    return;
  }
  const route = resolvePublicRoute(pathname);
  if (!route) return;
  enableAnalytics(measurementId);
  window.gtag?.("event", "cta_click", {
    product: "tickbase_news",
    action,
    placement,
    language: lang,
    ...buildPageContext(route, lang),
  });
}

function enableAnalytics(measurementId: string): void {
  ensureGtagQueue();
  setDisabledFlag(measurementId, false);

  if (loadedMeasurementId === measurementId && enabled) {
    return;
  }

  if (loadedMeasurementId !== measurementId) {
    if (loadedMeasurementId) setDisabledFlag(loadedMeasurementId, true);
    window.gtag?.("consent", "default", {
      analytics_storage: "granted",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
    window.gtag?.("js", new Date());
    window.gtag?.("config", measurementId, {
      send_page_view: false,
      page_location: `${SITE_ORIGIN}/`,
      page_title: "TickBase News",
      page_referrer: `${SITE_ORIGIN}/`,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    injectGtagScript(measurementId);
    loadedMeasurementId = measurementId;
  } else {
    window.gtag?.("consent", "update", {
      analytics_storage: "granted",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
  }
  enabled = true;
}

function disableAnalytics(measurementId: string | null): void {
  const target = measurementId ?? loadedMeasurementId;
  // The flag must be set before the consent update so no queued or later hit
  // can leave the browser after withdrawal.
  if (target) setDisabledFlag(target, true);
  if (enabled && loadedMeasurementId) {
    window.gtag?.("consent", "update", {
      analytics_storage: "denied",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
  }
  enabled = false;
}

function ensureGtagQueue(): void {
  window.dataLayer = window.dataLayer || [];
  if (!window.gtag) {
    window.gtag = function gtag() {
      window.dataLayer!.push(arguments);
    };
  }
}

function injectGtagScript(measurementId: string): void {
  const existing = document.querySelector<HTMLScriptElement>(
    "script[data-tickbase-ga]",
  );
  if (existing?.dataset.tickbaseGa === measurementId) return;
  existing?.remove();
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
  script.dataset.tickbaseGa = measurementId;
  document.head.appendChild(script);
}

function setDisabledFlag(measurementId: string, value: boolean): void {
  Reflect.set(window, `ga-disable-${measurementId}`, value);
}

export function resetAnalyticsStateForTests(): void {
  document
    .querySelectorAll("script[data-tickbase-ga]")
    .forEach((script) => script.remove());
  if (loadedMeasurementId) setDisabledFlag(loadedMeasurementId, false);
  loadedMeasurementId = null;
  enabled = false;
  lastPageViewKey = null;
  delete window.gtag;
  delete window.dataLayer;
}