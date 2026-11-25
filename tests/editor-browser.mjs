// Optional, isolated browser smoke (does not require a LearnHarness install):
// npm run build && CHROMIUM_PATH=/path/to/chromium node --test tests/editor-browser.mjs
// Set PUPPETEER_MODULE to the path of an existing puppeteer-core entry if not installed here.
// MATH_EDITOR_DIST can point to a separate frontend-only fixture build.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const chromium = process.env.CHROMIUM_PATH;

test("bundled math editor keeps focus, composition, labels and keyboard geometry usable", { skip: !chromium && "set CHROMIUM_PATH to run the browser fixture" }, async () => {
  const { default: puppeteer } = await import(process.env.PUPPETEER_MODULE || "puppeteer-core");
  const dist = process.env.MATH_EDITOR_DIST ? resolve(process.env.MATH_EDITOR_DIST) : join(dirname(fileURLToPath(import.meta.url)), "../dist");
  const fixture = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/styles.css">
    <main style="width:320px" id="pane"><div id="editor"></div><button id="submit">Submit</button></main>
    <script type="module">
      import {activate} from '/main.js';
      const controller = window.controller = new AbortController();
      window.states = [];
      let renderer;
      activate({ registerQuestionRenderer(value) { renderer = value; return () => {}; } });
      window.handle = await renderer.mountAnswerEditor(document.querySelector('#editor'), {
        input: { question: 'Solve for x and show the steps', payload: { mode: 'derivation' } },
        active: true, signal: controller.signal,
        answer: { status:'ready', value: { mode:'derivation', latex:'x=3', steps:[{latex:'2x=6'}] } },
        onChange(state) { states.push(state); },
      });
    </script>`;
  const server = createServer(async (req, res) => {
    const url = req.url;
    if (url === "/" || url === "/?missing-fonts") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(fixture);
      return;
    }
    const font = /^\/assets\/mathlive\/fonts\/[\w.-]+\.woff2$/.test(url ?? "");
    const type = url === "/main.js" ? "text/javascript" : url === "/styles.css" ? "text/css" : font ? "font/woff2" : null;
    if (!type) { res.writeHead(404).end(); return; }
    try {
      const body = await readFile(join(dist, url));
      res.writeHead(200, { "Content-Type": type }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath: chromium, args: ["--no-sandbox"] });
    const page = await browser.newPage();
    await page.setViewport({ width: 1050, height: 820 });
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await page.goto(origin);
    await page.waitForFunction(() => window.handle);
    const ui = await page.evaluate(() => {
      const query = s => document.querySelector(s);
      const rect = s => query(s).getBoundingClientRect().toJSON();
      const [keyboard, guide, plain] = query('.lh-math-editor__toolbar').querySelectorAll('button');
      const palette = '.lh-math-editor__keyboard-host';
      const initialGuide = guide.getAttribute('aria-expanded');
      guide.click();
      const shownGuide = !document.getElementById(guide.getAttribute('aria-controls')).hidden;
      query('select').value = 'side';
      query('select').dispatchEvent(new Event('change'));
      keyboard.click();
      const narrow = { keyboard: rect(palette), editor: rect('#editor'), submit: rect('#submit'), viewport: { width: innerWidth, height: innerHeight } };
      query('#pane').style.width = '770px';
      const wide = { keyboard: rect(palette), editor: rect('.lh-math-editor__main') };
      const reducedMotion = getComputedStyle(query('.MLK__backdrop')).transitionDuration;
      const escape = handle.handleKeyDown('Escape');
      const keyboardClosed = query(palette).hidden && keyboard.getAttribute('aria-pressed') === 'false';
      plain.click();
      const stepField = query('.lh-math-editor__step-row textarea');
      stepField.focus();
      const stepEnter = handle.handleKeyDown('Enter');
      const stepEnterLabel = document.activeElement.getAttribute('aria-label');
      [...document.querySelectorAll('.lh-math-editor__remove-step')].at(-1).click();
      const formula = query('textarea');
      formula.focus();
      formula.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      const compositionStatus = states.at(-1).status;
      formula.value = 'x=4';
      formula.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
      handle.update({ active: true, answer: states.at(-1) });
      const preeditKept = formula.value === 'x=4';
      const enter = handle.handleKeyDown('Enter');
      formula.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '4' }));
      const committed = states.at(-1);
      const add = query('.lh-math-editor__add-step');
      add.focus();
      const addWithEnter = handle.handleKeyDown('Enter');
      const addedLabel = document.activeElement.getAttribute('aria-label');
      query('.lh-math-editor__remove-step').click();
      const afterRemoval = document.activeElement.getAttribute('aria-label');
      controller.abort();
      return {
        initialGuide, shownGuide, narrow, wide, reducedMotion, escape, keyboardClosed,
        compositionStatus, preeditKept, enter, committed, stepEnter, stepEnterLabel, addWithEnter, addedLabel, afterRemoval,
        disposed: !query('.lh-math-editor') && !query('.ML__keyboard.is-visible'),
      };
    });
    assert.equal(ui.initialGuide, "false");
    assert.equal(ui.shownGuide, true);
      assert.ok(ui.narrow.keyboard.left >= ui.narrow.editor.right, "side mode portals into the available margin beside the editor");
    assert.ok(ui.narrow.keyboard.right <= ui.narrow.viewport.width, "side keyboard remains inside the viewport");
    assert.ok(ui.narrow.keyboard.right <= ui.narrow.submit.left || ui.narrow.keyboard.left >= ui.narrow.submit.right || ui.narrow.keyboard.bottom <= ui.narrow.submit.top, "side keyboard does not cover Submit");
    assert.ok(ui.wide.keyboard.left >= ui.wide.editor.right && ui.wide.keyboard.width > 0, "a wide pane portals the keyboard into the side margin");
    assert.equal(ui.reducedMotion, "0s");
    assert.equal(ui.escape, "handled");
    assert.equal(ui.keyboardClosed, true);
    assert.equal(ui.compositionStatus, "unready");
    assert.equal(ui.preeditKept, true);
    assert.equal(ui.enter, "handled");
    assert.equal(ui.committed.status, "ready");
    assert.equal(ui.stepEnter, "handled");
    assert.equal(ui.stepEnterLabel, "Derivation step 2");
    assert.equal(ui.committed.value.latex, "x=4");
    assert.equal(ui.addWithEnter, "handled");
    assert.equal(ui.addedLabel, "Derivation step 2");
    assert.equal(ui.afterRemoval, "Derivation step 1");
    assert.equal(ui.disposed, true);

    const fontsBlocked = await browser.newPage();
    await fontsBlocked.setRequestInterception(true);
    fontsBlocked.on("request", request => request.url().endsWith(".woff2") ? request.abort() : request.continue());
    await fontsBlocked.goto(`${origin}/?missing-fonts`);
    await fontsBlocked.waitForFunction(() => document.querySelector('[role="status"]')?.textContent?.includes('fonts did not load'));
    await fontsBlocked.evaluate(() => {
      [...document.querySelectorAll('button')].find(b => b.textContent === 'Plain LaTeX').click();
    });
    assert.equal(await fontsBlocked.$eval('textarea', el => el.hidden), false);

    const unsupported = await browser.newPage();
    await unsupported.evaluateOnNewDocument(() => {
      customElements.define('math-field', class AnotherPluginMathField extends HTMLElement {});
    });
    await unsupported.goto(origin);
    await unsupported.waitForFunction(() => document.querySelector('[role="status"]')?.textContent?.includes('Visual math input is unavailable'));
    assert.equal(await unsupported.$eval('textarea', el => el.hidden || el.disabled), false);
  } finally {
    await browser?.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});
