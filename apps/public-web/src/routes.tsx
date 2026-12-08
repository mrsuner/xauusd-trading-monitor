import type { RouteObject } from "react-router-dom";
import { Navigate, useLocation, useParams } from "react-router-dom";
import { Layout } from "./components/Layout";
import { SubscriptionOnlyRoute } from "./components/SubscriptionOnlyRoute";
import { defaultLanguage, isLanguage, localizedPath } from "./i18n";
import { AboutPage } from "./pages/AboutPage";
import { AppPage } from "./pages/AppPage";
import { EventDetailPage } from "./pages/EventDetailPage";
import { EventsPage } from "./pages/EventsPage";
import { RawItemDetailPage } from "./pages/RawItemDetailPage";
import { RawItemsPage } from "./pages/RawItemsPage";
import { StatusPage } from "./pages/StatusPage";
import { SupportPage } from "./pages/SupportPage";
import { TagPage } from "./pages/TagPage";
import { TopicsPage } from "./pages/TopicsPage";
import { AuthPage } from "./features/account/ui/AuthPage";
import { NotificationSettingsPage } from "./features/notifications/ui/NotificationSettingsPage";
import { DigestDetailPage } from "./features/notifications/ui/DigestDetailPage";
import { DigestsPage } from "./features/notifications/ui/DigestsPage";
import { ReaderPreferencesPage } from "./features/reader-preferences/ui/ReaderPreferencesPage";

/**
 * Route table shared by the browser router and tests. Subscription-only
 * screens sit behind `SubscriptionOnlyRoute`, which falls back to the event
 * feed when the paid feature flag is off.
 */
export const routes: RouteObject[] = [
  { path: "/", element: <Navigate to={localizedPath(defaultLanguage, "/events")} replace /> },
  { path: "/events", element: <LegacyRedirect /> },
  { path: "/events/:eventId", element: <LegacyRedirect /> },
  { path: "/raw", element: <LegacyRedirect /> },
  { path: "/raw/:rawItemId", element: <LegacyRedirect /> },
  { path: "/tags/:tag", element: <LegacyRedirect /> },
  { path: "/topics", element: <LegacyRedirect /> },
  { path: "/about", element: <LegacyRedirect /> },
  { path: "/app", element: <LegacyRedirect /> },
  { path: "/status", element: <LegacyRedirect /> },
  { path: "/support", element: <LegacyRedirect /> },
  { path: "/notifications", element: <LegacyRedirect /> },
  { path: "/reading-preferences", element: <LegacyRedirect /> },
  { path: "/digests", element: <LegacyRedirect /> },
  { path: "/digests/:digestId", element: <LegacyRedirect /> },
  { path: "/sign-in", element: <LegacyRedirect /> },
  { path: "/register", element: <LegacyRedirect /> },
  {
    path: "/:lang",
    element: <LanguageLayout />,
    children: [
      { index: true, element: <Navigate to="events" replace /> },
      { path: "events", element: <EventsPage /> },
      { path: "events/:eventId", element: <EventDetailPage /> },
      { path: "raw", element: <RawItemsPage /> },
      { path: "raw/:rawItemId", element: <RawItemDetailPage /> },
      { path: "tags/:tag", element: <TagPage /> },
      { path: "topics", element: <TopicsPage /> },
      { path: "about", element: <AboutPage /> },
      { path: "app", element: <AppPage /> },
      { path: "status", element: <StatusPage /> },
      { path: "support", element: <SupportPage /> },
      { path: "notifications", element: <SubscriptionOnlyRoute><NotificationSettingsPage /></SubscriptionOnlyRoute> },
      { path: "reading-preferences", element: <ReaderPreferencesPage /> },
      { path: "digests", element: <SubscriptionOnlyRoute><DigestsPage /></SubscriptionOnlyRoute> },
      { path: "digests/:digestId", element: <SubscriptionOnlyRoute><DigestDetailPage /></SubscriptionOnlyRoute> },
      { path: "sign-in", element: <AuthPage mode="login" /> },
      { path: "register", element: <AuthPage mode="register" /> }
    ]
  }
];

function LanguageLayout() {
  const { lang } = useParams();
  if (!isLanguage(lang)) {
    return <Navigate to={localizedPath(defaultLanguage, "/events")} replace />;
  }
  return <Layout />;
}

function LegacyRedirect() {
  const location = useLocation();
  return <Navigate to={localizedPath(defaultLanguage, location.pathname, location.search)} replace />;
}
