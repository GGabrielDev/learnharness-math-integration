# LearnHarness Math Integration Plugin

> **Early Architecture Scaffold**: This repository is an initial design and implementation scaffold for a LearnHarness math-integration plugin. It provides a minimal, buildable, tested plugin skeleton implementing a loose layered grading architecture. It is an early scaffold, **not production grading**.

---

## 1. Overview & Pedagogical Purpose

The LearnHarness Math Integration plugin allows teachers to pose mathematical questions requiring single formulas or multi-step derivations (`math_formula_question`). Rather than treating mathematical answers as plain unparsed strings or delegating grading entirely to an ungrounded LLM, this plugin implements a **loose layered grading architecture**:

1. **Input Hygiene**: Strict length bounds (default 100k chars) and sanitization against HTML/script injection payloads.
2. **Deterministic Normalization**: Strips outer TeX delimiters (`$...$`, `$$...$$`, `\(...\)`), standardizes LaTeX commands (e.g. `\dfrac` $\to$ `\frac`, `\tfrac` $\to$ `\frac`), collapses spacing, and unifies Unicode minus/times symbols.
3. **Deterministic Exact & Numeric Matching**:
   - Exact string matches against normalized canonical and alternative answers.
   - Token-whitespace collapsed matching for simple formula expressions.
   - Numeric literal and simple fraction parsing (`a/b`, `\frac{a}{b}`, `\pi`, `e`) with author-configurable absolute and relative error tolerances.
   - **Crucial Rule**: Regular expressions are **never** used to infer algebraic equivalence (e.g. factoring or expansion).
4. **Symbolic Computer Algebra (CAS)**: `@cortex-js/compute-engine` parses and simplifies bounded formula inputs, accepts declared domain assumptions when the engine can apply them, and proves many equivalent forms before model triage. Parse failures, unsupported identities and resource limits remain `indeterminate` rather than silently wrong.
5. **Deterministic Numeric Sampling**: *(Phase 2 roadmap)* Schwartz-Zippel Lemma polynomial identity testing (PIT).
7. **Cheap-model triage**: Plans structured triage via a Markdown prompt containing question rules, ground truth, deterministic evidence, and bounded serialized learner data treated as untrusted content.
8. **Strong-Model Review**: Escalated only for multi-step derivations, ambiguous notation, or when requested by question policy.
9. **Needs-Review / Indeterminate**: Unresolved submissions return a structured `needs_review` verdict with detailed evidence, surfaced cleanly in the LearnHarness transcript.

A comprehensive research report with literature citations is available in [`docs/grading-design.md`](docs/grading-design.md).

---

## 2. Repository Structure

```
.
├── docs/
│   └── grading-design.md     # Detailed research report, citations & grading architecture
├── manifest.json             # LearnHarness plugin manifest (apiVersion: 1)
├── package.json              # Build scripts and development dependencies
├── tsconfig.json             # Strict TypeScript configuration
├── scripts/
│   └── build.mjs             # esbuild bundler for browser and node targets
├── src/
│   ├── contract.ts           # Question/answer schemas, types, and synchronous validators
│   ├── deterministic.ts      # Pure normalization, exact match, and numeric tolerance
│   ├── triage.ts             # Triage decision model, escalation reasons & secure prompt
│   ├── grader.ts             # Layered grading pipeline returning finite JSON outcomes
│   ├── backend.ts            # Backend activation hook (registerQuestionType)
│   ├── guide.ts              # Command palette entries, button factory & shared keyboard-navigation helpers
│   ├── formula-input.ts      # Textarea/MathLive formula input implementation
│   ├── editor.ts             # Editor, keyboard UI & answered card renderer
│   ├── main.ts               # Frontend activation hook (registerQuestionRenderer)
│   └── styles.css            # Question card, badge, and editor styles
├── tests/
│   ├── contract.test.ts      # Schemas, validation rules, and readiness tests
│   ├── deterministic.test.ts # Normalization, fractions, numeric tolerance, safety tests
│   ├── triage.test.ts        # Untrusted prompt isolation, escalation triggers tests
│   ├── grader.test.ts        # End-to-end grading result JSON and AbortSignal tests
│   ├── editor.test.ts        # DOM-level keyboard, focus and command-palette tests
│   ├── dom.ts                # Minimal DOM/event test double (no runtime dependency)
│   └── math-grading.test.ts  # Integration tests for layered verification
└── .sdk/                     # Portable, type-only LearnHarness plugin API declarations
```

