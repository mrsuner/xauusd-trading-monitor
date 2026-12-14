import { defineConfig } from "@playwright/test";

if (!process.env.E2E_BASE_URL) {
  throw new Error("E2E_BASE_URL must point to a managed public-web test server");
}

export default defineConfig({
  testDir: "./e2e",
  outputDir: process.env.E2E_OUTPUT_DIR,
  use: {
    baseURL: process.env.E2E_BASE_URL,
    browserName: "chromium",
    launchOptions: process.env.E2E_HOST_RESOLVER_RULES
      ? {
          args: [
            `--host-resolver-rules=${process.env.E2E_HOST_RESOLVER_RULES}`,
          ],
        }
      : undefined
  }
});
