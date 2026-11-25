import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(root, "dist");

try {
  if (fs.existsSync(output) && fs.lstatSync(output).isSymbolicLink()) {
    throw new Error("Refusing to build into a linked directory.");
  }
} catch (error) {
  if (error && typeof error === "object" && "code" in error && error.code !== "ENOENT") {
    throw error;
  }
}

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

const common = {
  bundle: true,
  target: "es2022",
  minify: true,
  logLevel: "warning",
  absWorkingDir: root,
};

await build({
  ...common,
  entryPoints: { main: "src/main.ts" },
  outdir: output,
  format: "esm",
  platform: "browser",
});

await build({
  ...common,
  entryPoints: ["src/backend.ts"],
  outfile: path.join(output, "backend.cjs"),
  format: "cjs",
  platform: "node",
});

for (const file of ["manifest.json", "styles.css", "README.md", "THIRD-PARTY.md"]) {
  const sourcePath = path.join(root, file);
  if (fs.existsSync(sourcePath)) {
    fs.copyFileSync(sourcePath, path.join(output, file));
  }
}

const mathLiveAssets = path.join(output, "assets/mathlive");
fs.cpSync(path.join(root, "node_modules/mathlive/fonts"), path.join(mathLiveAssets, "fonts"), { recursive: true });
fs.copyFileSync(path.join(root, "node_modules/mathlive/LICENSE.txt"), path.join(mathLiveAssets, "LICENSE.txt"));
const computeEngineAssets = path.join(output, "assets/compute-engine");
fs.mkdirSync(computeEngineAssets, { recursive: true });
fs.copyFileSync(path.join(root, "node_modules/@cortex-js/compute-engine/LICENSE"), path.join(computeEngineAssets, "LICENSE"));


const licensePath = path.join(root, "LICENSE");
if (fs.existsSync(licensePath)) {
  fs.copyFileSync(licensePath, path.join(output, "LICENSE"));
}

await import(new URL("./validate-package.mjs", import.meta.url));

console.log(`Built ${output}`);