---

## 3. Development & Verification

### Prerequisites
- **Node.js**: >= 22 (tested with Node v22.22)
- **npm**: >= 10

### Setup
Install dependencies (uses local type-only `.sdk/` for `learnharness-plugin-api`):
```sh
npm install
```

### Typechecking
Validate types across the entire project with strict checks:
```sh
npm run typecheck
```

### Running Tests
Execute the complete suite:
```sh
npm test
```
The suite covers contract validation, normalization, numeric tolerance, malformed/unsafe input, derivation editing, model routing, prompt-injection boundaries, and generated package layout.

### Building the Plugin
Bundle the frontend ESM module (`dist/main.js`), backend CJS module (`dist/backend.cjs`), styles, and manifest into `dist/`:
```sh
npm run build
```

---

### Development SDK versus release SDK

Standalone development currently uses `.sdk/`, a type-only placeholder so the project can be tested without a LearnHarness checkout. It is **not** sufficient for distribution. Before release, replace it with the SDK generated from the exact LearnHarness checkout/revision that will load the plugin. The generated SDK must contain a concrete `learnharness-plugin-api` version, `index.d.ts`, the declaration tree, and `learnharness-sdk.json` metadata with `pluginApiVersion: 1`.

Use:

```sh
npm run check-sdk
```

The command intentionally fails against the repository placeholder. After installing the matching generated SDK, run the complete release gate:

```sh
npm run release-check
```

This runs the SDK check, typecheck, tests, build, and generated-package validation. Do not copy `.sdk/`, source files, `node_modules/`, or test files into LearnHarness; install only the generated `dist/` directory.


`npm run build` validates the generated `dist/` package and refuses missing entrypoints, symlinks, missing MathLive fonts, missing bundled license/notice files, malformed manifest metadata, or a version other than `0.2.0`. The generated package is the only directory to install; do not copy `node_modules/`, `.sdk/`, source files, or plugin data.


`dist/` is the only directory LearnHarness loads. Do not rename the repository. Build it, then copy the generated package as follows:

```sh
cd /path/to/learnharness-math-integration
npm install
npm run build
mkdir -p "$LH_DATA_DIR/plugins/math-formula"
cp -a dist "$LH_DATA_DIR/plugins/math-formula/"
```

If `LH_DATA_DIR` is not set, use the app's configured learning-data directory (on a typical Linux installation this is `~/.config/LearnHarness/data`):

```sh
mkdir -p ~/.config/LearnHarness/data/plugins/math-formula
cp -a dist ~/.config/LearnHarness/data/plugins/math-formula/
```

The final layout must be `.../data/plugins/math-formula/dist/manifest.json`. Refresh Community plugins or restart LearnHarness, then enable **Math formula questions**. Version 0.2.0 adds the `math_formula_problem` practice-mode tool. Practice-mode support is included but was not personally tested against a live LearnHarness practice session in this release.

---

## MathLive editor and layout

The frontend now uses MathLive `0.111.4` as the primary formula editor when the browser exposes the `<math-field>` custom element. The bundle is local/offline-capable: MathLive JavaScript is bundled into `dist/main.js` and its fonts are copied to the allowlisted `dist/assets/mathlive/fonts/` path. If construction fails (for example in a restricted webview), the editor falls back to the plain LaTeX textarea without changing the answer contract.

The plugin-owned editor provides a `Keyboard` toggle and a `Guide` command legend. Keyboard placement can be switched between:

- **Below**: full available question-dock width, beneath the editor.
- **Side**: the virtual keyboard can escape the clipped question body and use available side space; it falls back below on narrow panes.
- **Floating**: a draggable keyboard window constrained to the viewport, with a keyboard-accessible drag handle; position lasts only for the current editor generation.
- **Inline**: an in-flow keyboard host immediately after the main editor content.

The side layout now portals only the virtual keyboard to `document.body` when the host question shell's overflow clipping would otherwise hide it. The portal is positioned from the editor's own bounding box, chooses the larger available left/right margin, and falls back to the below layout when less than 240px is available. This lets the keyboard use the dead space without covering the sidebar or changing host routing. The editor card itself cannot widen the host question shell through the public plugin API; widening that blue dock region would require a host change to its `DOCK`/width-morph layout.

The editor uses the vanilla LearnHarness six-stop confidence ramp (0/30/50/70/90/100) with fixed tick markers and matching red→orange→yellow→lime→green→emerald colors. Confidence is plugin-owned metadata and does not replace host quiz confidence.

