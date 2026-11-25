import assert from "node:assert/strict";
import { test } from "node:test";
import {
  definition,
  isReady,
  teachInstructions,
  validateAnswer,
  validateQuestion,
} from "../src/contract.ts";

test("contract definition has valid id, label, contractVersion, and teach tool", () => {
  assert.equal(definition.id, "math-formula");
  assert.equal(definition.label, "Math formula question");
  assert.equal(definition.contractVersion, 1);
  assert.equal(definition.showThinking, true);
  assert.ok(definition.probe);
  assert.equal(definition.probe.toolName, "math_formula_probe");
  assert.match(definition.probe.description, /formula/i);
  assert.match(teachInstructions, /math_formula_question/);
});

test("validateQuestion accepts valid question payloads and rejects malformed ones", () => {
  const validContext = {
    chatId: "chat-1",
    variant: "teach" as const,
    contractVersion: 1,
    input: {
      question: "Solve for x.",
      payload: {
        mode: "formula" as const,
        expected: { latex: "x = 5" },
      },
    },
  };
  assert.equal(validateQuestion(validContext), undefined);

  // Missing expected
  const invalidExpected = {
    ...validContext,
    input: {
      question: "Solve.",
      payload: { mode: "formula" as const, expected: { latex: "  " } },
    },
  };
  const problems1 = validateQuestion(invalidExpected);
  assert.ok(problems1 && problems1.length > 0);

  // Invalid mode
  const invalidMode = {
    ...validContext,
    input: {
      question: "Solve.",
      payload: { mode: "invalid" as any, expected: { latex: "x = 1" } },
    },
  };
  const problems2 = validateQuestion(invalidMode);
  assert.ok(problems2 && problems2.length > 0);
});

test("validateAnswer accepts well-formed answers and rejects schema violations without judging correctness", () => {
  const baseContext = {
    chatId: "chat-1",
    questionId: "q-1",
    variant: "teach" as const,
    contractVersion: 1,
    input: {
      question: "What is 2+2?",
      payload: {
        mode: "formula" as const,
        expected: { latex: "4" },
      },
    },
  };

  assert.ok(validateAnswer({ ...baseContext, answer: { mode: "formula" as const, latex: "" } }));
  assert.ok(validateAnswer({ ...baseContext, answer: { mode: "formula" as const, latex: "   " } }));

  // Mathematically wrong answer is schema-valid: must NOT be rejected by validateAnswer
  assert.equal(validateAnswer({ ...baseContext, answer: { mode: "formula" as const, latex: "999" } }), undefined);

  // Derivation answer with steps
  const derivationContext = {
    ...baseContext,
    input: {
      ...baseContext.input,
      payload: { mode: "derivation" as const, expected: { latex: "x = 2" } },
    },
    answer: {
      mode: "derivation" as const,
      latex: "x^2 = 4 \\implies x = 2",
      steps: [
        { latex: "x^2 = 4", note: "given" },
        { latex: "x = 2", note: "square root" },
      ],
    },
  };
  assert.equal(validateAnswer(derivationContext), undefined);

  // Malformed: non-object answer
  assert.ok(validateAnswer({ ...baseContext, answer: "not-an-object" as any }));

  // Malformed: latex not a string
  assert.ok(validateAnswer({ ...baseContext, answer: { mode: "formula" as any, latex: 123 as any } }));

  // Oversized latex exceeding limit
  const oversizedContext = {
    ...baseContext,
    input: {
      ...baseContext.input,
      payload: { ...baseContext.input.payload, maxLength: 10 },
    },
    answer: { mode: "formula" as const, latex: "1234567890123" },
  };
  const problems = validateAnswer(oversizedContext);
  assert.ok(problems && problems.length > 0);
  assert.ok(problems[0]);
  assert.match(problems[0], /exceeds maximum allowed length/);
});

test("isReady requires non-whitespace latex", () => {
  assert.equal(isReady({ mode: "formula", latex: "" }), false);
  assert.equal(isReady({ mode: "formula", latex: "   \t\n  " }), false);
  assert.equal(isReady({ mode: "formula", latex: "x = 4" }), true);
  assert.equal(isReady({ mode: "derivation", latex: "\\frac{1}{2}" }), false);
  assert.equal(isReady({ mode: "derivation", latex: "\\frac{1}{2}", steps: [{ latex: "given" }] }), true);
});
