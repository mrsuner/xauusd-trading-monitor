import type { ReactNode } from "react";
import { Navigate, useParams } from "react-router-dom";
import { isNewsSubscriptionEnabled } from "../config/features";
import { localizedPath, normalizeLanguage } from "../i18n";

/**
 * Route guard for subscription-only screens (digests, notification settings).
 *
 * Evaluated on render, so a deploy can turn the paid surface off without a
 * rebuild. Disabled routes fall back to the localized event feed instead of a
 * 404, keeping shared links useful.
 */
export function SubscriptionOnlyRoute({ children }: { children: ReactNode }) {
  const { lang } = useParams();
  if (!isNewsSubscriptionEnabled()) {
    return <Navigate to={localizedPath(normalizeLanguage(lang), "/events")} replace />;
  }
  return <>{children}</>;
}
