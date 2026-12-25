import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const project = mkdtempSync(join(tmpdir(), "pennywise-browser-"));

try {
  for (const name of [
    "app", "components", "hooks", "lib", "public", "schema",
    "package.json", "postcss.config.mjs", "tailwind.config.ts", "tsconfig.json",
  ]) {
    cpSync(join(root, name), join(project, name), { recursive: true });
  }
  symlinkSync(join(root, "node_modules"), join(project, "node_modules"), "dir");
  cpSync(join(root, "tests/browser/clerk.tsx"), join(project, "clerk.tsx"));
  cpSync(join(root, "tests/browser/clerk-server.ts"), join(project, "clerk-server.ts"));
  // Apply the auth fixture only in this temporary app, outside production builds.
  writeFileSync(join(project, "next.config.mjs"), `
import { resolve } from "node:path";
export default {
  webpack(config) {
    config.resolve.alias["@clerk/nextjs$"] = resolve("clerk.tsx");
    config.resolve.alias["@clerk/nextjs/server$"] = resolve("clerk-server.ts");
    return config;
  },
};
`);

  const server = spawn(process.execPath, [
    join(root, "node_modules/next/dist/bin/next"),
    "dev", "--hostname", "127.0.0.1", "--port", "3479",
  ], { cwd: project, stdio: "inherit", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });

  process.once("SIGINT", () => server.kill("SIGINT"));
  process.once("SIGTERM", () => server.kill("SIGTERM"));
  process.exitCode = await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.once("exit", (code, signal) => resolve(code ?? (signal ? 0 : 1)));
  });
} finally {
  rmSync(project, { recursive: true, force: true });
}
