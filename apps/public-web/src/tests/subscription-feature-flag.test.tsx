import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router-dom";
import { Layout } from "../components/Layout";
import { isNewsSubscriptionEnabled } from "../config/features";
import { routes } from "../routes";

const api = vi.hoisted(() => ({
  getAccountSession: vi.fn(),
  refreshCurrentBrowser: vi.fn(),
  listEvents: vi.fn(),
  listTags: vi.fn(),
  listCategories: vi.fn(),
  getOverviewStats: vi.fn(),
}));

vi.mock("../features/account/domain/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../features/account/domain/api")>()),
  getAccountSession: api.getAccountSession,
}));
vi.mock("../features/notifications/domain/webPush", () => ({
  refreshCurrentBrowser: api.refreshCurrentBrowser,
  disableCurrentBrowser: vi.fn(),
}));
vi.mock("../config/account", () => ({
  accountDashboardUrl: "https://dashboard.example.test",
}));
vi.mock("../api/client", () => ({
  listEvents: api.listEvents,
  listTags: api.listTags,
  listCategories: api.listCategories,
  getOverviewStats: api.getOverviewStats,
}));

function renderLayout() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/en/events"]}>
        <Layout />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
  return router;
}

beforeEach(() => {
  vi.clearAllMocks();
  api.getAccountSession.mockResolvedValue({
    user: { id: "reader-1", name: "Reader One", email: "reader@example.test" },
    news: { plan: null, status: "none", accessAllowed: false, cancelAtPeriodEnd: false, accessEndsAt: null },
  });
  api.refreshCurrentBrowser.mockResolvedValue(undefined);
  api.listEvents.mockResolvedValue({ items: [], page: 1, page_size: 20, total: 0 });
  api.listTags.mockResolvedValue([]);
  api.listCategories.mockResolvedValue([]);
  api.getOverviewStats.mockResolvedValue({ total_events: 0, s_events: 0, a_events: 0, latest_event_time: null });
});

afterEach(() => {
  cleanup();
  delete window.__TICKBASE_NEWS_CONFIG__;
});

describe("isNewsSubscriptionEnabled", () => {
  it("defaults to false when nothing is configured", () => {
    expect(isNewsSubscriptionEnabled()).toBe(false);
  });

  it.each([
    [true, true],
    ["true", true],
    [" TRUE ", true],
    [false, false],
    ["false", false],
    ["1", false],
    ["", false],
  ] as const)("reads %j as %s at call time", (value, expected) => {
    window.__TICKBASE_NEWS_CONFIG__ = { PUBLIC_NEWS_SUBSCRIPTION_ENABLED: value };
    expect(isNewsSubscriptionEnabled()).toBe(expected);
  });
});

describe("account menu subscription gating", () => {
  it("hides paid features and the plan badge while keeping free account actions when disabled", async () => {
    const user = userEvent.setup();
    renderLayout();

    await user.click(await screen.findByRole("button", { name: "Account menu" }));

    expect(screen.getByRole("link", { name: /Reading preferences/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Sign out/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Daily digests/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Notifications/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Account & subscription/ })).toBeNull();
    expect(screen.queryByText("FREE")).toBeNull();
    expect(screen.queryByText("NEWS PRO")).toBeNull();
    expect(api.refreshCurrentBrowser).not.toHaveBeenCalled();
  });

  it("shows paid features and the plan badge when enabled", async () => {
    window.__TICKBASE_NEWS_CONFIG__ = { PUBLIC_NEWS_SUBSCRIPTION_ENABLED: "true" };
    const user = userEvent.setup();
    renderLayout();

    await user.click(await screen.findByRole("button", { name: "Account menu" }));

    expect(screen.getByRole("link", { name: /Reading preferences/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Daily digests/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Notifications/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Account & subscription/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Sign out/ })).toBeTruthy();
    expect(screen.getByText("FREE")).toBeTruthy();
    await waitFor(() => expect(api.refreshCurrentBrowser).toHaveBeenCalledWith("reader-1"));
  });
});

describe("subscription route guard", () => {
  it.each(["/en/notifications", "/en/digests", "/en/digests/edition-1"])(
    "redirects %s to the event feed when the flag is off",
    async (path) => {
      const router = renderAt(path);
      await waitFor(() => expect(router.state.location.pathname).toBe("/en/events"));
      expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
    }
  );

  it("keeps reading preferences reachable when the flag is off", async () => {
    const router = renderAt("/en/reading-preferences");
    await waitFor(() => expect(router.state.location.pathname).toBe("/en/reading-preferences"));
    expect(await screen.findByRole("heading", { name: "Reading preferences" })).toBeTruthy();
  });
});
