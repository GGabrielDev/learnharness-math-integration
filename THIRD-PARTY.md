# Third-party notices

## MathLive 0.111.4

This plugin bundles the MathLive web component and its font assets under `dist/assets/mathlive/`.

- Project: https://github.com/arnog/mathlive
- License: MIT
- License text: `dist/assets/mathlive/LICENSE.txt` (copied from the pinned npm package)
- Package version: `mathlive@0.111.4`

The plugin does not load MathLive or its fonts from a CDN at runtime. Keep this notice and the bundled license with redistributed builds.

## Compute Engine 0.170.0

This plugin bundles the Cortex Compute Engine for local symbolic equivalence checks.

- Project: https://github.com/cortex-js/compute-engine
- License: MIT
- License text: `dist/assets/compute-engine/LICENSE`
- Package version: `@cortex-js/compute-engine@0.170.0`


The plugin is authored against a local, type-only `learnharness-plugin-api` SDK placeholder for standalone development. Before public distribution, replace it with the SDK generated for the exact LearnHarness release being targeted and re-run the release checklist.
