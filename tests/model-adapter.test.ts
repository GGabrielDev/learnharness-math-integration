import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDeterministic } from "../src/deterministic.ts";
import { runModelAdapter, type InferenceLike } from "../src/model-adapter.ts";
import type { MathFormulaAnswer, MathFormulaPayload } from "../src/contract.ts";

const payload: MathFormulaPayload = { mode: "formula", expected: { latex: "2x+2" }, grading: { useCheapModel: true } };
const answer: MathFormulaAnswer = { mode: "formula", latex: "2(x+1)" };
const deterministic = checkDeterministic(answer, payload.expected, payload.grading);
const request = (text: string, calls: string[]): InferenceLike => ({
  async complete(input) {
    calls.push(String((input.model as Record<string, unknown>).tier));
    return { content: [{ type: "text", text }] };
  },
});
const config = (inference: InferenceLike, calls: string[]) => ({
  inference,
  cheapModel: { tier: "cheap" },
  strongModel: { tier: "strong" },
  allowCheapModelVerdict: true,
  allowStrongModelVerdict: true,
});

test("adapter returns no model evidence without configuration", async () => {
  assert.equal(await runModelAdapter(payload, answer, deterministic), undefined);
});

test("adapter accepts a high-confidence cheap result without calling strong", async () => {
  const calls: string[] = [];
  const result = await runModelAdapter(payload, answer, deterministic, config(request('{"decision":"accept","confidence":0.99}', calls), calls));
  assert.equal(result?.verdict, "correct");
  assert.deepEqual(calls, ["cheap"]);
  assert.equal(result?.usedStrong, false);
});

test("adapter returns a high-confidence cheap rejection", async () => {
  const calls: string[] = [];
  const result = await runModelAdapter(payload, answer, deterministic, config(request('{"decision":"reject","confidence":0.99}', calls), calls));
  assert.equal(result?.verdict, "incorrect");
  assert.deepEqual(calls, ["cheap"]);
});

test("adapter escalates cheap uncertainty to strong", async () => {
  const calls: string[] = [];
  let count = 0;
  const inference: InferenceLike = { async complete(input) {
    calls.push(String((input.model as Record<string, unknown>).tier));
    count++;
    return { content: [{ type: "text", text: count === 1 ? '{"decision":"escalate","confidence":0.7}' : '{"verdict":"correct","confidence":0.92,"feedback":"Equivalent."}' }] };
  } };
  const result = await runModelAdapter(payload, answer, deterministic, config(inference, calls));
  assert.equal(result?.verdict, "correct");
  assert.deepEqual(calls, ["cheap", "strong"]);
  assert.equal(result?.usedStrong, true);
});

test("malformed cheap output is recorded and escalates to strong", async () => {
  const calls: string[] = [];
  let count = 0;
  const inference: InferenceLike = { async complete(input) {
    calls.push(String((input.model as Record<string, unknown>).tier));
    count++;
    return { content: [{ type: "text", text: count === 1 ? "not json" : '{"verdict":"needs_review","confidence":0.8}' }] };
  } };
  const result = await runModelAdapter(payload, answer, deterministic, config(inference, calls));
  assert.equal(result?.verdict, "needs_review");
  assert.deepEqual(calls, ["cheap", "strong"]);
  assert.equal(result?.evidence[0]?.verdict, "abstain");
});

test("adapter propagates abort before any model call", async () => {
  const calls: string[] = [];
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => runModelAdapter(payload, answer, deterministic, { ...config(request('{"decision":"accept","confidence":0.99}', calls), calls), signal: controller.signal }), /cancelled/i);
  assert.deepEqual(calls, []);
});
