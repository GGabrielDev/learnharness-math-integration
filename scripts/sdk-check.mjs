#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

export const PLACEHOLDER_VERSION = "0.0.0-placeholder";

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`${file} is not valid JSON (${error instanceof Error ? error.message : "read error"})`); }
}

export function inspectSdk(sdkDirectory) {
  const directory = path.resolve(sdkDirectory);
  const packageFile = path.join(directory, "package.json");
  const indexFile = path.join(directory, "index.d.ts");
  const packageJson = readJson(packageFile);
  const problems = [];
  if (packageJson.name !== "learnharness-plugin-api") problems.push("package name must be learnharness-plugin-api");
  if (packageJson.version === PLACEHOLDER_VERSION || /placeholder/i.test(String(packageJson.version ?? ""))) problems.push("SDK is the local placeholder");
  if (!/^\d+\.\d+\.\d+(?:[-+].*)?$/.test(String(packageJson.version ?? ""))) problems.push("SDK package version must be a concrete semver");
  if (!fs.existsSync(indexFile) || fs.statSync(indexFile).size === 0) problems.push("SDK index.d.ts is missing or empty");
  const sourceDirectory = path.join(directory, "src");
  if (!fs.existsSync(sourceDirectory) || !fs.statSync(sourceDirectory).isDirectory()) problems.push("SDK source declaration tree is missing");
  const metadataFile = path.join(directory, "learnharness-sdk.json");
  let metadata;
  if (fs.existsSync(metadataFile)) {
    try { metadata = readJson(metadataFile); }
    catch (error) { problems.push(error.message); }
    if (metadata && metadata.pluginApiVersion !== 1) problems.push("SDK metadata pluginApiVersion must be 1");
  }
  return { directory, packageJson, metadata, problems, exact: problems.length === 0 };
}

export function assertExactSdk(sdkDirectory) {
  const result = inspectSdk(sdkDirectory);
  if (!result.exact) throw new Error(`LearnHarness SDK check failed for ${result.directory}: ${result.problems.join("; ")}`);
  return result;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const directory = path.resolve(process.argv[2] ?? ".sdk");
  try {
    const result = assertExactSdk(directory);
    const app = result.metadata?.appVersion ? ` for LearnHarness ${result.metadata.appVersion}` : "";
    console.log(`Validated exact LearnHarness plugin SDK ${result.packageJson.version}${app}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
