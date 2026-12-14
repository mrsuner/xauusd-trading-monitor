import { expect, test, type Page } from "@playwright/test";

const MEASUREMENT_ID = "G-TEST123456";
const OFFICIAL_ORIGIN = "https://news.thetickbase.com";
const SOURCE_URL = "https://example.com/private-story?utm_source=secret";

test.beforeEach(() => {
  test.skip(
    !process.env.E2E_HOST_RESOLVER_RULES,
    "Analytics E2E requires official-host routing; run npm run test:e2e:analytics.",
  );
});

const event = {
  id: "event-secret-123",
  upstream_event_id: "upstream-secret",
  idempotency_key: "event:upstream-secret:v1",
  schema_version: "public_event.v1",
  event_time: "2026-01-01T00:00:00Z",
  generated_at: "2026-01-01T00:01:00Z",
  received_at: "2026-01-01T00:02:00Z",
  severity: "A",
  relevance_score: 85,
  confirmation_state: "confirmed",
  event_type: "policy",
  title: "Gold rises after Fed statement",
  summary: "The Fed statement moved gold markets.",
  language: "en",
  available_languages: ["en"],
  public_source_links: [
    { label: "Example Wire", source_name: "Example Wire", url: SOURCE_URL },
  ],
  topic_tags: ["fed"],
  content_category: "monetary_policy",
  mentioned_actors: ["Federal Reserve"],
  route_metadata: {},
};

type GtagCall = unknown[];

