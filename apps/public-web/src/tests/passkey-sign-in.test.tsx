import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isNewsPasskeySignInEnabled } from "../config/features";
import { AccountApiError, PasskeyClientError } from "../features/account/domain/api";
import { AuthPage } from "../features/account/ui/AuthPage";

const mocks = vi.hoisted(() => ({
  getAccountSession: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  loginWithPasskey: vi.fn(),
  passkeySupported: vi.fn(() => true),
  disableCurrentBrowser: vi.fn()
}));

vi.mock("../features/account/domain/api", async (importOriginal) => {
  const original = await importOriginal<typeof import("../features/account/domain/api")>();
  return {
    ...original,
    getAccountSession: mocks.getAccountSession,
    login: mocks.login,
    register: mocks.register,
    logout: mocks.logout,
    loginWithPasskey: mocks.loginWithPasskey,
    passkeySupported: mocks.passkeySupported
  };
});

vi.mock("../features/notifications/domain/webPush", () => ({
  disableCurrentBrowser: mocks.disableCurrentBrowser,
  refreshCurrentBrowser: vi.fn()
}));

vi.mock("../config/account", () => ({
  accountDashboardUrl: "https://dashboard.example.test"
}));

const session = {
  user: { id: "reader-2", name: "Second Reader", email: "second@example.test" },
  news: {
    plan: null,
    status: "none",
    accessAllowed: false,
    cancelAtPeriodEnd: false,
    accessEndsAt: null
  }
};

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
}

function renderAuth(path: string, client = makeClient()) {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/:lang/sign-in" element={<AuthPage mode="login" />} />
          <Route path="/:lang/register" element={<AuthPage mode="register" />} />
          <Route path="/:lang/events" element={<div>Events landing</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAccountSession.mockRejectedValue(
    new AccountApiError(401, "unauthenticated", "Unauthenticated.")
  );
  mocks.passkeySupported.mockReturnValue(true);
  mocks.disableCurrentBrowser.mockResolvedValue(undefined);
  delete window.__TICKBASE_NEWS_CONFIG__;
});

afterEach(() => {
  cleanup();
  delete window.__TICKBASE_NEWS_CONFIG__;
});

describe("News passkey sign-in flag", () => {
  it("defaults to false when nothing is configured", () => {
    expect(isNewsPasskeySignInEnabled()).toBe(false);
  });

  it.each([
    [true, true],
    ["true", true],
    [" TRUE ", true],
    [false, false],
    ["false", false],
    ["1", false],
    ["", false]
  ] as const)("reads %j as %s at call time", (value, expected) => {
    window.__TICKBASE_NEWS_CONFIG__ = { PUBLIC_NEWS_PASSKEY_SIGN_IN_ENABLED: value };
    expect(isNewsPasskeySignInEnabled()).toBe(expected);
  });
});

