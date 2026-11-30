import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const root = path.resolve(new URL("..", import.meta.url).pathname);
const dist = path.join(root, "dist");

test("generated package contains the allowlisted MathLive asset layout", () => {
  execFileSync("npm", ["run", "build"], { cwd: root, stdio: "pipe" });
  execFileSync(process.execPath, [path.join(root, "scripts/validate-package.mjs"), root, dist], { cwd: root, stdio: "pipe" });
  const manifest = JSON.parse(readFileSync(path.join(dist, "manifest.json"), "utf8"));
  assert.equal(manifest.id, "math-formula");
  assert.equal(manifest.version, "0.2.0");
  assert.equal(existsSync(path.join(dist, "assets/mathlive/LICENSE.txt")), true);
  assert.equal(existsSync(path.join(dist, "THIRD-PARTY.md")), true);
});

test("package validator rejects a missing bundled license", () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), "math-plugin-package-"));
  try {
    execFileSync(process.execPath, [path.join(root, "scripts/validate-package.mjs"), root, temp], { cwd: root, stdio: "pipe" });
    assert.fail("expected validator to reject the incomplete package");
  } catch (error) {
    assert.match(String(error), /Package validation failed/);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
