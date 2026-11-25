import assert from "node:assert/strict";
import { test } from "node:test";
import { sampleEquivalent } from "../src/sampling.ts";
import { checkDeterministic } from "../src/deterministic.ts";
import { compareQuantities, parseQuantity } from "../src/units.ts";
import type { MathFormulaAnswer } from "../src/contract.ts";

test("numeric sampling is deterministic and finds a counterexample", () => {
  const first = sampleEquivalent("x^2", "x", { seed: "fixture" });
  const second = sampleEquivalent("x^2", "x", { seed: "fixture" });
  assert.deepEqual(first, second);
  assert.equal(first.status, "non_equivalent");
  assert.ok(first.evidence.includes("sampling_counterexample"));
});

test("numeric sampling reports consistent evidence for equivalent expressions", () => {
  const result = sampleEquivalent("x^2+2x+1", "(x+1)^2", { seed: "equivalent" });
  assert.equal(result.status, "equivalent");
  assert.ok(result.passed >= 2);
});

test("unit parser compares compatible conversions without eval", () => {
  assert.equal(compareQuantities("2 m", "200 cm").status, "equivalent");
  assert.equal(compareQuantities("2 m", "2 s").status, "mismatch");
  assert.equal(parseQuantity("9.8 m/s^2")?.dimension, "L*T^-2");
});

test("unsupported unit grammar is conservative", () => {
  assert.equal(compareQuantities("2 foo", "2 foo").status, "indeterminate");
});

test("symbolic and unit metadata do not break exact grading", () => {
  const answer: MathFormulaAnswer = { mode: "formula", latex: "3+2n" };
  const exact = checkDeterministic(answer, { latex: "2n+3", units: "" }, { mode: "symbolic", allowEquivalentForms: true });
  assert.equal(exact.verdict, "correct");
  assert.notEqual(exact.evidence[0], "units_indeterminate");

  const same = checkDeterministic({ mode: "formula", latex: "2(x+3)+2x=20" }, { latex: "2(x+3)+2x=20", units: "   " }, {});
  assert.equal(same.verdict, "correct");
  assert.ok(same.evidence.includes("normalized_match"));
});