describe("AuthPage passkey sign-in", () => {
  it("keeps the button hidden by default and leaves password sign-in working", async () => {
    const user = userEvent.setup();
    mocks.login.mockResolvedValue(session);
    renderAuth("/en/sign-in");

    expect(screen.queryByRole("button", { name: "Sign in with a passkey" })).toBeNull();
    await user.type(screen.getByRole("textbox", { name: "Email" }), "reader@example.test");
    await user.type(screen.getByLabelText("Password", { selector: "input" }), "password-123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByText("Events landing")).toBeTruthy();
    expect(mocks.login.mock.calls[0]?.[0]).toEqual({
      email: "reader@example.test",
      password: "password-123"
    });
    expect(mocks.loginWithPasskey).not.toHaveBeenCalled();
  });

  it("shows the explicit passkey button and Dashboard management link when enabled", () => {
    window.__TICKBASE_NEWS_CONFIG__ = { PUBLIC_NEWS_PASSKEY_SIGN_IN_ENABLED: "true" };
    renderAuth("/en/sign-in");

    expect(screen.getByRole("button", { name: "Sign in with a passkey" })).toBeTruthy();
    const manage = screen.getByRole("link", {
      name: "Manage passkeys in TickBase Dashboard"
    });
    expect(manage.getAttribute("href")).toBe(
      "https://dashboard.example.test/settings#passkeys"
    );
  });

  it("hides the passkey button on registration and unsupported browsers", () => {
    window.__TICKBASE_NEWS_CONFIG__ = { PUBLIC_NEWS_PASSKEY_SIGN_IN_ENABLED: "true" };
    renderAuth("/en/register");
    expect(screen.queryByRole("button", { name: "Sign in with a passkey" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Create your account" })).toBeTruthy();
    cleanup();

    mocks.passkeySupported.mockReturnValue(false);
    renderAuth("/en/sign-in");
    expect(screen.queryByRole("button", { name: "Sign in with a passkey" })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  it("signs in with a passkey, replaces the session, clears old account caches, and navigates", async () => {
    window.__TICKBASE_NEWS_CONFIG__ = { PUBLIC_NEWS_PASSKEY_SIGN_IN_ENABLED: "true" };
    const user = userEvent.setup();
    mocks.loginWithPasskey.mockResolvedValue(session);
    const client = makeClient();
    client.setQueryData(["news-digests", "list", "en"], [{ id: "old-digest" }]);
    client.setQueryData(["news-digests", "detail", "old-digest", "en"], { id: "old-digest" });
    client.setQueryData(["news-notifications", "preferences"], { access: "active" });
    client.setQueryData(["reader-preferences"], { contentLanguage: "en", minSeverity: "A" });
    renderAuth("/en/sign-in?returnTo=%2Fen%2Fevents", client);

    await user.click(screen.getByRole("button", { name: "Sign in with a passkey" }));

    expect(await screen.findByText("Events landing")).toBeTruthy();
    expect(mocks.loginWithPasskey).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(["account", "session"])).toEqual(session);
    const keys = client.getQueryCache().findAll().map((query) => query.queryKey);
    expect(keys).not.toContainEqual(["news-digests", "list", "en"]);
    expect(keys).not.toContainEqual(["news-digests", "detail", "old-digest", "en"]);
    expect(keys).not.toContainEqual(["news-notifications", "preferences"]);
    expect(keys).not.toContainEqual(["reader-preferences"]);
  });

  it("shows a cancellation message and keeps the password form usable", async () => {
    window.__TICKBASE_NEWS_CONFIG__ = { PUBLIC_NEWS_PASSKEY_SIGN_IN_ENABLED: "true" };
    const user = userEvent.setup();
    mocks.loginWithPasskey.mockRejectedValue(new PasskeyClientError("cancelled"));
    mocks.login.mockResolvedValue(session);
    renderAuth("/en/sign-in");

    await user.click(screen.getByRole("button", { name: "Sign in with a passkey" }));

    expect(
      await screen.findByText(
        "Passkey prompt was cancelled or unavailable. Use another sign-in method."
      )
    ).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Email" })).toBeTruthy();
    await user.type(screen.getByRole("textbox", { name: "Email" }), "reader@example.test");
    await user.type(screen.getByLabelText("Password", { selector: "input" }), "password-123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Events landing")).toBeTruthy();
  });

  it.each([
    [422, "Passkey sign-in failed. Use another sign-in method."],
    [429, "Too many passkey attempts. Try again shortly or use another method."],
    [404, "Passkeys are not available for this site."],
    [403, "Passkeys are not available for this site."]
  ] as const)("maps Account HTTP %s to a generic localized error", async (status, message) => {
    window.__TICKBASE_NEWS_CONFIG__ = { PUBLIC_NEWS_PASSKEY_SIGN_IN_ENABLED: "true" };
    const user = userEvent.setup();
    mocks.loginWithPasskey.mockRejectedValue(
      new AccountApiError(status, "request_failed", "Account internal error details")
    );
    renderAuth("/en/sign-in");

    await user.click(screen.getByRole("button", { name: "Sign in with a passkey" }));

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByText("Account internal error details")).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  it("clears old account caches on password login as well", async () => {
    const user = userEvent.setup();
    mocks.login.mockResolvedValue(session);
    const client = makeClient();
    client.setQueryData(["news-digests", "list", "en"], [{ id: "old-digest" }]);
    client.setQueryData(["news-notifications", "preferences"], { access: "active" });
    renderAuth("/en/sign-in", client);

    await user.type(screen.getByRole("textbox", { name: "Email" }), "second@example.test");
    await user.type(screen.getByLabelText("Password", { selector: "input" }), "password-123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(screen.getByText("Events landing")).toBeTruthy());
    expect(client.getQueryData(["account", "session"])).toEqual(session);
    const keys = client.getQueryCache().findAll().map((query) => query.queryKey);
    expect(keys).not.toContainEqual(["news-digests", "list", "en"]);
    expect(keys).not.toContainEqual(["news-notifications", "preferences"]);
  });
});
