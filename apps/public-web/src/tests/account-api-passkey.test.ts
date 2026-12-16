import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  window.__TICKBASE_NEWS_CONFIG__ = {
    ACCOUNT_API_BASE_URL: "https://account.example.test/api/v1"
  };
});

import {
  AccountApiError,
  PasskeyClientError,
  loginWithPasskey,
  logout,
  passkeySupported,
  resetCsrfToken
} from "../features/account/domain/api";

const BASE = "https://account.example.test/api/v1";

class FakePublicKeyCredential {
  static parseRequestOptionsFromJSON = vi.fn((options: Record<string, unknown>) => options);

  constructor(private readonly payload: unknown) {}

  toJSON() {
    return this.payload;
  }
}

const originalPublicKeyCredential = Object.getOwnPropertyDescriptor(
  globalThis,
  "PublicKeyCredential"
);
const originalCredentials = Object.getOwnPropertyDescriptor(navigator, "credentials");

function fakeCredential(payload: unknown): Credential {
  return new FakePublicKeyCredential(payload) as unknown as Credential;
}

function installWebAuthn(
  getResult: Credential | null | (() => Promise<Credential | null>)
) {
  Object.defineProperty(globalThis, "PublicKeyCredential", {
    configurable: true,
    writable: true,
    value: FakePublicKeyCredential
  });
  const get = vi.fn(async () =>
    typeof getResult === "function" ? getResult() : getResult
  );
  Object.defineProperty(navigator, "credentials", {
    configurable: true,
    value: { get }
  });
  return get;
}

function restoreWebAuthn() {
  if (originalPublicKeyCredential) {
    Object.defineProperty(globalThis, "PublicKeyCredential", originalPublicKeyCredential);
  } else {
    Reflect.deleteProperty(globalThis, "PublicKeyCredential");
  }
  if (originalCredentials) {
    Object.defineProperty(navigator, "credentials", originalCredentials);
  } else {
    Reflect.deleteProperty(navigator, "credentials");
  }
}

type FetchCall = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
};