async function mockRuntimeConfig(page: Page, measurementId: string) {
  await page.route("**/env.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `window.__TICKBASE_NEWS_CONFIG__ = ${JSON.stringify({
        PUBLIC_API_BASE_URL: "/api",
        ACCOUNT_API_BASE_URL: "/api/account",
        PUBLIC_SUPPORTED_LANGUAGES: "en,zh-Hant,ja,th",
        PUBLIC_DEFAULT_LANGUAGE: "en",
        PUBLIC_GA_MEASUREMENT_ID: measurementId,
        PUBLIC_NEWS_SUBSCRIPTION_ENABLED: "",
      })};`,
    }),
  );
}

async function mockPublicApi(page: Page) {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/events") {
      await route.fulfill({
        json: { items: [event], page: 1, page_size: 20, total: 1 },
      });
      return;
    }
    if (path === `/api/events/${event.id}`) {
      await route.fulfill({ json: event });
      return;
    }
    if (path === "/api/raw-items") {
      await route.fulfill({
        json: { items: [], page: 1, page_size: 6, total: 0 },
      });
      return;
    }
    if (path === "/api/account/me/news") {
      await route.fulfill({ status: 401, json: {} });
      return;
    }
    if (path === "/api/tags" || path === "/api/categories") {
      await route.fulfill({ json: { items: [] } });
      return;
    }
    if (path === "/api/stats/overview") {
      await route.fulfill({
        json: {
          total_events: 1,
          s_events: 0,
          a_events: 1,
          latest_event_time: event.event_time,
        },
      });
      return;
    }
    await route.fulfill({ status: 404, json: { error: "Unexpected request" } });
  });
}

function monitorGoogle(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (/googletagmanager|google-analytics/.test(request.url())) {
      requests.push(request.url());
    }
  });
  return requests;
}

async function mockGoogle(page: Page) {
  await page.route("https://www.googletagmanager.com/**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "window.dataLayer = window.dataLayer || [];",
    }),
  );
  await page.route(/https:\/\/(www\.)?google-analytics\.com\/.*/, (route) =>
    route.fulfill({ status: 204, body: "" }),
  );
}

async function gtagCalls(page: Page): Promise<GtagCall[]> {
  return page.evaluate(() => {
    const dataLayer = (window as unknown as { dataLayer?: unknown[] })
      .dataLayer;
    return (dataLayer ?? []).map((entry) =>
      Array.from(entry as ArrayLike<unknown>),
    );
  });
}

async function pageViews(page: Page): Promise<GtagCall[]> {
  return (await gtagCalls(page)).filter(
    (call) => call[0] === "event" && call[1] === "page_view",
  );
}

async function ctaClicks(page: Page): Promise<GtagCall[]> {
  return (await gtagCalls(page)).filter(
    (call) => call[0] === "event" && call[1] === "cta_click",
  );
}

async function openPreferences(page: Page) {
  await page
    .getByRole("button", { name: "Analytics preferences", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
}

test("analytics stays off without an explicit opt-in", async ({ page }) => {
  await mockRuntimeConfig(page, MEASUREMENT_ID);
  await mockPublicApi(page);
  await mockGoogle(page);
  const googleRequests = monitorGoogle(page);

  await page.goto("/en/events");
  await expect(page.getByRole("link", { name: event.title })).toBeVisible();
  expect(googleRequests).toEqual([]);
  expect(await gtagCalls(page)).toEqual([]);

  await openPreferences(page);
  await expect(
    page.getByText("Analytics is currently off in this browser."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Keep analytics off" }).click();
  expect(googleRequests).toEqual([]);
  expect(await gtagCalls(page)).toEqual([]);
});

test("opt-in sends one sanitized page_view and fixed cta_click values", async ({
  page,
}) => {
  await page.context().route("https://example.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "source" }),
  );
  await mockRuntimeConfig(page, MEASUREMENT_ID);
  await mockPublicApi(page);
  await mockGoogle(page);
  const googleRequests = monitorGoogle(page);

  await page.goto("/en/events");
  await expect(page.getByRole("link", { name: event.title })).toBeVisible();
  expect(await pageViews(page)).toHaveLength(0);
  expect(googleRequests).toEqual([]);

  await openPreferences(page);
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect(page.getByText("Analytics is currently on in this browser.")).toBeVisible();
  await page
    .getByRole("button", { name: "Close analytics preferences" })
    .click();
  await expect
    .poll(async () => (await pageViews(page)).length)
    .toBe(1);
  await expect
    .poll(() =>
      googleRequests.some((url) =>
        url.startsWith("https://www.googletagmanager.com/gtag/js"),
      ),
    )
    .toBe(true);

  const listView = (await pageViews(page))[0];
  expect(listView[2]).toEqual({
    page_location: `${OFFICIAL_ORIGIN}/en/events`,
    page_title: "Events · TickBase News",
    page_referrer: `${OFFICIAL_ORIGIN}/`,
  });

  await page.getByRole("link", { name: event.title }).click();
  await expect(page).toHaveURL(new RegExp(`/en/events/${event.id}$`));
  await expect
    .poll(async () => (await pageViews(page)).length)
    .toBe(2);

  const detailView = (await pageViews(page))[1];
  expect(detailView[2]).toEqual({
    page_location: `${OFFICIAL_ORIGIN}/en/events/:eventId`,
    page_title: "Event detail · TickBase News",
    page_referrer: `${OFFICIAL_ORIGIN}/`,
  });
  const detailPayload = JSON.stringify(detailView);
  expect(detailPayload).not.toContain(event.id);
  expect(detailPayload).not.toContain(event.summary);
  expect(detailPayload).not.toContain("utm_source");

  const [popup] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByRole("link", { name: /Example Wire/ }).first().click(),
  ]);
  await popup.close();
  await expect
    .poll(async () => (await ctaClicks(page)).length)
    .toBe(1);
  const cta = (await ctaClicks(page))[0];
  expect(cta[2]).toEqual({
    product: "tickbase_news",
    action: "open_source",
    placement: "event_detail",
    language: "en",
    page_location: `${OFFICIAL_ORIGIN}/en/events/:eventId`,
    page_title: "Event detail · TickBase News",
    page_referrer: `${OFFICIAL_ORIGIN}/`,
  });
  expect(JSON.stringify(cta)).not.toContain("example.com");
  expect(JSON.stringify(cta)).not.toContain("utm_source");

  await openPreferences(page);
  await page.getByRole("button", { name: "Withdraw consent" }).click();
  expect(
    await page.evaluate(
      () => Reflect.get(window, `ga-disable-${"G-TEST123456"}`),
    ),
  ).toBe(true);
  expect(
    (await gtagCalls(page)).some((call) => {
      const params = call[2];
      return (
        call[0] === "consent" &&
        call[1] === "update" &&
        typeof params === "object" &&
        params !== null &&
        Reflect.get(params, "analytics_storage") === "denied"
      );
    }),
  ).toBe(true);

  await page.goto("/en/raw");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.waitForTimeout(150);
  expect(await gtagCalls(page)).toEqual([]);
  expect(
    googleRequests.filter((url) =>
      url.startsWith("https://www.googletagmanager.com/gtag/js"),
    ),
  ).toHaveLength(1);
});

test("private and unconsented screens are never tracked", async ({ page }) => {
  await mockRuntimeConfig(page, MEASUREMENT_ID);
  await mockPublicApi(page);
  await mockGoogle(page);
  const googleRequests = monitorGoogle(page);

  await page.goto("/en/sign-in");
  await page.getByRole("button", { name: "Analytics preferences" }).click();
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await page.waitForTimeout(150);

  expect(googleRequests).toEqual([]);
  expect(await gtagCalls(page)).toEqual([]);
});

test("an invalid or missing measurement id cannot enable tracking", async ({
  page,
}) => {
  await mockRuntimeConfig(page, "");
  await mockPublicApi(page);
  await mockGoogle(page);
  const googleRequests = monitorGoogle(page);

  await page.goto("/en/events");
  await expect(page.getByRole("link", { name: event.title })).toBeVisible();
  await openPreferences(page);
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await page.waitForTimeout(150);

  expect(googleRequests).toEqual([]);
  expect(await gtagCalls(page)).toEqual([]);
});

test("a non-official hostname cannot enable tracking", async ({ page }) => {
  const base = new URL(process.env.E2E_BASE_URL!);
  const localOrigin = `${base.protocol}//127.0.0.1${base.port ? `:${base.port}` : ""}`;

  await mockRuntimeConfig(page, MEASUREMENT_ID);
  await mockPublicApi(page);
  await mockGoogle(page);
  const googleRequests = monitorGoogle(page);

  await page.goto(`${localOrigin}/en/events`);
  await expect(page.getByRole("link", { name: event.title })).toBeVisible();
  await openPreferences(page);
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await page.waitForTimeout(150);

  expect(googleRequests).toEqual([]);
  expect(await gtagCalls(page)).toEqual([]);
});

