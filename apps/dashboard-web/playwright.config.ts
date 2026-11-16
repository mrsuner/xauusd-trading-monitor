import { defineConfig } from "@playwright/test";

if (!process.env.E2E_BASE_URL) {
  throw new Error("E2E_BASE_URL must point to a managed dashboard-web test server");
}

export default defineConfig({
  testDir: "./e2e",
  outputDir: process.env.E2E_OUTPUT_DIR,
  use: {
    baseURL: process.env.E2E_BASE_URL,
    browserName: "chromium"
  }
});
