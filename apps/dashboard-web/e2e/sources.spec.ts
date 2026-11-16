import { expect, test } from "@playwright/test";

test("operator creates a source and sees it in the registry", async ({ page }) => {
  let source: Record<string, unknown> | null = null;
  await page.addInitScript(() => {
    Object.assign(window, {
      __XAUUSD_DASHBOARD_CONFIG__: { DASHBOARD_API_BASE_URL: "/mock-api", DASHBOARD_API_TOKEN: "" }
    });
  });
  await page.route("**/mock-api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/mock-api/sources" && request.method() === "POST") {
      source = {
        ...request.postDataJSON(),
        id: "source-1",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z"
      };
      await route.fulfill({ json: source });
      return;
    }
    if (path === "/mock-api/sources") {
      await route.fulfill({ json: { items: source ? [source] : [], page: 1, page_size: 200, total: source ? 1 : 0 } });
      return;
    }
    if (path === "/mock-api/source-health") {
      await route.fulfill({ json: { items: [], page: 1, page_size: 300, total: 0 } });
      return;
    }
    await route.fulfill({ status: 404, json: { error: { message: "Unexpected test request" } } });
  });

  await page.goto("/sources");
  await expect(page.getByText("No sources found.")).toBeVisible();
  await page.getByRole("button", { name: "Add Source" }).click();
  const dialog = page.getByRole("dialog", { name: "Add Source" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Fed Updates");
  await dialog.getByRole("textbox", { name: "Handle or URL" }).fill("fed-updates");
  await dialog.getByRole("button", { name: "Save" }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Fed Updates" })).toBeVisible();
  expect(source).toMatchObject({ name: "Fed Updates", handle_or_url: "fed-updates", enabled: true });
});