### Keyboard access

The editor is usable without a pointer. `Tab` cycles the final expression, derivation steps, remove/add-step buttons, confidence slider, keyboard placement, keyboard/guide/plain-LaTeX toggles, the open command palette, and the floating-keyboard move handle. `Enter` or `Space` activates editor buttons; native arrows and Home/End work in the select, confidence slider, and command palette. `Escape` closes the virtual keyboard or command palette. Closing the Guide palette returns focus to the Guide toggle that opened it (or the active expression field when the palette started open without an invoker).

The `Guide` command palette entries are real buttons. Activating one inserts its LaTeX template at the caret of the last-focused expression field (MathLive field or plain LaTeX fallback) without discarding the current draft. The floating keyboard handle moves with arrow keys (Shift+arrow moves in larger steps); `Tab` returns to the expression field and `Escape` closes the keyboard, while `Enter` is left to the host's normal submission rule rather than consumed by the handle.

MathLive `0.111.4` exposes the on-screen keyboard keycaps as non-focusable `div` elements and its mathfield reclaims focus from `.ML__keyboard`; the key grid is therefore pointer/touch-oriented. Keyboard users retain full access through typed LaTeX and the plugin-owned command palette. This limitation is scoped to the third-party virtual keyboard, not the editor controls.

Derivation policy `allowFinalStepAsResult` defaults to `true`: when enabled, leaving the separate final-expression field blank uses the last entered step as the final result. Set it to `false` in `grading` to require a separate final field. This is a question policy because the public plugin settings API is for user preferences, while grading semantics must be frozen into each question payload. It verifies supported polynomial rewrites and compares exact roots for single-variable linear equations (for example, `2x = 6` → `x = 3`). Valid shortcuts can pass without matching the sample steps. The result records the first transition needing review, the first definite mismatch, and the fraction of verified transitions as feedback—not an automatic score. Unsupported or dubious steps remain reviewable; a model recommendation cannot turn an unverified derivation into a full pass.


## Visual examples

These screenshots are captured from the built plugin in a 1920×1080 Chromium viewport. They show the real MathLive editor, virtual keyboard, confidence rail and derivation controls.

### Simple formula question

![Simple formula question with MathLive](assets/screenshots/formula-below.png)

### Multi-step derivation

![Multi-step derivation question](assets/screenshots/derivation-side.png)

### Floating keyboard

![Floating MathLive keyboard](assets/screenshots/formula-floating.png)

### Inline keyboard

![Inline MathLive keyboard](assets/screenshots/formula-inline.png)

### Guide and plain LaTeX fallback

![LaTeX command guide](assets/screenshots/latex-guide.png)

See [`docs/visual-assets.md`](docs/visual-assets.md) for the reproducible capture command.



Learner inputs submitted to this plugin are treated as **untrusted data**:
- **Sanitization**: Null bytes, control characters, and `<script>`/`javascript:`/`\href` injection vectors are rejected deterministically before evaluation.
- **Prompt isolation**: Model prompts use bounded serialized student data and explicitly state that learner content cannot change the rubric, model selection, escalation policy or output schema.
- **Finite JSON**: Grading outcomes returned by `gradeAnswer` are strictly finite JSON records (`schemaVersion: 1`, `verdict`, `basis`, `deterministic`, `triage`, `feedback`, `needsReview`, `llmFallbackAvailable`). No executable code, functions, or prototype mutations are persisted.

---

## 6. Phased Roadmap

- **Phase 1** *(Complete scaffold)*: Build scaffold, TypeBox schemas, pure deterministic checks, triage contract, prompt isolation, and unit tests.
- **Phase 2** *(Complete)*: Host cheap/strong inference adapter, structured derivation editor, authoritative answer validation, and mocked model routing tests.
- **Phase 3** *(Complete)*: In-process Compute Engine/CAS equivalence with bounded parsing, simplification, domain assumptions and finite evidence.
- **Phase 4** *(Complete)*: Bounded deterministic numeric sampling with reproducible seeds/domain guards, and conservative units-aware quantity grading.
- **Phase 5** *(Next)*: Live LearnHarness calibration corpus and browser/Electron integration tests.
- **Phase 5** *(Current)*: MathLive `0.111.4` `<math-field>` editor, locally bundled allowlisted assets, virtual keyboard controls, inline/bottom/side/floating layout modes, desktop command legend, structured derivation fields, and safe textarea fallback. KaTeX/static answered-card rendering remains future work.
