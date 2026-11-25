import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const { CHROMIUM_PATH, PUPPETEER_MODULE = "puppeteer-core" } = process.env;
if (!CHROMIUM_PATH) throw new Error("Set CHROMIUM_PATH to a local Chromium or Chrome executable. See docs/visual-assets.md.");
const { default: puppeteer } = await import(isAbsolute(PUPPETEER_MODULE) ? pathToFileURL(PUPPETEER_MODULE).href : PUPPETEER_MODULE);
const fixture = await readFile(join(root, "tests/fixtures/visual-assets.html"));
const dist = join(root, "dist");
const output = join(root, "assets/screenshots");
const width = 1920, height = 1080;

// Use the same source files and route shape as the browser editor smoke test.
// Serve only the fixture and the built frontend entries/font assets.
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const file = url.pathname;
  if (file === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(fixture);
    return;
  }
  const font = /^\/assets\/mathlive\/fonts\/[\w.-]+\.woff2$/u.test(file);
  const type = file === "/main.js" ? "text/javascript" : file === "/styles.css" ? "text/css" : font ? "font/woff2" : null;
  if (!type) { res.writeHead(404).end(); return; }
  try {
    const bytes = await readFile(join(dist, file.slice(1)));
    res.writeHead(200, { "Content-Type": type }).end(bytes);
  } catch { res.writeHead(404).end(); }
});

const captures = [
  { name: "formula-below", scene: "formula", layout: "bottom", confidence: 90 },
  { name: "derivation-side", scene: "derivation", layout: "side", confidence: 100 },
  { name: "formula-floating", scene: "notation", layout: "floating", confidence: 70 },
  { name: "formula-inline", scene: "formula", layout: "inline", confidence: 50 },
  { name: "latex-guide", scene: "notation", plain: true, guide: true, confidence: 30 },
];

const editor = ".lh-math-editor";
const keyboard = ".lh-math-editor__keyboard-host";
const select = ".lh-math-editor__layout-select";
const slider = ".lh-math-editor__confidence-slider";
const toolbar = ".lh-math-editor__toolbar";
const readyFrame = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function clickButton(page, label) {
  const buttons = await page.$$(`${toolbar} button`);
  for (const button of buttons) {
    if (await button.evaluate((el, text) => el.textContent === text, label)) { await button.click(); return; }
  }
  throw new Error(`Missing built editor button: ${label}`);
}

async function bounds(page, selector) {
  return page.$eval(selector, el => el.getBoundingClientRect().toJSON());
}

async function moveFloatingKeyboard(page) {
  const handle = await bounds(page, "[data-math-floating-handle]");
  const initial = await bounds(page, keyboard);
  const dock = await bounds(page, ".card");
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  const left = width - initial.width - 40;
  const top = Math.max(dock.bottom + 34, 600);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + left - initial.x, y + top - initial.y, { steps: 12 });
  await page.mouse.up();
  const moved = await bounds(page, keyboard);
  assert.ok(moved.left > initial.left + 100, "pointer drag must move the real keyboard");
  assert.ok(moved.right <= width && moved.bottom <= height, "keyboard must stay in the captured viewport");
  assert.ok(moved.top > dock.bottom || moved.left > dock.right, "floating showcase must not obscure the question");
}

await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await puppeteer.launch({ executablePath: CHROMIUM_PATH, headless: true, args: ["--disable-background-networking", "--no-sandbox"] });
  const screenshots = [];
  for (const capture of captures) {
    const page = await browser.newPage();
    try {
      const fontResponses = [];
      await page.setViewport({ width, height, deviceScaleFactor: 1 });
      await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: "dark" }]);
      await page.setRequestInterception(true);
      page.on("request", request => request.url().startsWith(`${origin}/`) ? request.continue() : request.abort());
      page.on("response", response => { if (response.url().endsWith(".woff2")) fontResponses.push(response.status()); });
      await page.goto(`${origin}/?scene=${capture.scene}`, { waitUntil: "networkidle0" });
      await page.waitForFunction(() => window.previewHandle && window.previewAnswer?.status === "ready");
      await page.waitForSelector(`${editor}[data-editor-mode="mathlive"] math-field`, { visible: true });
      if (capture.layout) {
        await page.select(select, capture.layout);
        await clickButton(page, "Keyboard");
        await page.waitForSelector(`${keyboard} .ML__keyboard.is-visible`, { visible: true });
      }
      if (capture.plain) {
        await clickButton(page, "Plain LaTeX");
        await page.waitForSelector(`${editor}[data-editor-mode="plain"] textarea`, { visible: true });
      }
      if (capture.guide) {
        await clickButton(page, "Guide");
        await page.waitForSelector(".lh-math-editor__legend", { visible: true });
      }
      // Move the actual slider via the same input event Chrome sends on a user change.
      await page.$eval(slider, (element, value) => {
        element.value = String([0, 30, 50, 70, 90, 100].indexOf(value));
        element.dispatchEvent(new Event("input", { bubbles: true }));
      }, capture.confidence);
      assert.equal(await page.evaluate(() => window.previewAnswer.value.confidence), capture.confidence);
      await page.evaluate(() => document.fonts.ready.then(() => true));
      assert.ok(fontResponses.length && fontResponses.every(status => status === 200), "the real MathLive fonts must be served locally");
      await readyFrame(page);
      if (capture.layout) {
        assert.equal(await page.$eval(editor, el => el.dataset.keyboardLayout), capture.layout);
        assert.ok((await bounds(page, keyboard)).height > 100, "real keycaps must have visible height");
      }
      if (capture.layout === "side") {
        const [panel, dock, sidebar] = await Promise.all([bounds(page, keyboard), bounds(page, ".card"), bounds(page, "aside")]);
        assert.ok(panel.left >= sidebar.right && (panel.right <= dock.left || panel.left >= dock.right), JSON.stringify({ panel, dock, sidebar }));
      }
      if (capture.layout === "floating") await moveFloatingKeyboard(page);
      if (capture.scene === "derivation") {
        const { steps, latex } = await page.evaluate(() => window.previewAnswer.value);
        assert.equal(steps.length, 3);
        assert.equal(latex, steps.at(-1).latex, "the last derivation line is the actual serialized result");
      }
      await page.mouse.move(width - 12, height - 12);
      await readyFrame(page);
      const png = Buffer.from(await page.screenshot({ type: "png", captureBeyondViewport: false }));
      assert.equal(png.toString("ascii", 12, 16), "IHDR");
      assert.equal(png.readUInt32BE(16), width);
      assert.equal(png.readUInt32BE(20), height);
      screenshots.push([`${capture.name}.png`, png]);
    } finally { await page.close(); }
  }
  await mkdir(output, { recursive: true });
  for (const [name, png] of screenshots) {
    await writeFile(join(output, name), png);
    console.log(`Captured assets/screenshots/${name} (${width}×${height})`);
  }
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