function response(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

function mockFetch(
  handler: (call: FetchCall, calls: FetchCall[]) => Response | Promise<Response>
) {
  const calls: FetchCall[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: FetchCall = {
      url: String(input),
      method: (init?.method ?? "GET").toUpperCase(),
      headers: Object.fromEntries(
        Object.entries((init?.headers ?? {}) as Record<string, string>)
      ),
      body: typeof init?.body === "string" ? init.body : undefined
    };
    calls.push(call);
    return handler(call, calls);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, calls };
}

function loginOptionsResponse() {
  return response({
    data: {
      publicKey: {
        challenge: "challenge-value",
        rpId: "thetickbase.com",
        timeout: 60000,
        userVerification: "required",
        allowCredentials: []
      },
      ceremonyId: "a".repeat(64)
    }
  });
}

function sessionResponse() {
  return response({
    data: {
      user: { id: 7, name: "Passkey Reader", email: "reader@example.test" },
      news: {
        plan: null,
        status: "none",
        access_allowed: false,
        cancel_at_period_end: false,
        access_ends_at: null
      }
    }
  });
}

beforeEach(() => {
  resetCsrfToken();
  vi.clearAllMocks();
  delete window.__TICKBASE_NEWS_CONFIG__;
  window.__TICKBASE_NEWS_CONFIG__ = {
    ACCOUNT_API_BASE_URL: "https://account.example.test/api/v1"
  };
});

afterEach(() => {
  restoreWebAuthn();
  resetCsrfToken();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete window.__TICKBASE_NEWS_CONFIG__;
});

describe("web passkey login client", () => {
  it("runs options, browser assertion, verify, clears CSRF, and reloads /me/news", async () => {
    const get = installWebAuthn(
      fakeCredential({ id: "cred-1", type: "public-key" })
    );
    let csrfCount = 0;
    const { calls } = mockFetch((call) => {
      if (call.url === `${BASE}/auth/web/csrf-token`) {
        csrfCount += 1;
        return response({ data: { csrf_token: `csrf-${csrfCount}` } });
      }
      if (call.url === `${BASE}/auth/web/passkeys/login/options`) {
        expect(call.headers["X-CSRF-TOKEN"]).toBe("csrf-1");
        expect(call.body).toBe("{}");
        return loginOptionsResponse();
      }
      if (call.url === `${BASE}/auth/web/passkeys/login/verify`) {
        expect(call.headers["X-CSRF-TOKEN"]).toBe("csrf-1");
        expect(JSON.parse(call.body ?? "{}")).toEqual({
          ceremonyId: "a".repeat(64),
          credential: { id: "cred-1", type: "public-key" }
        });
        return response({
          data: { user: { id: 7, name: "Passkey Reader", email: "reader@example.test" } },
          message: "Logged in successfully."
        });
      }
      if (call.url === `${BASE}/me/news`) {
        return sessionResponse();
      }
      if (call.url === `${BASE}/auth/web/logout`) {
        expect(call.headers["X-CSRF-TOKEN"]).toBe("csrf-2");
        return response(null, 204);
      }
      throw new Error(`Unexpected request: ${call.method} ${call.url}`);
    });

    const session = await loginWithPasskey();

    expect(get).toHaveBeenCalledWith({
      publicKey: expect.objectContaining({ challenge: "challenge-value", rpId: "thetickbase.com" })
    });
    expect(session.user).toEqual({ id: "7", name: "Passkey Reader", email: "reader@example.test" });
    expect(session.news.accessAllowed).toBe(false);
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      `GET ${BASE}/auth/web/csrf-token`,
      `POST ${BASE}/auth/web/passkeys/login/options`,
      `POST ${BASE}/auth/web/passkeys/login/verify`,
      `GET ${BASE}/me/news`
    ]);

    await logout();
    expect(csrfCount).toBe(2);
  });

  it("retries a mutation once with a refreshed CSRF token after HTTP 419", async () => {
    installWebAuthn(fakeCredential({ id: "cred-1", type: "public-key" }));
    let csrfCount = 0;
    let optionsCount = 0;
    const { calls } = mockFetch((call) => {
      if (call.url === `${BASE}/auth/web/csrf-token`) {
        csrfCount += 1;
        return response({ data: { csrf_token: `csrf-${csrfCount}` } });
      }
      if (call.url === `${BASE}/auth/web/passkeys/login/options`) {
        optionsCount += 1;
        if (optionsCount === 1) {
          return response({ message: "CSRF token mismatch." }, 419);
        }
        expect(call.headers["X-CSRF-TOKEN"]).toBe("csrf-2");
        return loginOptionsResponse();
      }
      if (call.url === `${BASE}/auth/web/passkeys/login/verify`) {
        return response({
          data: { user: { id: 7, name: "Passkey Reader", email: "reader@example.test" } },
          message: "Logged in successfully."
        });
      }
      if (call.url === `${BASE}/me/news`) {
        return sessionResponse();
      }
      throw new Error(`Unexpected request: ${call.method} ${call.url}`);
    });

    const session = await loginWithPasskey();

    expect(session.user.id).toBe("7");
    expect(csrfCount).toBe(2);
    expect(optionsCount).toBe(2);
    expect(
      calls
        .filter((call) => call.url.endsWith("/passkeys/login/options"))
        .map((call) => call.headers["X-CSRF-TOKEN"])
    ).toEqual(["csrf-1", "csrf-2"]);
  });

  it("maps a cancelled browser prompt without calling verify or logging account errors", async () => {
    installWebAuthn(async () => {
      throw new DOMException("The operation either timed out or was not allowed.", "NotAllowedError");
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { calls } = mockFetch((call) => {
      if (call.url === `${BASE}/auth/web/csrf-token`) {
        return response({ data: { csrf_token: "csrf-1" } });
      }
      if (call.url === `${BASE}/auth/web/passkeys/login/options`) {
        return loginOptionsResponse();
      }
      throw new Error(`Unexpected request: ${call.method} ${call.url}`);
    });

    await expect(loginWithPasskey()).rejects.toMatchObject({
      name: "PasskeyClientError",
      code: "cancelled"
    });
    expect(calls.map((call) => call.url)).toEqual([
      `${BASE}/auth/web/csrf-token`,
      `${BASE}/auth/web/passkeys/login/options`
    ]);
    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleWarn).not.toHaveBeenCalled();
  });

  it("surfaces a generic 422 verification failure without logging the Account payload", async () => {
    installWebAuthn(fakeCredential({ id: "cred-1", type: "public-key" }));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockFetch((call) => {
      if (call.url === `${BASE}/auth/web/csrf-token`) {
        return response({ data: { csrf_token: "csrf-1" } });
      }
      if (call.url === `${BASE}/auth/web/passkeys/login/options`) {
        return loginOptionsResponse();
      }
      if (call.url === `${BASE}/auth/web/passkeys/login/verify`) {
        return response(
          {
            message: "Passkey verification failed.",
            errors: { credential: ["Passkey verification failed."] }
          },
          422
        );
      }
      throw new Error(`Unexpected request: ${call.method} ${call.url}`);
    });

    await expect(loginWithPasskey()).rejects.toMatchObject({
      name: "AccountApiError",
      status: 422,
      fields: { credential: ["Passkey verification failed."] }
    });
    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleWarn).not.toHaveBeenCalled();
  });

  it("rejects unsupported browsers before issuing a ceremony", async () => {
    restoreWebAuthn();
    const { fetchMock } = mockFetch(() => {
      throw new Error("fetch must not be called");
    });

    expect(passkeySupported()).toBe(false);
    await expect(loginWithPasskey()).rejects.toBeInstanceOf(PasskeyClientError);
    await expect(loginWithPasskey()).rejects.toMatchObject({ code: "unsupported" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requires WebAuthn JSON helpers on the browser credential API", () => {
    Object.defineProperty(globalThis, "PublicKeyCredential", {
      configurable: true,
      writable: true,
      value: class {
        static parseRequestOptionsFromJSON = undefined;
        toJSON() {
          return {};
        }
      }
    });
    Object.defineProperty(navigator, "credentials", {
      configurable: true,
      value: { get: vi.fn() }
    });

    expect(passkeySupported()).toBe(false);
    expect(new AccountApiError(422, "request_failed", "Passkey verification failed.").status).toBe(422);
  });
});
