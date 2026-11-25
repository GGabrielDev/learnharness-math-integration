import assert from "node:assert/strict";
import { test } from "node:test";
import { gradeDerivationTransitions } from "../src/derivation.ts";
import { gradeFormula, gradeFormulaWithAdapter } from "../src/grader.ts";

test("valid algebra transitions are verified", () => {
  const result = gradeDerivationTransitions([{ latex: "2x+3=9" }, { latex: "2x=6" }, { latex: "x=3" }]);
  assert.equal(result.status, "verified");
  assert.equal(result.verifiedTransitions, 2);
  assert.equal(result.partialCredit, 1);
});

test("a non-equivalent transition preserves first-error evidence", () => {
  const result = gradeDerivationTransitions([{ latex: "2x+3=9" }, { latex: "2x=7" }, { latex: "x=\\frac{7}{2}" }]);
  assert.equal(result.status, "partial");
  assert.equal(result.firstError?.status, "non_equivalent");
  assert.equal(result.firstError?.index, 0);
  assert.equal(result.verifiedTransitions, 1);
});

test("skipped but equivalent steps can still pass the transition check", () => {
  const result = gradeDerivationTransitions([{ latex: "2x+3=9" }, { latex: "x=3" }]);
  assert.equal(result.status, "verified");
  assert.equal(result.transitions[0]?.status, "equivalent");
});

test("malformed steps are conservative and finite", () => {
  const result = gradeDerivationTransitions([{ latex: "2x" }, { latex: "" }]);
  assert.equal(result.status, "invalid");
  assert.equal(result.firstError?.status, "malformed");
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
});

test("formula grading exposes derivation partial-credit metadata", () => {
  const result = gradeFormula(
    { mode: "derivation", expected: { latex: "x=3" } },
    { mode: "derivation", latex: "x=3", steps: [{ latex: "2x+3=9" }, { latex: "2x=7" }] },
  );
  assert.ok(result.derivation);
  assert.equal(result.verdict, "needs_review");
  assert.ok(result.basis.includes("derivation_transitions_review"));
});


test("equation checks recognize other variables and exact fractional roots", () => {
  const result = gradeDerivationTransitions([{ latex: "3y=2" }, { latex: "y=\\frac{2}{3}" }]);
  assert.equal(result.status, "verified");
});

test("nonlinear equations and potentially undefined expressions are not automatically verified", () => {
  const extraRoot = gradeDerivationTransitions([{ latex: "x^2=9" }, { latex: "x=3" }]);
  assert.equal(extraRoot.firstError?.status, "indeterminate");
  const cancelledDenominator = gradeDerivationTransitions([{ latex: "x/x" }, { latex: "1" }]);
  assert.equal(cancelledDenominator.firstError?.status, "indeterminate");
  const unknownDomain = gradeDerivationTransitions([{ latex: "x=1" }, { latex: "x=2" }], "x > 9");
  assert.equal(unknownDomain.firstError?.status, "indeterminate");
});

test("the final field is checked as a transition, even after correct intermediate work", () => {
  const payload = { mode: "derivation", expected: { latex: "x=3" } } as const;
  const answer = { mode: "derivation", latex: "x=3", steps: [{ latex: "x=4" }, { latex: "2x=8" }] } as const;
  const result = gradeFormula(payload, { ...answer, steps: [...answer.steps] });
  assert.equal(result.derivation?.firstNonEquivalent?.index, 1);
  assert.equal(result.derivation?.partialCredit, 0.5);
  assert.equal(result.verdict, "needs_review");
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
});

test("a coherent chain still needs the right final answer and cannot just repeat it", () => {
  const payload = { mode: "derivation", expected: { latex: "x=3" } } as const;
  const wrong = gradeFormula(payload, { mode: "derivation", latex: "x=4", steps: [{ latex: "2x=8" }] });
  assert.equal(wrong.derivation?.status, "verified");
  assert.equal(wrong.verdict, "needs_review");
  assert.ok(wrong.basis.includes("derivation_final_mismatch"));
  const repeated = gradeFormula(payload, { mode: "derivation", latex: "x=3", steps: [{ latex: "x=3" }, { latex: "x = 3" }] });
  assert.equal(repeated.verdict, "needs_review");
  assert.notEqual(repeated.derivation?.status, "verified");
});

test("a model recommendation cannot override an unverified derivation", async () => {
  const result = await gradeFormulaWithAdapter(
    { mode: "derivation", expected: { latex: "x=3" } },
    { mode: "derivation", latex: "x=3", steps: [{ latex: "x=4" }] },
    {
      cheapModel: { tier: "cheap" },
      allowCheapModelVerdict: true,
      inference: { async complete() { return { content: [{ type: "text", text: '{"decision":"accept","confidence":0.99}' }] }; } },
    },
  );
  assert.equal(result.model?.evidence[0]?.verdict, "correct");
  assert.equal(result.derivation?.firstError?.status, "non_equivalent");
  assert.equal(result.verdict, "needs_review");
});
