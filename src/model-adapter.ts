import type { ModelCatalogResponse, PluginModelSpec } from "learnharness-plugin-api";
import type { DeterministicResult } from "./deterministic.ts";
import { buildTriagePrompt, type CheapModelOutput } from "./triage.ts";
import type { GradingPolicy, MathFormulaAnswer, MathFormulaPayload, Verdict } from "./contract.ts";

export type ModelSpec = PluginModelSpec | Record<string, unknown>;
export type InferenceLike = {
  complete(request: any): Promise<unknown>;
  catalog?: () => Promise<ModelCatalogResponse>;
};

export type AdapterConfig = {
  inference: InferenceLike;
  cheapModel?: ModelSpec;
  strongModel?: ModelSpec;
  startAt?: "cheap" | "strong";
  signal?: AbortSignal;
  allowCheapModelVerdict?: boolean;
  allowStrongModelVerdict?: boolean;
};

export type AdapterResolution =
  | { status: "configured"; config: AdapterConfig }
  | { status: "unavailable"; reason: string };

export type ModelEvidence = {
  stage: "cheap" | "strong";
  verdict: Verdict | "abstain";
  confidence?: number;
  reasons: string[];
  rawText?: string;
};

export type AdapterResult = {
  verdict: Verdict;
  evidence: ModelEvidence[];
  usedStrong: boolean;
  feedback?: string;
};

const MAX_MODEL_TEXT = 8_000;

function abort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error("Math grading was cancelled.");
}

function textOf(value: unknown, seen = new Set<object>()): string {
  if (typeof value === "string") return value.slice(0, MAX_MODEL_TEXT);
  if (!value || typeof value !== "object") return "";
  if (seen.has(value)) return "";
  seen.add(value);
  const record = value as Record<string, unknown>;
  for (const key of ["text", "content", "message", "output"]) {
    const found = record[key];
    if (typeof found === "string") return found.slice(0, MAX_MODEL_TEXT);
    if (Array.isArray(found)) {
      const joined = found.map(item => textOf(item, seen)).filter(Boolean).join("\n");
      if (joined) return joined.slice(0, MAX_MODEL_TEXT);
    }
    const nested = textOf(found, seen);
    if (nested) return nested.slice(0, MAX_MODEL_TEXT);
  }
  return "";
}

function terminalFailure(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return "Model returned no terminal message.";
  const record = value as Record<string, unknown>;
  if (record.isError === true) return "Model returned an error response.";
  const stopReason = record.stopReason ?? record.stop_reason;
  if (typeof stopReason === "string" && /^(?:error|aborted|cancelled|canceled)$/iu.test(stopReason)) {
    return `Model stopped with ${stopReason}.`;
  }
  return undefined;
}

