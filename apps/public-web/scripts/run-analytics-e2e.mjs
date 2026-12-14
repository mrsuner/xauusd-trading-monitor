import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const outputDir = fileURLToPath(
  new URL("../../../.agent-tmp/ticknews-ga4/playwright", import.meta.url),
);
const port = process.env.GA_E2E_PORT ?? "29170";
const officialHost = "news.thetickbase.com";

if (!existsSync(path.join(appRoot, "dist", "index.html"))) {
  console.error("dist/index.html is missing. Run `npm run build` first.");
  process.exit(1);
}

const server = spawn(
  path.join(appRoot, "node_modules", ".bin", "vite"),
  ["preview", "--host", "127.0.0.1", "--port", port, "--strictPort"],
  { cwd: appRoot, stdio: ["ignore", "pipe", "pipe"] },
);

server.stdout.on("data", (chunk) => process.stdout.write(chunk));
server.stderr.on("data", (chunk) => process.stderr.write(chunk));

let serverExited = false;
server.on("exit", () => {
  serverExited = true;
});

async function waitForServer(timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (serverExited) throw new Error("vite preview exited before it was ready");
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`);
      if (response.ok) return;
    } catch {
      // Keep waiting for the preview server to bind.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`vite preview did not become ready on port ${port}`);
}

function runTests() {
  return new Promise((resolve, reject) => {
    const tests = spawn(
      path.join(appRoot, "node_modules", ".bin", "playwright"),
      ["test", "e2e/analytics.spec.ts"],
      {
        cwd: appRoot,
        stdio: "inherit",
        env: {
          ...process.env,
          E2E_BASE_URL: `http://${officialHost}:${port}`,
          E2E_HOST_RESOLVER_RULES: `MAP ${officialHost} 127.0.0.1`,
          E2E_OUTPUT_DIR: outputDir,
        },
      },
    );
    tests.on("error", reject);
    tests.on("exit", (code) => resolve(code ?? 1));
  });
}

try {
  await waitForServer();
  const code = await runTests();
  process.exitCode = code;
} finally {
  server.kill("SIGTERM");
}