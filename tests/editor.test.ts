import assert from "node:assert/strict";
import { test } from "node:test";
import { confidenceRailPaint, normalizeMathKeyboardLayout, serializeMathAnswer } from "../src/editor.ts";

test("math editor serialization preserves formula and ordered derivation steps", () => {
  assert.deepEqual(serializeMathAnswer("formula", "x^2"), { mode: "formula", latex: "x^2", confidence: 50 });
  assert.deepEqual(serializeMathAnswer("derivation", "x=3", ["2x=6", "x=3", ""]), {
    mode: "derivation",
    latex: "x=3",
    confidence: 50,
    steps: [{ latex: "2x=6" }, { latex: "x=3" }],
  });
});

test("confidence rail paint uses native stop ticks and selected color", () => {
  const paint = confidenceRailPaint(70, "#84cc16");
  assert.equal(paint.backgroundColor, "var(--lh-math-background, transparent)");
  assert.match(paint.backgroundImage, /#84cc16 0%/);
  assert.match(paint.backgroundPosition, /30% 0/);
  assert.match(paint.backgroundPosition, /90% 0/);
});
test("keyboard layout normalization keeps supported placements and falls back safely", () => {
  assert.equal(normalizeMathKeyboardLayout("side"), "side");
  assert.equal(normalizeMathKeyboardLayout("inline"), "inline");
  assert.equal(normalizeMathKeyboardLayout("floating"), "floating");
  assert.equal(normalizeMathKeyboardLayout("unknown"), "bottom");
});
