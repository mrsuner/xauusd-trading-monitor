import { expect, test } from "@playwright/test";

const event = {
  id: "event-1",
  upstream_event_id: "upstream-1",
  idempotency_key: "event:upstream-1:v1",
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
  public_source_links: [],
  topic_tags: ["fed"],
  content_category: "monetary_policy",
  mentioned_actors: ["Federal Reserve"],
  route_metadata: {}
};

test("reader opens an event from the public feed", async ({ page }) => {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!path.startsWith("/api/")) {
      await route.continue();
      return;
    }
    if (path === "/api/events") {
      await route.fulfill({ json: { items: [event], page: 1, page_size: 20, total: 1 } });
      return;
    }
    if (path === "/api/events/event-1") {
      await route.fulfill({ json: event });
      return;
    }
    if (path === "/api/raw-items") {
      await route.fulfill({ json: { items: [], page: 1, page_size: 6, total: 0 } });
      return;
    }
    if (path === "/api/tags" || path === "/api/categories") {
      await route.fulfill({ json: { items: [] } });
      return;
    }
    if (path === "/api/stats/overview") {
      await route.fulfill({ json: { total_events: 1, s_events: 0, a_events: 1, latest_event_time: event.event_time } });
      return;
    }
    await route.fulfill({ status: 404, json: { error: "Unexpected test request" } });
  });

  await page.goto("/en/events");
  await page.getByRole("link", { name: event.title }).click();
  await expect(page).toHaveURL(/\/en\/events\/event-1$/);
  await expect(page.getByRole("heading", { level: 1, name: event.title })).toBeVisible();
  await expect(page.getByText(event.summary, { exact: true }).first()).toBeVisible();
});
