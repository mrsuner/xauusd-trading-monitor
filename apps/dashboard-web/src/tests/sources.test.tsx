import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import i18n from "../i18n";
import { Sources } from "../pages/Sources";

const apiMocks = vi.hoisted(() => ({
  sources: vi.fn(),
  sourceHealth: vi.fn(),
  createSource: vi.fn(),
  updateSource: vi.fn()
}));

vi.mock("../api/client", () => ({ api: apiMocks }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("creates a source from the operator form and refreshes the registry", async () => {
  await i18n.changeLanguage("en");
  apiMocks.sources.mockResolvedValue({ items: [], total: 0 });
  apiMocks.sourceHealth.mockResolvedValue({ items: [], total: 0 });
  apiMocks.createSource.mockResolvedValue({ id: "new-source" });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const user = userEvent.setup();

  render(<QueryClientProvider client={queryClient}><Sources /></QueryClientProvider>);
  await screen.findByText("No sources found.");
  await user.click(screen.getByRole("button", { name: "Add Source" }));
  const dialog = screen.getByRole("dialog", { name: "Add Source" });
  await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Fed Updates");
  await user.type(within(dialog).getByRole("textbox", { name: "Handle or URL" }), "fed-updates");
  await user.click(within(dialog).getByRole("button", { name: "Save" }));

  await waitFor(() => expect(apiMocks.createSource).toHaveBeenCalledWith(expect.objectContaining({
    name: "Fed Updates",
    handle_or_url: "fed-updates",
    source_type: "telegram",
    enabled: true
  })));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(apiMocks.sources.mock.calls.length).toBeGreaterThan(1);
});

it("preserves collector configuration when editing a source", async () => {
  await i18n.changeLanguage("en");
  const source = {
    id: "source-1",
    name: "Configured feed",
    handle_or_url: "configured-feed",
    source_type: "rss",
    source_group: "international_media",
    official_level: "official",
    stance: null,
    language: "en",
    priority: "P1",
    reliability_score: 80,
    latency_score: 60,
    requires_confirmation: false,
    translation_policy: "full",
    translation_priority: "normal",
    translation_max_chars: null,
    always_full_translate: false,
    telegram_alert_enabled: true,
    pushover_alert_enabled: false,
    telegram_min_severity: "B",
    pushover_min_severity: "S",
    alert_weight: 60,
    alert_rate_limit_per_hour: null,
    alert_cooldown_minutes: null,
    enabled: true,
    source_config: { headers: { "X-Feed-Mode": "stable" }, selector: "article" },
    archived_at: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z"
  };
  apiMocks.sources.mockResolvedValue({ items: [source], total: 1 });
  apiMocks.sourceHealth.mockResolvedValue({ items: [], total: 0 });
  apiMocks.updateSource.mockResolvedValue(source);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const user = userEvent.setup();

  render(<QueryClientProvider client={queryClient}><Sources /></QueryClientProvider>);
  await screen.findByText("Configured feed");
  await user.click(screen.getByRole("button", { name: "Edit" }));
  const dialog = screen.getByRole("dialog", { name: "Edit Source" });
  await user.clear(within(dialog).getByRole("textbox", { name: "Name" }));
  await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Updated feed");
  await user.click(within(dialog).getByRole("button", { name: "Save" }));

  await waitFor(() => expect(apiMocks.updateSource).toHaveBeenCalledWith("source-1", expect.objectContaining({
    name: "Updated feed",
    source_config: source.source_config
  })));
});