function parseObject(value: unknown): { parsed: Record<string, unknown>; rawText: string } {
  const failure = terminalFailure(value);
  if (failure) throw new Error(failure);
  const rawText = textOf(value).trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "");
  if (!rawText) throw new Error("Model returned no JSON grading output.");
  let parsed: unknown;
  try { parsed = JSON.parse(rawText); } catch { throw new Error("Model returned non-JSON grading output."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Model grading output must be a JSON object.");
  return { parsed: parsed as Record<string, unknown>, rawText: rawText.slice(0, MAX_MODEL_TEXT) };
}

function normalize(value: Record<string, unknown>): CheapModelOutput & { feedback?: string } {
  const verdictValue = value.verdict;
  const decisionValue = value.action ?? value.decision;
  if (verdictValue !== undefined && !["correct", "incorrect", "partially_correct", "needs_review", "abstain"].includes(String(verdictValue))) throw new Error("Model returned an invalid verdict.");
  if (decisionValue !== undefined && !["accept", "reject", "escalate", "escalate_to_strong"].includes(String(decisionValue))) throw new Error("Model returned an invalid routing decision.");
  const decision = decisionValue === "escalate" ? "escalate_to_strong" : decisionValue as CheapModelOutput["decision"];
  const verdict = verdictValue !== undefined
    ? verdictValue as CheapModelOutput["verdict"]
    : decision === "accept" ? "correct" : decision === "reject" ? "incorrect" : decision === "escalate_to_strong" ? "abstain" : undefined;
  const confidence = value.confidence;
  if (confidence !== undefined && (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1)) throw new Error("Model confidence must be between 0 and 1.");
  const reasons = value.reasons ?? value.escalation_reasons;
  if (reasons !== undefined && (!Array.isArray(reasons) || !reasons.every(item => typeof item === "string"))) throw new Error("Model reasons must be strings.");
  return {
    verdict,
    decision,
    confidence: confidence as number | undefined,
    reasons: reasons as string[] | undefined,
    reasoning: typeof value.reasoning === "string" ? value.reasoning.slice(0, 2000) : undefined,
    feedback: typeof value.feedback === "string" ? value.feedback.slice(0, 4000) : undefined,
  };
}

function modelContext(prompt: string): { messages: [{ role: "user"; content: string; timestamp: number }] } {
  return { messages: [{ role: "user", content: prompt, timestamp: Date.now() }] };
}

function evidence(stage: "cheap" | "strong", output: CheapModelOutput & { feedback?: string }, rawText?: string): ModelEvidence {
  const verdict = output.verdict ?? (output.decision === "accept" ? "correct" : output.decision === "reject" ? "incorrect" : "abstain");
  return {
    stage,
    verdict,
    ...(output.confidence === undefined ? {} : { confidence: output.confidence }),
    reasons: output.reasons ?? [],
    ...(rawText ? { rawText: rawText.slice(0, MAX_MODEL_TEXT) } : {}),
  };
}

function slotModel(catalog: ModelCatalogResponse, name: "cheap" | "strong"): ModelSpec | undefined {
  const slot = catalog.slots?.[name];
  if (!slot?.model) return undefined;
  return {
    provider: slot.model.provider,
    id: slot.model.id,
    ...(slot.thinkingLevel === undefined ? {} : { thinkingLevel: slot.thinkingLevel }),
    ...(slot.cacheRetention === undefined ? {} : { cacheRetention: slot.cacheRetention }),
  };
}

/** Resolve only host-configured model slots. There is deliberately no provider fallback. */
export async function resolveAdapterConfig(
  inference: InferenceLike,
  policy: GradingPolicy = {},
  signal?: AbortSignal,
): Promise<AdapterResolution> {
  abort(signal);
  if (!inference.catalog) return { status: "unavailable", reason: "model_catalog_unavailable" };
  let catalog: ModelCatalogResponse;
  try {
    catalog = await inference.catalog();
  } catch {
    return { status: "unavailable", reason: "model_catalog_unavailable" };
  }
  abort(signal);
  const cheapModel = slotModel(catalog, "cheap");
  const strongModel = slotModel(catalog, "strong");
  const startAt = policy.escalateToStrong === true || policy.useCheapModel === false ? "strong" : "cheap";
  if (startAt === "strong" && !strongModel) return { status: "unavailable", reason: "strong_model_slot_unavailable" };
  if (startAt === "cheap" && !cheapModel) return { status: "unavailable", reason: "cheap_model_slot_unavailable" };
  return {
    status: "configured",
    config: {
      inference,
      ...(cheapModel ? { cheapModel } : {}),
      ...(strongModel ? { strongModel } : {}),
      startAt,
      signal,
      allowCheapModelVerdict: policy.allowCheapModelVerdict === true,
      allowStrongModelVerdict: policy.allowStrongModelVerdict === true,
    },
  };
}

async function callModel(config: AdapterConfig, model: ModelSpec, prompt: string): Promise<{ output: CheapModelOutput & { feedback?: string }; rawText: string }> {
  abort(config.signal);
  const request = {
    model,
    context: modelContext(prompt),
    purpose: "background" as const,
    signal: config.signal,
    } as any;
  const raw = await config.inference.complete(request);
  abort(config.signal);
  const parsed = parseObject(raw);
  return { output: normalize(parsed.parsed), rawText: parsed.rawText };
}

export async function runModelAdapter(
  payload: MathFormulaPayload,
  answer: MathFormulaAnswer,
  deterministic: DeterministicResult,
  config?: AdapterConfig,
): Promise<AdapterResult | undefined> {
  if (!config) return undefined;
  abort(config.signal);
  const prompt = buildTriagePrompt(payload, answer, deterministic);
  const evidenceList: ModelEvidence[] = [];
  let cheap: CheapModelOutput & { feedback?: string } | undefined;
  const startAt = config.startAt ?? "cheap";

  if (startAt === "cheap") {
    if (!config.cheapModel) return { verdict: "needs_review", evidence: [{ stage: "cheap", verdict: "abstain", reasons: ["cheap_model_slot_unavailable"] }], usedStrong: false };
    try {
      const response = await callModel(config, config.cheapModel, prompt);
      cheap = response.output;
      evidenceList.push(evidence("cheap", cheap, response.rawText));
    } catch (error) {
      if (config.signal?.aborted) throw error;
      evidenceList.push({ stage: "cheap", verdict: "abstain", reasons: ["malformed_or_unavailable_output"], rawText: error instanceof Error ? error.message : "Model output unavailable." });
      cheap = { verdict: "abstain", confidence: 0, reasons: ["malformed_or_unavailable_output"] };
    }
    const confidence = cheap.confidence ?? 0;
    const cheapCanDecide = config.allowCheapModelVerdict === true && confidence >= 0.9 && (cheap.verdict === "correct" || cheap.verdict === "incorrect") && cheap.decision !== "escalate_to_strong";
    const shouldEscalate = !cheapCanDecide || cheap.verdict === "abstain" || cheap.decision === "escalate_to_strong";
    if (!shouldEscalate) return { verdict: cheap.verdict as "correct" | "incorrect", evidence: evidenceList, usedStrong: false, ...(cheap.feedback ? { feedback: cheap.feedback } : {}) };
  }

  if (!config.strongModel) {
    return { verdict: "needs_review", evidence: [...evidenceList, { stage: "strong", verdict: "abstain", reasons: ["strong_model_slot_unavailable"] }], usedStrong: false };
  }
  try {
    const response = await callModel(config, config.strongModel, prompt);
    const strong = response.output;
    evidenceList.push(evidence("strong", strong, response.rawText));
    const verdict = strong.verdict === "correct" || strong.verdict === "incorrect" || strong.verdict === "partially_correct" ? strong.verdict : "needs_review";
    const permitted = config.allowStrongModelVerdict === true;
    return { verdict: permitted ? verdict : "needs_review", evidence: evidenceList, usedStrong: true, ...(strong.feedback ? { feedback: strong.feedback } : {}) };
  } catch (error) {
    if (config.signal?.aborted) throw error;
    evidenceList.push({ stage: "strong", verdict: "abstain", reasons: ["malformed_or_unavailable_output"], rawText: error instanceof Error ? error.message : "Strong model output unavailable." });
    return { verdict: "needs_review", evidence: evidenceList, usedStrong: true };
  }
}
