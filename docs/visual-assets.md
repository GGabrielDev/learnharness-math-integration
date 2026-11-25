# Visual assets

The screenshots in `assets/screenshots/` are generated from the actual bundled plugin (`dist/main.js`, `dist/styles.css`, and local MathLive assets) by:

```bash
npm run build
CHROMIUM_PATH="$HOME/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome" \
PUPPETEER_MODULE=/tmp/learnharness-research/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js \
node scripts/capture-visual-assets.mjs
```

The fixture is `tests/fixtures/visual-assets.html`. It uses the plugin's real `activate()` and `mountAnswerEditor()` APIs, not hand-drawn screenshots. The capture script asserts a 1920×1080 viewport, local MathLive font responses, confidence serialization, derivation serialization, keyboard layout geometry, and floating drag movement.

`assets/` is documentation-only and is intentionally not copied into `dist/` by `scripts/build.mjs`. The generated release validator checks the package separately.