test("case-insensitive public routes still send one page_view", async ({
  page,
}) => {
  await mockRuntimeConfig(page, MEASUREMENT_ID);
  await mockPublicApi(page);
  await mockGoogle(page);

  await page.goto("/en/EVENTS");
  await expect(page.getByRole("link", { name: event.title })).toBeVisible();
  await openPreferences(page);
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect
    .poll(async () => (await pageViews(page)).length)
    .toBe(1);
  expect((await pageViews(page))[0][2]).toEqual({
    page_location: `${OFFICIAL_ORIGIN}/en/events`,
    page_title: "Events · TickBase News",
    page_referrer: `${OFFICIAL_ORIGIN}/`,
  });
});

test("SPA return from a private screen counts as a new public page_view", async ({
  page,
}) => {
  await mockRuntimeConfig(page, MEASUREMENT_ID);
  await mockPublicApi(page);
  await mockGoogle(page);

  await page.goto("/en/events");
  await openPreferences(page);
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect
    .poll(async () => (await pageViews(page)).length)
    .toBe(1);
  await page
    .getByRole("button", { name: "Close analytics preferences" })
    .click();

  await page.locator('a[href^="/en/sign-in?"]').first().click();
  await expect(page).toHaveURL(/\/en\/sign-in\?/);
  await expect
    .poll(() =>
      page.evaluate(() => Reflect.get(window, `ga-disable-${"G-TEST123456"}`)),
    )
    .toBe(true);

  await page.goBack();
  await expect(page).toHaveURL(/\/en\/events$/);
  await expect
    .poll(async () => (await pageViews(page)).length)
    .toBe(2);
});

test("query-only filters and browser back keep one canonical page_view", async ({
  page,
}) => {
  await mockRuntimeConfig(page, MEASUREMENT_ID);
  await mockPublicApi(page);
  await mockGoogle(page);

  await page.goto("/en/events");
  await openPreferences(page);
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect
    .poll(async () => (await pageViews(page)).length)
    .toBe(1);
  await page
    .getByRole("button", { name: "Close analytics preferences" })
    .click();

  await page.getByRole("combobox").first().selectOption("S");
  await expect(page).toHaveURL(/\/en\/events\?severity=S$/);
  await page.waitForTimeout(250);
  expect(await pageViews(page)).toHaveLength(1);

  await page.goBack();
  await expect(page).toHaveURL(/\/en\/events$/);
  await page.waitForTimeout(250);
  expect(await pageViews(page)).toHaveLength(1);
});

test("preferences panel stays inside medium and wide viewports", async ({
  page,
}) => {
  await mockRuntimeConfig(page, MEASUREMENT_ID);
  await mockPublicApi(page);
  await mockGoogle(page);

  for (const width of [1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/en/events");
    await openPreferences(page);
    const metrics = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]');
      return {
        viewport: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        scrollX: window.scrollX,
        right: dialog?.getBoundingClientRect().right ?? 0,
      };
    });
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.viewport);
    expect(metrics.scrollX).toBe(0);
    expect(metrics.right).toBeLessThanOrEqual(metrics.viewport);
    await page
      .getByRole("button", { name: "Close analytics preferences" })
      .click();
  }
});

test("withdrawal reaches other open tabs", async ({ context }) => {
  const first = await context.newPage();
  const second = await context.newPage();
  for (const page of [first, second]) {
    await mockRuntimeConfig(page, MEASUREMENT_ID);
    await mockPublicApi(page);
    await mockGoogle(page);
  }

  await first.goto("/en/events");
  await openPreferences(first);
  await first.getByRole("button", { name: "Allow analytics" }).click();
  await expect
    .poll(async () => (await pageViews(first)).length)
    .toBe(1);
  await first
    .getByRole("button", { name: "Close analytics preferences" })
    .click();

  await second.goto("/en/events");
  await expect
    .poll(() =>
      second.evaluate(() => Reflect.get(window, `ga-disable-${"G-TEST123456"}`)),
    )
    .toBe(false);
  await openPreferences(second);
  await expect(
    second.getByText("Analytics is currently on in this browser."),
  ).toBeVisible();

  await openPreferences(first);
  await first.getByRole("button", { name: "Withdraw consent" }).click();
  await expect
    .poll(() =>
      second.evaluate(() => Reflect.get(window, `ga-disable-${"G-TEST123456"}`)),
    )
    .toBe(true);
  await expect(
    second.getByText("Analytics is currently off in this browser."),
  ).toBeVisible();
});