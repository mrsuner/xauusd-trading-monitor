import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { routes } from "../routes";

const ORIGIN = "https://news.thetickbase.com";
const source = readFileSync("public/llms.txt", "utf8");

function languageRoutePatterns(): string[] {
  const languageRoute = routes.find((route) => route.path === "/:lang");
  return (languageRoute?.children ?? [])
    .map((route) => route.path)
    .filter((path): path is string => Boolean(path))
    .map((path) => `/${path.replace(/:[A-Za-z0-9_]+/g, "[^/]+")}`);
}

function extractInternalPaths(text: string): string[] {
  return Array.from(text.matchAll(/https:\/\/news\.thetickbase\.com[^\s)]*/g), (match) => {
    const url = new URL(match[0]);
    return decodeURIComponent(url.pathname);
  });
}

describe("public llms.txt", () => {
  const routePatterns = languageRoutePatterns();

  it("links only to existing TickBase News routes", () => {
    const paths = extractInternalPaths(source);
    expect(paths.length).toBeGreaterThan(0);

    for (const pathname of paths) {
      if (pathname === "/") continue;
      const withoutLanguage = pathname.replace(/^\/(?:en|zh-Hant|ja|th)(?=\/|$)/, "");
      const matchesRoute = routePatterns.some((pattern) =>
        new RegExp(`^${pattern}/?$`).test(withoutLanguage),
      );
      expect(matchesRoute, `No route for ${pathname}`).toBe(true);
    }
  });

  it("covers the actual public and account entry points", () => {
    for (const path of [
      "/en/events",
      "/en/events/{eventId}",
      "/en/raw",
      "/en/raw/{rawItemId}",
      "/en/topics",
      "/en/tags/{tag}",
      "/en/about",
      "/en/status",
      "/en/support",
      "/en/app",
      "/en/sign-in",
      "/en/register",
      "/en/reading-preferences",
      "/en/notifications",
      "/en/digests",
      "/en/digests/{digestId}",
    ]) {
      expect(source, `Missing ${path}`).toContain(`${ORIGIN}${path}`);
    }
  });

  it("does not overstate mobile downloads or subscription-only availability", () => {
    expect(source).toMatch(/coming soon/i);
    expect(source).toMatch(/active News subscription/i);
    expect(source).toMatch(/News subscription feature is disabled/i);
  });
});
