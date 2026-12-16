/**
 * Personal subscription and paid-feature UI switch.
 *
 * Read at call time (not module load) so deploys can flip
 * `PUBLIC_NEWS_SUBSCRIPTION_ENABLED` in `env.js` without a rebuild, and so tests
 * can toggle `window.__TICKBASE_NEWS_CONFIG__` between renders.
 *
 * Only the exact values `true` and `"true"` (trimmed, case-insensitive) enable
 * the feature; everything else, including an unset flag, keeps it off.
 */
export function isNewsSubscriptionEnabled(): boolean {
  return flagEnabled(
    window.__TICKBASE_NEWS_CONFIG__?.PUBLIC_NEWS_SUBSCRIPTION_ENABLED ??
      import.meta.env.VITE_PUBLIC_NEWS_SUBSCRIPTION_ENABLED
  );
}

/**
 * Web passkey sign-in switch. Defaults to off and is read at call time so
 * deployments can enable or disable the News button via `env.js` without a
 * rebuild.
 */
export function isNewsPasskeySignInEnabled(): boolean {
  return flagEnabled(
    window.__TICKBASE_NEWS_CONFIG__?.PUBLIC_NEWS_PASSKEY_SIGN_IN_ENABLED ??
      import.meta.env.VITE_PUBLIC_NEWS_PASSKEY_SIGN_IN_ENABLED
  );
}

function flagEnabled(value: unknown): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  return String(value ?? "").trim().toLowerCase() === "true";
}
