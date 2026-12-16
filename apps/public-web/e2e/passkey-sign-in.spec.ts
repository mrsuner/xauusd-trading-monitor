import { expect, test, type Route } from "@playwright/test";
import { execFile, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { resolve, sep } from "node:path";

type BridgeCookie = {
  name: string;
  value: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: string;
};

type BridgeResponse = {
  status: number;
  body: string;
  headers?: Record<string, string>;
  cookies: BridgeCookie[];
  subjects: string[];
};

const HELPER_HTML = `<!doctype html>
<html>
<body>
<pre id="status">passkey helper</pre>
<script>
window.__passkeyAction = async (action, payload = {}) => {
  const jsonHeaders = { Accept: "application/json" };
  async function csrf() {
    const response = await fetch("/api/v1/auth/web/csrf-token", { credentials: "include", headers: jsonHeaders });
    if (!response.ok) throw new Error("csrf " + response.status);
    const body = await response.json();
    return body.data.csrf_token;
  }
  async function api(path, options = {}) {
    const response = await fetch(path, { credentials: "include", ...options, headers: { ...jsonHeaders, ...(options.headers || {}) } });
    const text = await response.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch {}
    if (!response.ok) throw new Error(path + " " + response.status + " " + text);
    return body;
  }
  if (action === "login") {
    const token = await csrf();
    return api("/api/v1/auth/web/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-TOKEN": token },
      body: JSON.stringify({ email: payload.email, password: payload.password }),
    });
  }
  if (action === "logout") {
    const token = await csrf();
    return api("/api/v1/auth/web/logout", { method: "POST", headers: { "X-CSRF-TOKEN": token } });
  }
  if (action === "register") {
    const token = await csrf();
    const options = await api("/api/v1/auth/web/passkeys/register/options", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-TOKEN": token },
      body: "{}",
    });
    const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(options.data.publicKey);
    const credential = await navigator.credentials.create({ publicKey });
    if (!credential) throw new Error("no credential");
    return api("/api/v1/auth/web/passkeys/register/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-TOKEN": token },
      body: JSON.stringify({
        ceremonyId: options.data.ceremonyId,
        name: payload.name,
        credential: credential.toJSON(),
      }),
    });
  }
  if (action === "revoke-all") {
    const token = await csrf();
    const list = await api("/api/v1/auth/web/passkeys");
    const removed = [];
    for (const key of list.data.keys) {
      await api("/api/v1/auth/web/passkeys/" + key.id, {
        method: "DELETE",
        headers: { "X-CSRF-TOKEN": token },
      });
      removed.push(key.name);
    }
    return { removed };
  }
  throw new Error("unknown action " + action);
};
</script>
</body>
</html>`;

async function fulfillPublicApi(route: Route, pathname: string) {
  if (pathname === "/api/events") {
    return route.fulfill({ json: { items: [], page: 1, page_size: 20, total: 0 } });
  }
  if (pathname === "/api/raw-items") {
    return route.fulfill({ json: { items: [], page: 1, page_size: 6, total: 0 } });
  }
  if (pathname === "/api/tags" || pathname === "/api/categories") {
    return route.fulfill({ json: { items: [] } });
  }
  if (pathname === "/api/stats/overview") {
    return route.fulfill({
      json: { total_events: 0, s_events: 0, a_events: 0, latest_event_time: null }
    });
  }
  if (pathname === "/api/subscription-catalog") {
    return route.fulfill({ json: { categories: [], tags: [] } });
  }
  return route.fulfill({ status: 404, json: {} });
}

test("News passkey sign-in, reload, recovery revocation, and fallback", async ({
  page,
  context,
  browserName,
  baseURL
}) => {
  test.skip(
    browserName !== "chromium" || !process.env.TICKBASE_PASSKEY_E2E,
    "Requires Chromium, an isolated Laravel database, and a public-web build"
  );
  test.setTimeout(120000);

  const cwd = process.cwd();
  const appRoot = existsSync(resolve(cwd, "dist/index.html"))
    ? cwd
    : existsSync(resolve(cwd, "apps/public-web/dist/index.html"))
      ? resolve(cwd, "apps/public-web")
      : "";
  if (!appRoot) {
    throw new Error("Build public-web before running passkey E2E");
  }
  const repoRoot = resolve(appRoot, "../..");
  const distRoot = resolve(appRoot, "dist");
  const accountRoot = process.env.TICKBASE_ACCOUNT_ROOT
    ? resolve(process.env.TICKBASE_ACCOUNT_ROOT)
    : resolve(repoRoot, "../tickbase/apps/account");
  if (!existsSync(resolve(accountRoot, "vendor/autoload.php"))) {
    throw new Error("Set TICKBASE_ACCOUNT_ROOT to the sibling tickbase Account app");
  }

  const newsOrigin = (baseURL ?? "http://localhost:18103").replace(/\/$/, "");
  const accountOrigin = (
    process.env.TICKBASE_ACCOUNT_E2E_ORIGIN ?? "http://localhost:23701"
  ).replace(/\/$/, "");
  if (
    new URL(newsOrigin).hostname !== "localhost" ||
    new URL(accountOrigin).hostname !== "localhost"
  ) {
    throw new Error("Passkey E2E requires localhost origins for the localhost RP ID");
  }

  const workspace = resolve(repoRoot, ".agent-tmp/T-20261216-29");
  mkdirSync(workspace, { recursive: true });
  const directory = mkdtempSync(resolve(workspace, "passkey-"));
  const database = resolve(directory, "browser.sqlite");
  writeFileSync(database, "");

  const env = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    TICKBASE_ACCOUNT_ROOT: accountRoot,
    APP_ENV: "local",
    APP_DEBUG: "false",
    APP_KEY: "base64:" + randomBytes(32).toString("base64"),
    APP_URL: accountOrigin,
    FRONTEND_URL: newsOrigin,
    APP_LOCALE: "en",
    DB_CONNECTION: "sqlite",
    DB_DATABASE: database,
    DB_URL: "",
    SESSION_DRIVER: "database",
    SESSION_DOMAIN: "null",
    SESSION_SECURE_COOKIE: "false",
    SESSION_SAME_SITE: "lax",
    SESSION_HTTP_ONLY: "true",
    CACHE_STORE: "database",
    QUEUE_CONNECTION: "sync",
    MAIL_MAILER: "array",
    MAIL_FROM_ADDRESS: "noreply@example.test",
    LOG_CHANNEL: "null",
    BCRYPT_ROUNDS: "4",
    SANCTUM_STATEFUL_DOMAINS: `${new URL(accountOrigin).host},${new URL(newsOrigin).host}`,
    CORS_ALLOWED_ORIGINS: `${newsOrigin},${accountOrigin}`,
    PASSKEYS_RP_ID: "localhost",
    PASSKEYS_DASHBOARD_ORIGIN: accountOrigin,
    PASSKEYS_NEWS_ORIGIN: newsOrigin,
    PASSKEYS_DASHBOARD_ENABLED: "true",
    PASSKEYS_DASHBOARD_LOGIN: "true",
    PASSKEYS_DASHBOARD_ENROLL: "true",
    PASSKEYS_NEWS_ENABLED: "true",
    PASSKEYS_NEWS_LOGIN: "true",
    AUTH_RATE_LIMIT_ENABLED: "false",
    AUTH_EMAIL_VERIFICATION_REQUIRED_FOR_LOGIN: "false",
    AUTH_LOGIN_NOTIFICATION_ENABLED: "false",
    NEWS_PAID_FEATURES_ENABLED: "false",
    OTP_DRIVER: "database"
  };

  const kernelScript = resolve(appRoot, "e2e/support/account-kernel.php");
  const kernelSync = <T,>(payload: Record<string, unknown>): T => {
    const output = execFileSync("php", [kernelScript], {
      cwd: accountRoot,
      env,
      input: JSON.stringify(payload),
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024
    });
    return JSON.parse(output) as T;
  };
  const kernelAsync = <T,>(payload: Record<string, unknown>): Promise<T> => {
    const { promise, resolve: resolveOutput, reject: rejectOutput } =
      Promise.withResolvers<T>();
    const child = execFile(
      "php",
      [kernelScript],
      {
        cwd: accountRoot,
        env,
        encoding: "utf8",
        maxBuffer: 10 * 1024 * 1024
      },
      (error, stdout) => {
        if (error) {
          rejectOutput(error);
          return;
        }
        try {
          resolveOutput(JSON.parse(stdout) as T);
        } catch (parseError) {
          rejectOutput(parseError);
        }
      }
    );
    child.stdin?.end(JSON.stringify(payload));
    return promise;
  };

  const notices: string[] = [];
  const sameSite = (value: string): "Strict" | "Lax" | "None" => {
    const normalized = value.toLowerCase();
    if (normalized === "strict") return "Strict";
    if (normalized === "none") return "None";
    return "Lax";
  };
  const storeCookies = async (cookies: BridgeCookie[]) => {
    if (!cookies.length) return;
    await context.addCookies(
      cookies.map((cookie) => ({
        name: cookie.name,
        value: cookie.value,
        url: accountOrigin,
        expires: cookie.expires > 0 ? cookie.expires : -1,
        httpOnly: cookie.httpOnly,
        secure: cookie.secure,
        sameSite: sameSite(cookie.sameSite)
      }))
    );
  };

  kernelSync({ action: "init" });

  let passkeyEnabled = false;
  let meNewsRequests = 0;
  const verifyStatuses: number[] = [];

  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.origin === newsOrigin) {
      if (url.pathname === "/env.js") {
        return route.fulfill({
          contentType: "application/javascript",
          body: `window.__TICKBASE_NEWS_CONFIG__ = ${JSON.stringify({
            PUBLIC_API_BASE_URL: "/api",
            ACCOUNT_API_BASE_URL: `${accountOrigin}/api/v1`,
            ACCOUNT_DASHBOARD_URL: accountOrigin,
            PUBLIC_SUPPORTED_LANGUAGES: "en,zh-Hant,ja,th",
            PUBLIC_DEFAULT_LANGUAGE: "en",
            PUBLIC_NEWS_SUBSCRIPTION_ENABLED: "true",
            PUBLIC_NEWS_PASSKEY_SIGN_IN_ENABLED: passkeyEnabled ? "true" : ""
          })};`
        });
      }
      if (url.pathname.startsWith("/api/")) {
        return fulfillPublicApi(route, url.pathname);
      }
      const relative = url.pathname.includes(".") ? "." + url.pathname : "index.html";
      const file = resolve(distRoot, relative);
      if (!file.startsWith(distRoot + sep) || !existsSync(file)) {
        return route.fulfill({ status: 404, body: "Not found" });
      }
      return route.fulfill({ path: file });
    }

    if (url.origin === accountOrigin) {
      const originHeader = request.headers()["origin"] ?? newsOrigin;
      if (request.method() === "OPTIONS") {
        return route.fulfill({
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": originHeader,
            "Access-Control-Allow-Credentials": "true",
            "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Accept, Content-Type, X-CSRF-TOKEN",
            "Vary": "Origin"
          },
          body: ""
        });
      }
      if (url.pathname === "/__passkey-helper") {
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: HELPER_HTML
        });
      }
      if (!url.pathname.startsWith("/api/")) {
        return route.fulfill({ status: 404, json: {} });
      }

      if (url.pathname === "/api/v1/me/news") meNewsRequests += 1;
      const cookies: Record<string, string> = Object.fromEntries(
        (await context.cookies(accountOrigin)).map((cookie) => [
          cookie.name,
          decodeURIComponent(cookie.value)
        ])
      );
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(request.headers())) {
        if (name === "cookie" || name === "sec-fetch-site") continue;
        headers[name] = value;
      }

      const result = await kernelAsync<BridgeResponse>({
        action: "request",
        path: url.pathname + url.search,
        method: request.method(),
        body: request.postData() ?? "",
        headers,
        cookies
      });

      if (url.pathname === "/api/v1/auth/web/passkeys/login/verify") {
        verifyStatuses.push(result.status);
      }
      notices.push(...(result.subjects ?? []));
      await storeCookies(result.cookies ?? []);
      return route.fulfill({
        status: result.status,
        headers: result.headers ?? {},
        body: result.body ?? ""
      });
    }

    return route.abort();
  });

  const helperAction = async <T,>(
    name: string,
    payload: Record<string, unknown> = {}
  ): Promise<T> =>
    (await page.evaluate(
      async ({ action, data }) => {
        const helper = Reflect.get(window, "__passkeyAction");
        if (typeof helper !== "function") throw new Error("passkey helper missing");
        return await Reflect.apply(helper, window, [action, data]);
      },
      { action: name, data: payload }
    )) as T;

  const cdp = await context.newCDPSession(page);
  try {
    await cdp.send("WebAuthn.enable");
    const authenticatorId = (
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true
        }
      })
    ).authenticatorId;

    await page.goto(`${accountOrigin}/__passkey-helper`);
    await helperAction("login", {
      email: "passkey@example.test",
      password: "passkey-password"
    });
    await helperAction("register", { name: "News laptop" });
    const afterRegister = kernelSync<{ keys: { name: string }[] }>({ action: "passkeys" });
    expect(afterRegister.keys.map((key) => key.name)).toEqual(["News laptop"]);
    await helperAction("logout");

    passkeyEnabled = false;
    await page.goto(`${newsOrigin}/en/sign-in`);
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toHaveCount(0);

    passkeyEnabled = true;
    await page.reload();
    const passkeyButton = page.getByRole("button", {
      name: "Sign in with a passkey",
      exact: true
    });
    await expect(passkeyButton).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Manage passkeys in TickBase Dashboard" })
    ).toHaveAttribute("href", `${accountOrigin}/settings#passkeys`);

    await passkeyButton.click();
    const accountMenu = page.getByRole("button", { name: "Account menu" });
    await expect(accountMenu).toBeVisible();
    await accountMenu.click();
    await expect(page.getByText("passkey@example.test")).toBeVisible();
    await expect(page.getByText("Passkey Tester")).toBeVisible();
    await expect(page.getByText("FREE", { exact: true })).toBeVisible();
    expect(meNewsRequests).toBeGreaterThan(0);
    expect(verifyStatuses).toEqual([200]);

    const meNewsBeforeReload = meNewsRequests;
    await page.reload();
    await expect(accountMenu).toBeVisible();
    expect(meNewsRequests).toBeGreaterThan(meNewsBeforeReload);
    await accountMenu.click();
    await expect(page.getByText("passkey@example.test")).toBeVisible();

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();

    await page.goto(`${accountOrigin}/__passkey-helper`);
    await helperAction("login", {
      email: "passkey@example.test",
      password: "passkey-password"
    });
    const revoked = await helperAction<{ removed: string[] }>("revoke-all");
    expect(revoked.removed).toEqual(["News laptop"]);
    const afterRevoke = kernelSync<{ keys: { name: string }[] }>({ action: "passkeys" });
    expect(afterRevoke.keys).toEqual([]);
    await helperAction("logout");

    await page.goto(`${newsOrigin}/en/sign-in`);
    await expect(passkeyButton).toBeVisible();
    await passkeyButton.click();
    await expect(
      page.getByText("Passkey sign-in failed. Use another sign-in method.")
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    expect(verifyStatuses).toEqual([200, 422]);

    await page.getByRole("textbox", { name: "Email" }).fill("passkey@example.test");
    await page.getByLabel("Password", { exact: true }).fill("passkey-password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(accountMenu).toBeVisible();
    await accountMenu.click();
    await expect(page.getByText("passkey@example.test")).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();

    await page.goto(`${newsOrigin}/en/sign-in`);
    await page.getByRole("textbox", { name: "Email" }).fill("second@example.test");
    await page.getByLabel("Password", { exact: true }).fill("second-password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(accountMenu).toBeVisible();
    await accountMenu.click();
    await expect(page.getByText("second@example.test")).toBeVisible();
    await expect(page.getByText("passkey@example.test")).toHaveCount(0);

    expect(
      notices.filter(
        (subject) => subject === "A passkey was added to your TickBase account"
      )
    ).toHaveLength(1);
    expect(
      notices.filter(
        (subject) => subject === "A passkey was removed from your TickBase account"
      )
    ).toHaveLength(1);

    await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
  } finally {
    try {
      await cdp.detach();
    } catch {
      // The browser may already be closed after a timeout.
    }
    rmSync(directory, { recursive: true, force: true });
  }
});
