import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONSENT_STORAGE_KEY,
  getAnalyticsConsentExpiresAt,
  getMeasurementId,
  isOfficialHost,
  isTrackingAllowed,
  readAnalyticsConsent,
  validMeasurementId,
  writeAnalyticsConsent,
} from "../analytics/consent";
import {
  buildPageContext,
  resetAnalyticsStateForTests,
  resolvePublicRoute,
  syncAnalyticsConsent,
  trackCtaClick,
  trackPageView,
} from "../analytics/tracking";

const OFFICIAL_HOST = "news.thetickbase.com";
const MEASUREMENT_ID = "G-TEST123456";

function configure(measurementId: string | null = MEASUREMENT_ID) {
  window.__TICKBASE_NEWS_CONFIG__ = {
    PUBLIC_GA_MEASUREMENT_ID: measurementId ?? "",
  };
}

function granted() {
  writeAnalyticsConsent("granted");
}

function queuedCalls(): unknown[][] {
  return (window.dataLayer ?? []).map((entry) =>
    Array.from(entry as ArrayLike<unknown>),
  );
}

function pageViews(): unknown[][] {
  return queuedCalls().filter(
    (call) => call[0] === "event" && call[1] === "page_view",
  );
}

beforeEach(() => {
  vi.stubGlobal("__TICKBASE_PRODUCTION_BUILD__", true);
  window.localStorage.clear();
  resetAnalyticsStateForTests();
  delete window.__TICKBASE_NEWS_CONFIG__;
});

afterEach(() => {
  resetAnalyticsStateForTests();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  delete window.__TICKBASE_NEWS_CONFIG__;
});

describe("analytics consent storage", () => {
  it("defaults to no consent", () => {
    expect(readAnalyticsConsent()).toBeNull();
  });

  it("persists explicit choices without reviving expired consent", () => {
    const now = 1_000_000;
    writeAnalyticsConsent("granted", now);
    expect(readAnalyticsConsent(now + 1)).toBe("granted");
    expect(getAnalyticsConsentExpiresAt(now + 1)).toBe(
      now + 180 * 24 * 60 * 60 * 1000,
    );
    expect(readAnalyticsConsent(now + 181 * 24 * 60 * 60 * 1000)).toBeNull();
    expect(window.localStorage.getItem(CONSENT_STORAGE_KEY)).toBeNull();

    writeAnalyticsConsent("denied", now);
    expect(readAnalyticsConsent(now + 10 * 365 * 24 * 60 * 60 * 1000)).toBe(
      "denied",
    );
  });

  it("rejects malformed and stale consent records", () => {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, "not-json");
    expect(readAnalyticsConsent()).toBeNull();

    window.localStorage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify({ version: 0, choice: "granted" }),
    );
    expect(readAnalyticsConsent()).toBeNull();
  });

  it("accepts only the exact official host and a valid measurement id", () => {
    expect(isOfficialHost(OFFICIAL_HOST)).toBe(true);
    expect(isOfficialHost("localhost")).toBe(false);
    expect(isOfficialHost("127.0.0.1")).toBe(false);
    expect(isOfficialHost("www.news.thetickbase.com")).toBe(false);
    expect(isOfficialHost("news.thetickbase.com.example.com")).toBe(false);

    expect(validMeasurementId(MEASUREMENT_ID)).toBe(true);
    expect(validMeasurementId("UA-1234-1")).toBe(false);
    expect(validMeasurementId("")).toBe(false);
    expect(validMeasurementId(undefined)).toBe(false);

    expect(
      isTrackingAllowed({
        choice: "granted",
        hostname: OFFICIAL_HOST,
        measurementId: MEASUREMENT_ID,
      }),
    ).toBe(true);
    expect(
      isTrackingAllowed({
        choice: "granted",
        hostname: "localhost",
        measurementId: MEASUREMENT_ID,
      }),
    ).toBe(false);
    expect(
      isTrackingAllowed({
        choice: "granted",
        hostname: OFFICIAL_HOST,
        measurementId: MEASUREMENT_ID,
        production: false,
      }),
    ).toBe(false);
  });

  it("reads the configured measurement id without a hardcoded default", () => {
    expect(getMeasurementId()).toBeNull();
    configure();
    expect(getMeasurementId()).toBe(MEASUREMENT_ID);
    configure("");
    expect(getMeasurementId()).toBeNull();
  });
});

describe("analytics route templates", () => {
  it("maps public pages to stable templates", () => {
    expect(resolvePublicRoute("/en/events")?.template).toBe("/events");
    expect(resolvePublicRoute("/zh-Hant/events/secret-id")?.template).toBe(
      "/events/:eventId",
    );
    expect(resolvePublicRoute("/en/raw/raw-secret")?.template).toBe(
      "/raw/:rawItemId",
    );
    expect(resolvePublicRoute("/en/EVENTS")?.template).toBe("/events");
    expect(resolvePublicRoute("/ja/tags/fed-secret")?.template).toBe(
      "/tags/:tag",
    );
    expect(resolvePublicRoute("/th/support")?.template).toBe("/support");
  });

  it("excludes private and unknown screens", () => {
    for (const path of [
      "/en/notifications",
      "/en/digests",
      "/en/digests/secret",
      "/en/reading-preferences",
      "/en/sign-in",
      "/en/register",
      "/events",
      "/xx/events",
    ]) {
      expect(resolvePublicRoute(path)).toBeNull();
    }
  });

  it("builds an absolute sanitized page context", () => {
    const route = resolvePublicRoute("/en/events/secret-id");
    expect(route).not.toBeNull();
    const context = buildPageContext(route!, "en");
    expect(context).toEqual({
      page_location: "https://news.thetickbase.com/en/events/:eventId",
      page_title: "Event detail · TickBase News",
      page_referrer: "https://news.thetickbase.com/",
    });
    expect(JSON.stringify(context)).not.toContain("secret-id");
    expect(JSON.stringify(context)).not.toContain("?");
  });
});

