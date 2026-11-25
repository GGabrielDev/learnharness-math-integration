import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDeterministic, collapseTokenWhitespace, compareNumericTolerance, normalizeMathText, parseNumericValue } from "../src/deterministic.ts";
import { compareWithCas } from "../src/cas.ts";
import { sampleEquivalent } from "../src/sampling.ts";

test("normalizeMathText strips delimiters, aliases, sizing and whitespace", () => {
  assert.equal(normalizeMathText("$$x^2 + 1$$"), "x^2 + 1");
  assert.equal(normalizeMathText("\\dfrac{1}{2}"), "\\frac{1}{2}");
  assert.equal(normalizeMathText("\\left( x + 1 \\right)"), "( x + 1 )");
  assert.equal(normalizeMathText("x \u2212 5"), "x - 5");
  assert.equal(normalizeMathText("  a   +   b  \n\t  "), "a + b");
});

test("normalizeMathText rejects unsafe content", () => {
  assert.throws(() => normalizeMathText("<script>alert(1)</script>"), /unsafe/);
  assert.throws(() => normalizeMathText("\\href{javascript:void(0)}{click}"), /unsafe/);
  assert.throws(() => normalizeMathText("x + 1 \\htmlData{evil=1}"), /unsafe/);
});

test("collapseTokenWhitespace removes interior spacing", () => {
  assert.equal(collapseTokenWhitespace("x + 1 = 2"), "x+1=2");
  assert.equal(collapseTokenWhitespace("\\frac {1} { 2 }"), "\\frac{1}{2}");
});

test("parseNumericValue extracts supported literals", () => {
  assert.equal(parseNumericValue("42"), 42);
  assert.equal(parseNumericValue("1.5e-3"), 0.0015);
  assert.equal(parseNumericValue("\\frac{-3}{4}"), -0.75);
  assert.equal(parseNumericValue("3/4"), 0.75);
  assert.equal(parseNumericValue("\\pi"), Math.PI);
  assert.equal(parseNumericValue("x + 1"), undefined);
});

test("compareNumericTolerance handles absolute and relative boundaries", () => {
  assert.equal(compareNumericTolerance(10.001, 10, { absoluteTolerance: 0.01 }).passed, true);
  assert.equal(compareNumericTolerance(10.05, 10, { absoluteTolerance: 0.01 }).passed, false);
  assert.equal(compareNumericTolerance(1008, 1000, { relativeTolerance: 0.01 }).passed, true);
  assert.equal(compareNumericTolerance(1015, 1000, { relativeTolerance: 0.01 }).passed, false);
});

test("checkDeterministic exact and alternative matching", () => {
  const result = checkDeterministic({ mode: "formula", latex: "\\dfrac{1}{2}" }, { latex: "\\frac{1}{2}" });
  assert.equal(result.verdict, "correct");
  assert.deepEqual(result.evidence, ["normalized_match"]);
  assert.equal(checkDeterministic({ mode: "formula", latex: "y = mx + b" }, { latex: "y = m*x + b", alternatives: ["y = mx + b"] }).verdict, "correct");
});

test("checkDeterministic numeric tolerance", () => {
  assert.equal(checkDeterministic({ mode: "formula", latex: "3.1415" }, { latex: "3.1416" }, { absoluteTolerance: 0.001 }).verdict, "correct");
  assert.equal(checkDeterministic({ mode: "formula", latex: "3.14" }, { latex: "3.14159" }, { absoluteTolerance: 0.0001 }).verdict, "incorrect");
});

test("checkDeterministic uses CAS for equivalent algebraic forms", () => {
  const result = checkDeterministic({ mode: "formula", latex: "2(x+1)" }, { latex: "2x+2" });
  assert.equal(result.verdict, "correct");
  assert.ok(result.evidence.includes("cas_equivalence"));
  assert.equal(result.cas?.status, "equivalent");
});

test("Compute Engine classifies a clear symbolic mismatch without throwing", () => {
  const result = compareWithCas("x", "x+1");
  assert.equal(result.status, "non_equivalent");
  assert.ok(result.evidence.includes("cas_difference_nonzero"));
});

test("checkDeterministic keeps symbolic mismatch indeterminate", () => {
  const result = checkDeterministic({ mode: "formula", latex: "x^2" }, { latex: "x" });
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.evidence.includes("cas_indeterminate"));
});

test("checkDeterministic applies domain assumptions", () => {
  const result = checkDeterministic({ mode: "formula", latex: "\\sqrt{x^2}" }, { latex: "x", domain: "x > 0" });
  assert.equal(result.verdict, "correct");
  assert.equal(result.cas?.status, "equivalent");
});

test("checkDeterministic reports malformed CAS input without throwing", () => {
  const result = checkDeterministic({ mode: "formula", latex: "\\\\frac{" }, { latex: "x" });
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.evidence.includes("cas_parse_error"));
});

test("checkDeterministic rejects empty input", () => {
  const result = checkDeterministic({ mode: "formula", latex: "   " }, { latex: "x" });
  assert.equal(result.verdict, "rejected");
  assert.deepEqual(result.evidence, ["invalid_input"]);
});


test("numeric sampling terminates when the declared domain is contradictory", () => {
  const result = sampleEquivalent("x+1", "x", { domain: "x > 20, x < 20" });
  assert.equal(result.status, "indeterminate");
  assert.equal(result.samples, 0);
});
