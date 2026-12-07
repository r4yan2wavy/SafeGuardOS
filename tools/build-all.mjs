#!/usr/bin/env node
/** Build every Electron application in a deterministic order. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const appsDir = path.join(root, "apps");
const names = fs
  .readdirSync(appsDir)
  .filter((name) => fs.existsSync(path.join(appsDir, name, "package.json")))
  .sort();

if (names.length === 0) {
  console.error("No apps found.");
  process.exit(1);
}

for (const name of names) {
  const dir = path.join(appsDir, name);
  console.log(`\n=== ${name} ===`);
  execFileSync(process.execPath, [path.join(root, "tools", "build-electron-app.mjs")], {
    cwd: dir,
    stdio: "inherit",
  });
}
console.log("\nAll applications built.");
