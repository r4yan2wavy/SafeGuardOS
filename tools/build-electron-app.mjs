#!/usr/bin/env node
/**
 * Build one Electron app in this repository.
 *
 * Usage (from an app directory): node ../../tools/build-electron-app.mjs
 *
 * Layout expected in each app:
 *   index.html              renderer entry (Vite)
 *   src/renderer/           React renderer sources
 *   src/main/main.ts        Electron main process entry
 *   src/preload/preload.ts  preload script (contextBridge only)
 *   vite.config.ts          must use base: "./"
 *
 * Output:
 *   dist/                   Vite renderer output
 *   release/                runnable unpacked Electron app:
 *     package.json  main.cjs  preload.cjs  renderer/
 */
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const appDir = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8"));
const releaseDir = path.join(appDir, "release");
const rendererDir = path.join(releaseDir, "renderer");

function fail(message) {
  console.error(`\n[build] ${message}\n`);
  process.exit(1);
}

for (const required of ["index.html", "src/main/main.ts", "src/preload/preload.ts", "vite.config.ts"]) {
  if (!fs.existsSync(path.join(appDir, required))) fail(`missing ${required} in ${appDir}`);
}

console.log(`[build] ${pkg.name}: renderer`);
try {
  execFileSync("npx", ["vite", "build"], { cwd: appDir, stdio: "inherit" });
} catch {
  fail("renderer build failed");
}

console.log(`[build] ${pkg.name}: main + preload`);
try {
  await build({
    absWorkingDir: appDir,
    entryPoints: {
      main: "src/main/main.ts",
      preload: "src/preload/preload.ts",
    },
    outdir: releaseDir,
    outExtension: { ".js": ".cjs" },
    bundle: true,
    platform: "node",
    target: "node22",
    format: "cjs",
    external: ["electron"],
    sourcemap: false,
    logLevel: "info",
  });
} catch {
  fail("main/preload build failed");
}

fs.rmSync(rendererDir, { recursive: true, force: true });
fs.cpSync(path.join(appDir, "dist"), rendererDir, { recursive: true });
fs.writeFileSync(
  path.join(releaseDir, "package.json"),
  JSON.stringify(
    {
      name: pkg.name,
      productName: pkg.productName ?? "SafeguardOS",
      version: pkg.version ?? "0.1.0",
      description: pkg.description ?? "SafeguardOS application",
      main: "main.cjs",
    },
    null,
    2,
  ) + "\n",
);

// Hardening: the runtime never needs these in the shipped bundle.
for (const forbidden of ["node_modules", ".env", ".map"]) {
  if (fs.existsSync(path.join(releaseDir, forbidden))) {
    fail(`refusing to ship ${forbidden} inside ${releaseDir}`);
  }
}

console.log(`[build] ${pkg.name}: ok -> ${path.relative(process.cwd(), releaseDir)}`);
