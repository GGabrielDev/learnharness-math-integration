import assert from "node:assert/strict";
import { test } from "node:test";
import { gradeFormula, gradeFromContext } from "../src/grader.ts";
import type { MathFormulaAnswer, MathFormulaPayload } from "../src/contract.ts";
import type { PluginQuestionGradingContext } from "learnharness-plugin-api";

test("gradeFormula returns finite JSON with schemaVersion, verdict, basis, and triage", () => {
  const payload: MathFormulaPayload = {
    mode: "formula",
    expected: { latex: "x^2" },
  };
  const answer: MathFormulaAnswer = {
    mode: "formula",
    latex: "x^2",
  };

  const result = gradeFormula(payload, answer);

  // Validate finite JSON structure
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.verdict, "correct");
  assert.deepEqual(result.basis, ["normalized_match"]);
  assert.equal(result.needsReview, false);
  assert.equal(result.llmFallbackAvailable, false);
  assert.ok(result.deterministic);
  assert.ok(result.triage);

  // Verify pure JSON serializability
  const jsonStr = JSON.stringify(result);
  const parsed = JSON.parse(jsonStr);
  assert.deepEqual(parsed, result);
});

test("gradeFormula handles numeric answers with tolerance", () => {
  const payload: MathFormulaPayload = {
    mode: "formula",
    expected: { latex: "100" },
    grading: { absoluteTolerance: 0.5 },
  };
  const answer: MathFormulaAnswer = {
    mode: "formula",
    latex: "100.2",
  };

  const result = gradeFormula(payload, answer);
  assert.equal(result.verdict, "correct");
  assert.ok(result.basis.includes("numeric_tolerance"));
  assert.equal(result.needsReview, false);
});

test("gradeFormula accepts CAS-proven equivalent expressions", () => {
  const payload: MathFormulaPayload = {
    mode: "formula",
    expected: { latex: "x^2 - 4" },
  };
  const answer: MathFormulaAnswer = {
    mode: "formula",
    latex: "(x-2)(x+2)",
  };

  const result = gradeFormula(payload, answer);
  assert.equal(result.verdict, "correct");
  assert.equal(result.needsReview, false);
  assert.ok(result.basis.includes("cas_equivalence"));
});

test("gradeFromContext honors cancellation signal", async () => {
  const controller = new AbortController();
  controller.abort();

  const context: PluginQuestionGradingContext<MathFormulaPayload, MathFormulaAnswer> = {
    chatId: "chat-1",
    questionId: "q-1",
    variant: "teach",
    contractVersion: 1,
    input: {
      question: "What is x?",
      payload: { mode: "formula", expected: { latex: "x" } },
    },
    answer: { mode: "formula", latex: "x" },
    signal: controller.signal,
  };

  await assert.rejects(
    async () => {
      await gradeFromContext(context);
    },
    /cancelled/
  );
});

test("gradeFromContext wires configured host cheap and strong slots", async () => {
  const calls: string[] = [];
  let count = 0;
  const inference = {
    async catalog() {
      return { slots: { cheap: { model: { provider: "mock", id: "cheap" } }, strong: { model: { provider: "mock", id: "strong" } } } } as any;
    },
    async complete(request: any) {
      calls.push(request.model.id);
      count++;
      return { content: [{ type: "text", text: count === 1 ? '{"decision":"escalate","confidence":0.4}' : '{"verdict":"correct","confidence":0.95,"feedback":"Equivalent form accepted."}' }] };
    },
  };
  const context: PluginQuestionGradingContext<MathFormulaPayload, MathFormulaAnswer> = {
    chatId: "chat-1", questionId: "q-live", variant: "teach", contractVersion: 1,
    input: { question: "Compare", payload: { mode: "formula", expected: { latex: "x^2+2x+2" }, grading: { useCheapModel: true, allowStrongModelVerdict: true } } },
    answer: { mode: "formula", latex: "(x+1)^2" }, signal: new AbortController().signal,
  };
  const result = await gradeFromContext(context, { inference: inference as any });
  assert.deepEqual(calls, ["cheap", "strong"]);
  assert.equal(result.verdict, "correct");
  assert.equal(result.model?.usedStrong, true);
  assert.equal(result.llmFallbackAvailable, true);
});

test("gradeFromContext preserves needs_review when the configured cheap slot is unavailable", async () => {
  let calls = 0;
  const inference = {
    async catalog() {
      return { slots: { cheap: null, strong: { model: { provider: "mock", id: "strong" } } } } as any;
    },
    async complete() { calls++; return { content: [{ type: "text", text: '{"verdict":"correct","confidence":1}' }] }; },
  };
  const context: PluginQuestionGradingContext<MathFormulaPayload, MathFormulaAnswer> = {
    chatId: "chat-1", questionId: "q-no-cheap", variant: "teach", contractVersion: 1,
    input: { question: "Compare", payload: { mode: "formula", expected: { latex: "x^2+2x+2" } } },
    answer: { mode: "formula", latex: "(x+1)^2" }, signal: new AbortController().signal,
  };
  const result = await gradeFromContext(context, { inference: inference as any });
  assert.equal(calls, 0);
  assert.equal(result.verdict, "needs_review");
  assert.equal(result.needsReview, true);
  assert.ok(result.basis.includes("cheap_model_slot_unavailable"));
  assert.equal(result.llmFallbackAvailable, false);
});

test("gradeFromContext returns rejected result for malformed payload or answer", async () => {
  const controller = new AbortController();
  const context = {
    chatId: "chat-1",
    questionId: "q-1",
    variant: "teach" as const,
    contractVersion: 1,
    input: {
      question: "What is x?",
      payload: null as any,
    },
    answer: null as any,
    signal: controller.signal,
  };

  const result = await gradeFromContext(context as any);
  assert.equal(result.verdict, "rejected");
  assert.deepEqual(result.basis, ["invalid_input"]);
  assert.equal(result.needsReview, false);
});
