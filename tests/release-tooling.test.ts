import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const sdkCheck = path.join(root, "scripts", "sdk-check.mjs");

function run(directory: string): string {
  return execFileSync(process.execPath, [sdkCheck, directory], { cwd: root, encoding: "utf8" });
}

test("SDK check accepts the exact development SDK", () => {
  assert.match(run(path.join(root, ".sdk")), /Validated exact LearnHarness plugin SDK 1\.0\.0/);
});

test("SDK check rejects a placeholder SDK", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "learnharness-sdk-placeholder-"));
  mkdirSync(path.join(directory, "src"), { recursive: true });
  writeFileSync(path.join(directory, "package.json"), JSON.stringify({ name: "learnharness-plugin-api", version: "0.0.0-placeholder", types: "index.d.ts" }));
  writeFileSync(path.join(directory, "index.d.ts"), "// placeholder SDK");
  assert.throws(() => run(directory), /placeholder|source declaration tree/i);
});

test("SDK check accepts a concrete generated SDK shape", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "learnharness-sdk-"));
  mkdirSync(path.join(directory, "src", "core"), { recursive: true });
  writeFileSync(path.join(directory, "package.json"), JSON.stringify({ name: "learnharness-plugin-api", version: "1.0.0", types: "index.d.ts" }));
  writeFileSync(path.join(directory, "index.d.ts"), "export type {};");
  writeFileSync(path.join(directory, "src", "core", "plugins.d.ts"), "export type {};");
  writeFileSync(path.join(directory, "learnharness-sdk.json"), JSON.stringify({ appVersion: "0.7.0", pluginApiVersion: 1, sdkVersion: "1.0.0" }));
  assert.match(run(directory), /Validated exact LearnHarness plugin SDK 1\.0\.0/);
});

test("package manifest remains the 0.1.0 math-formula package", () => {
  const manifest = JSON.parse(readFileSync(path.join(root, "manifest.json"), "utf8"));
  assert.equal(manifest.id, "math-formula");
  assert.equal(manifest.version, "0.1.0");
});
