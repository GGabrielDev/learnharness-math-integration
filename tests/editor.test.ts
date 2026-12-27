import assert from "node:assert/strict";
import { test } from "node:test";
import { confidenceRailPaint, insertTextAt, MATH_COMMAND_ENTRIES, normalizeMathKeyboardLayout, serializeMathAnswer } from "../src/editor.ts";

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

test("insertTextAt inserts at the caret and replaces an active selection", () => {
  assert.deepEqual(insertTextAt("", 0, 0, "\\frac{a}{b}"), { value: "\\frac{a}{b}", caret: 11 });
  assert.deepEqual(insertTextAt("x=3", 3, 3, " + 1"), { value: "x=3 + 1", caret: 7 });
  assert.deepEqual(insertTextAt("abc", 1, 2, "X"), { value: "aXc", caret: 2 });
  assert.deepEqual(insertTextAt("abc", -4, 99, "!"), { value: "!", caret: 1 });
});

test("keyboard command palette entries are unique and non-empty", () => {
  assert.ok(MATH_COMMAND_ENTRIES.length >= 7);
  assert.equal(new Set(MATH_COMMAND_ENTRIES.map(entry => entry.label)).size, MATH_COMMAND_ENTRIES.length);
  assert.ok(MATH_COMMAND_ENTRIES.every(entry => entry.label.trim().length > 0 && entry.template.trim().length > 0));
  assert.equal(MATH_COMMAND_ENTRIES[0]?.template, "\\frac{a}{b}");
});
