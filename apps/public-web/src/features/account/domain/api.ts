import type { AccountSession, LoginInput, RegisterInput } from "./models";
import { mapAccountSession } from "./models";

const runtimeConfig = window.__TICKBASE_NEWS_CONFIG__ ?? {};
const accountApiBaseUrl =
  runtimeConfig.ACCOUNT_API_BASE_URL || import.meta.env.VITE_ACCOUNT_API_BASE_URL || "";

const mutatingMethods: Record<string, true> = {
  POST: true,
  PUT: true,
  PATCH: true,
  DELETE: true
};
let csrfToken: string | null = null;

type PublicKeyCredentialConstructor = typeof PublicKeyCredential & {
  parseRequestOptionsFromJSON?: (
    options: Record<string, unknown>
  ) => PublicKeyCredentialRequestOptions;
};

export class AccountApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string[]>
  ) {
    super(message);
    this.name = "AccountApiError";
  }
}

export class PasskeyClientError extends Error {
  constructor(public code: "unsupported" | "cancelled" | "unavailable") {
    super(code);
    this.name = "PasskeyClientError";
  }
}

export function resetCsrfToken(): void {
  csrfToken = null;
}

export function passkeySupported(): boolean {
  if (
    typeof window === "undefined" ||
    typeof PublicKeyCredential === "undefined" ||
    typeof navigator === "undefined" ||
    !navigator.credentials
  ) {
    return false;
  }

  const ctor = PublicKeyCredential as PublicKeyCredentialConstructor;
  const prototype: unknown = PublicKeyCredential.prototype;

  return (
    typeof ctor.parseRequestOptionsFromJSON === "function" &&
    typeof prototype === "object" &&
    prototype !== null &&
    "toJSON" in prototype &&
    typeof prototype.toJSON === "function"
  );
}

function credentialToJson(credential: PublicKeyCredential): unknown {
  if (!("toJSON" in credential) || typeof credential.toJSON !== "function") {
    throw new PasskeyClientError("unavailable");
  }
  return credential.toJSON();
}

function isPasskeyCancellation(error: unknown): boolean {
  return (
    typeof DOMException !== "undefined" &&
    error instanceof DOMException &&
    (error.name === "NotAllowedError" ||
      error.name === "AbortError" ||
      error.name === "InvalidStateError")
  );
}

export async function getAccountSession(): Promise<AccountSession> {
  const body = await accountRequest<{
    data: Parameters<typeof mapAccountSession>[0];
  }>("/me/news");
  return mapAccountSession(body.data);
}

export async function login(input: LoginInput): Promise<AccountSession> {
  await accountRequest("/auth/web/login", { method: "POST", body: input });
  // Laravel rotates the session after authentication, which also invalidates
  // the pre-login CSRF token used by the login request.
  resetCsrfToken();
  return getAccountSession();
}

export async function loginWithPasskey(): Promise<AccountSession> {
  if (!passkeySupported()) {
    throw new PasskeyClientError("unsupported");
  }

  const options = await accountRequest<{
    data: { publicKey: Record<string, unknown>; ceremonyId: string };
  }>("/auth/web/passkeys/login/options", { method: "POST", body: {} });

  const ctor = PublicKeyCredential as PublicKeyCredentialConstructor;
  let credential: Credential | null;
  try {
    if (typeof ctor.parseRequestOptionsFromJSON !== "function") {
      throw new PasskeyClientError("unsupported");
    }
    const publicKey = ctor.parseRequestOptionsFromJSON(options.data.publicKey);
    credential = await navigator.credentials.get({ publicKey });
  } catch (error) {
    if (error instanceof PasskeyClientError) throw error;
    if (isPasskeyCancellation(error)) throw new PasskeyClientError("cancelled");
    throw new PasskeyClientError("unavailable");
  }

  if (!(credential instanceof PublicKeyCredential)) {
    throw new PasskeyClientError("unavailable");
  }

  const credentialJson = credentialToJson(credential);
  await accountRequest("/auth/web/passkeys/login/verify", {
    method: "POST",
    body: { ceremonyId: options.data.ceremonyId, credential: credentialJson }
  });
  // Laravel rotates the session after passkey authentication, invalidating the
  // ceremony CSRF token and any cached pre-login token.
  resetCsrfToken();
  return getAccountSession();
}

export async function register(input: RegisterInput): Promise<AccountSession> {
  await accountRequest("/auth/web/register", {
    method: "POST",
    body: {
      name: input.name,
      email: input.email,
      password: input.password,
      password_confirmation: input.passwordConfirmation
    }
  });
  resetCsrfToken();
  return getAccountSession();
}

export async function logout(): Promise<void> {
  await accountRequest("/auth/web/logout", { method: "POST" });
  resetCsrfToken();
}

interface RequestOptions {
  method?: string;
  body?: unknown;
}

export async function accountRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return sendAccountRequest<T>(path, options, true);
}

async function sendAccountRequest<T>(
  path: string,
  options: RequestOptions,
  retryOnCsrfFailure: boolean
): Promise<T> {
  if (!accountApiBaseUrl) {
    throw new AccountApiError(500, "account_api_not_configured", "ACCOUNT_API_BASE_URL is not configured.");
  }

  const method = (options.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = { Accept: "application/json" };
  if (mutatingMethods[method] === true) {
    headers["X-CSRF-TOKEN"] = await ensureCsrfToken();
  }

  let body: BodyInit | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }

  const response = await fetch(`${accountApiBaseUrl.replace(/\/$/, "")}${path}`, {
    method,
    headers,
    body,
    credentials: "include"
  });

  if (response.status === 204) return null as T;

  if (!response.ok && response.status === 419) {
    resetCsrfToken();
    if (retryOnCsrfFailure && mutatingMethods[method] === true) {
      await response.text().catch(() => undefined);
      return sendAccountRequest<T>(path, options, false);
    }
  }

  const payload = await parseJson(response);
  if (!response.ok) {
    const error = payload as {
      error?: string;
      message?: string;
      errors?: Record<string, string[]>;
      fields?: Record<string, string[]>;
    } | null;
    throw new AccountApiError(
      response.status,
      error?.error ?? "request_failed",
      error?.message ?? "Account request failed.",
      error?.errors ?? error?.fields
    );
  }

  return payload as T;
}

async function ensureCsrfToken(): Promise<string> {
  if (csrfToken) return csrfToken;
  if (!accountApiBaseUrl) {
    throw new AccountApiError(500, "account_api_not_configured", "ACCOUNT_API_BASE_URL is not configured.");
  }

  const response = await fetch(`${accountApiBaseUrl.replace(/\/$/, "")}/auth/web/csrf-token`, {
    credentials: "include",
    headers: { Accept: "application/json" }
  });
  const payload = (await parseJson(response)) as { data?: { csrf_token?: string }; message?: string } | null;
  if (!response.ok || !payload?.data?.csrf_token) {
    throw new AccountApiError(
      response.status || 500,
      "csrf_unavailable",
      payload?.message ?? "CSRF protection is unavailable."
    );
  }

  csrfToken = payload.data.csrf_token;
  return csrfToken;
}

async function parseJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
