#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] ?? new URL("..", import.meta.url).pathname);
const dist = path.resolve(process.argv[3] ?? path.join(root, "dist"));

function fail(message) {
  throw new Error(`Package validation failed: ${message}`);
}
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { fail(`${path.relative(root, file)} is not valid JSON (${error instanceof Error ? error.message : "read error"})`); }
}
function requiredFile(relative) {
  const file = path.join(dist, relative);
  let stat;
  try { stat = fs.lstatSync(file); }
  catch { fail(`missing ${relative}`); }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size === 0) fail(`${relative} must be a non-empty regular file`);
  return file;
}
function requiredDirectory(relative) {
  const directory = path.join(dist, relative);
  let stat;
  try { stat = fs.lstatSync(directory); }
  catch { fail(`missing ${relative}/`); }
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail(`${relative}/ must be a real directory`);
  return directory;
}

const manifest = readJson(path.join(dist, "manifest.json"));
for (const key of ["apiVersion", "id", "name", "version", "minAppVersion"]) {
  if (manifest[key] === undefined) fail(`manifest is missing ${key}`);
}
if (manifest.apiVersion !== 1) fail("manifest.apiVersion must be 1");
if (manifest.id !== "math-formula") fail("manifest.id must be math-formula");
if (manifest.version !== "0.2.0") fail("manifest.version must match the current release (0.2.0)");
if (!/^\d+\.\d+\.\d+$/.test(manifest.minAppVersion)) fail("manifest.minAppVersion must be x.y.z");
if (manifest.main !== "main.js" || manifest.backend !== "backend.cjs" || manifest.styles !== "styles.css") fail("manifest entry names are inconsistent");

requiredFile("main.js");
requiredFile("backend.cjs");
requiredFile("styles.css");
requiredFile("README.md");
requiredFile("THIRD-PARTY.md");
requiredDirectory("assets/mathlive/fonts");
requiredFile("assets/mathlive/LICENSE.txt");
requiredFile("assets/compute-engine/LICENSE");
const fontFiles = fs.readdirSync(path.join(dist, "assets/mathlive/fonts"), { withFileTypes: true })
  .filter(entry => entry.isFile() && /\.(woff2?|ttf|otf)$/iu.test(entry.name));
if (!fontFiles.length) fail("assets/mathlive/fonts contains no font files");

console.log(`Validated ${path.relative(process.cwd(), dist)} (${fontFiles.length} MathLive font files)`);
