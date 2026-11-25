import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDeterministic, normalizeMathText } from "../src/deterministic.ts";
import { applyCheapModelResult, planTriage } from "../src/triage.ts";
import { gradeFormula } from "../src/grader.ts";
import type { ExpectedAnswer, MathFormulaAnswer, MathFormulaPayload } from "../src/contract.ts";

const formula = (latex: string, extra: Partial<MathFormulaAnswer> = {}): MathFormulaAnswer => ({ mode: "formula", latex, ...extra });
const expected = (latex: string, extra: Partial<ExpectedAnswer> = {}): ExpectedAnswer => ({ latex, ...extra });

test("normalization and exact matching are presentation-loose", () => {
  assert.equal(normalizeMathText("  \\left( x \\right)  "), "( x )");
  const result = checkDeterministic(formula(" \\dfrac{1}{2} "), expected("\\frac{1}{2}"));
  assert.equal(result.verdict, "correct");
  assert.deepEqual(result.evidence, ["normalized_match"]);
});

test("numeric answers honor absolute and relative tolerance", () => {
  const accepted = checkDeterministic(formula("1.001"), expected("1"), { absoluteTolerance: 0.01 });
  assert.equal(accepted.verdict, "correct");
  assert.equal(accepted.evidence[0], "numeric_tolerance");
  const rejected = checkDeterministic(formula("1.2"), expected("1"), { absoluteTolerance: 0.01 });
  assert.equal(rejected.verdict, "incorrect");
  assert.equal(rejected.evidence[0], "numeric_mismatch");
});

test("malformed, unsafe, empty, and oversized formulas are rejected", () => {
  assert.equal(checkDeterministic(formula(""), expected("x")).verdict, "rejected");
  assert.equal(checkDeterministic(formula("<script>alert(1)</script>"), expected("x")).verdict, "rejected");
  assert.equal(checkDeterministic(formula("x".repeat(100_001)), expected("x")).verdict, "rejected");
});

test("CAS proves equivalent algebraic forms", () => {
  const result = checkDeterministic(formula("2(x+1)"), expected("2x+2"));
  assert.equal(result.verdict, "correct");
  assert.ok(result.evidence.includes("cas_equivalence"));
});

test("structured values can match without pretending to be symbolic algebra", () => {
  const result = checkDeterministic(formula("(1, 2)"), expected("(1,2)"));
  assert.equal(result.verdict, "correct");
  assert.equal(result.evidence[0], "structured_match");
});

test("derivation verifies equivalent adjacent steps and allows skipped reference steps", () => {
  const result = checkDeterministic(
    { mode: "derivation", latex: "x=3", steps: [{ latex: "2x+3=9" }, { latex: "x=3" }] },
    { latex: "x=3", steps: [{ latex: "2x=6" }, { latex: "x=3" }] },
  );
  assert.equal(result.verdict, "correct");
  assert.ok(result.evidence.includes("derivation_verified"));
});

test("derivation retains invalid transitions as review evidence", () => {
  const result = checkDeterministic(
    { mode: "derivation", latex: "x=4", steps: [{ latex: "2x+3=9" }, { latex: "x=4" }] },
    { latex: "x=4" },
  );
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.evidence.includes("derivation_invalid"));
  assert.equal(result.derivation?.transitions[0]?.status, "non_equivalent");
});
test("derivation payloads are escalated for review", () => {
  const payload: MathFormulaPayload = { mode: "derivation", expected: expected("x=3", { steps: [{ latex: "2x=6" }] }), grading: { useCheapModel: true } };
  const answer = formula("x=3", { mode: "derivation", steps: [{ latex: "x^2=9" }] });
  const deterministic = checkDeterministic(answer, payload.expected, payload.grading);
  const plan = planTriage(payload, answer, deterministic);
  assert.equal(plan.stage, "cheap");
  assert.ok(plan.reasons.includes("derivation"));
  assert.match(plan.promptMarkdown, /Expected answer/);
  assert.match(plan.promptMarkdown, /untrusted data/);
});

test("cheap model only resolves high-confidence binary outcomes", () => {
  const payload: MathFormulaPayload = { mode: "formula", expected: expected("2x+2"), grading: { useCheapModel: true } };
  const answer = formula("2(x+1)");
  const plan = planTriage(payload, answer, checkDeterministic(answer, payload.expected));
  const uncertain = applyCheapModelResult({ verdict: "correct", confidence: 0.5 }, plan);
  assert.equal(uncertain.stage, "strong");
  assert.equal(uncertain.verdict, "needs_review");
  const confident = applyCheapModelResult({ verdict: "correct", confidence: 0.99 }, plan);
  assert.equal(confident.stage, "strong");
  assert.equal(confident.verdict, "needs_review");
});

test("grading returns finite structured JSON and no fake model result", async () => {
  const payload: MathFormulaPayload = { mode: "formula", expected: expected("2x+2"), grading: { useCheapModel: true } };
  const result = await gradeFormula(payload, formula("2(x+1)"));
  assert.equal(result.verdict, "correct");
  assert.equal(result.llmFallbackAvailable, false);
  assert.equal(result.deterministic.verdict, "correct");
  assert.doesNotThrow(() => JSON.stringify(result));
});