describe("analytics event emission", () => {
  it("does not create a queue or script without consent", () => {
    configure();
    trackPageView({
      pathname: "/en/events",
      lang: "en",
      hostname: OFFICIAL_HOST,
    });
    expect(window.dataLayer).toBeUndefined();
    expect(document.querySelector("script[data-tickbase-ga]")).toBeNull();
  });

  it("does not load Google Analytics on a non-official host", () => {
    configure();
    granted();
    trackPageView({
      pathname: "/en/events",
      lang: "en",
      hostname: "127.0.0.1",
    });
    expect(window.dataLayer).toBeUndefined();
    expect(document.querySelector("script[data-tickbase-ga]")).toBeNull();
  });

  it("sends one page_view per canonical path with an arguments queue", () => {
    configure();
    granted();
    for (const pathname of ["/en/events", "/en/events", "/en/EVENTS/"]) {
      trackPageView({
        pathname,
        lang: "en",
        hostname: OFFICIAL_HOST,
      });
    }

    expect(window.dataLayer).toHaveLength(4);
    expect(window.dataLayer?.every((entry) => !Array.isArray(entry))).toBe(true);
    expect(pageViews()).toEqual([
      [
        "event",
        "page_view",
        {
          page_location: "https://news.thetickbase.com/en/events",
          page_title: "Events · TickBase News",
          page_referrer: "https://news.thetickbase.com/",
        },
      ],
    ]);
    expect(
      document.querySelector("script[data-tickbase-ga]")?.getAttribute("src"),
    ).toContain(`id=${MEASUREMENT_ID}`);
  });

  it("counts a different canonical route as a new page_view", () => {
    configure();
    granted();
    trackPageView({
      pathname: "/en/events",
      lang: "en",
      hostname: OFFICIAL_HOST,
    });
    trackPageView({
      pathname: "/en/raw",
      lang: "en",
      hostname: OFFICIAL_HOST,
    });
    expect(pageViews()).toHaveLength(2);
  });

  it("sends fixed cta_click values without raw URLs or identifiers", () => {
    configure();
    granted();
    trackCtaClick({
      action: "open_source",
      placement: "event_detail",
      lang: "en",
      pathname: "/en/events/secret-id",
      hostname: OFFICIAL_HOST,
    });

    const cta = queuedCalls().find(
      (call) => call[0] === "event" && call[1] === "cta_click",
    );
    expect(cta?.[2]).toEqual({
      product: "tickbase_news",
      action: "open_source",
      placement: "event_detail",
      language: "en",
      page_location: "https://news.thetickbase.com/en/events/:eventId",
      page_title: "Event detail · TickBase News",
      page_referrer: "https://news.thetickbase.com/",
    });
    expect(JSON.stringify(cta)).not.toContain("secret-id");
    expect(JSON.stringify(cta)).not.toContain("http://");
    expect(JSON.stringify(cta)).not.toContain("https://example.com");
  });

  it("sets the ga-disable flag before the withdrawal update", () => {
    configure();
    granted();
    trackPageView({
      pathname: "/en/events",
      lang: "en",
      hostname: OFFICIAL_HOST,
    });

    const flagAtUpdate: unknown[] = [];
    const originalGtag = window.gtag!;
    window.gtag = function gtag(...args: unknown[]) {
      if (args[0] === "consent" && args[1] === "update") {
        flagAtUpdate.push(Reflect.get(window, `ga-disable-${MEASUREMENT_ID}`));
      }
      return originalGtag(...args);
    };

    writeAnalyticsConsent("denied");
    syncAnalyticsConsent("/en/events", OFFICIAL_HOST);
    trackPageView({
      pathname: "/en/raw",
      lang: "en",
      hostname: OFFICIAL_HOST,
    });

    expect(flagAtUpdate).toEqual([true]);
    expect(Reflect.get(window, `ga-disable-${MEASUREMENT_ID}`)).toBe(true);
    expect(pageViews()).toHaveLength(1);
  });

  it("does not duplicate page_view when consent is re-granted", () => {
    configure();
    granted();
    trackPageView({
      pathname: "/en/events",
      lang: "en",
      hostname: OFFICIAL_HOST,
    });
    writeAnalyticsConsent("denied");
    syncAnalyticsConsent("/en/events", OFFICIAL_HOST);
    writeAnalyticsConsent("granted");
    syncAnalyticsConsent("/en/events", OFFICIAL_HOST);
    trackPageView({
      pathname: "/en/events",
      lang: "en",
      hostname: OFFICIAL_HOST,
    });

    expect(pageViews()).toHaveLength(1);
  });
});