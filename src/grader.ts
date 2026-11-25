import type { PluginInference, PluginQuestionGradingContext } from "learnharness-plugin-api";
import { checkDeterministic, type DeterministicResult } from "./deterministic.ts";
import { planTriage, type TriageDecision } from "./triage.ts";
import { resolveAdapterConfig, runModelAdapter, type AdapterConfig, type ModelEvidence } from "./model-adapter.ts";
import type { DerivationGrade } from "./derivation.ts";
import type { MathFormulaAnswer, MathFormulaPayload, Verdict } from "./contract.ts";

export type MathGradeResult = {
  schemaVersion: 1;
  verdict: Verdict;
  basis: string[];
  deterministic: DeterministicResult;
  derivation?: DerivationGrade;
  triage: TriageDecision;
  model?: { evidence: ModelEvidence[]; usedStrong: boolean };
  feedback: string;
  needsReview: boolean;
  llmFallbackAvailable: boolean;
};

function invalidGradeResult(reason: string): MathGradeResult {
  return {
    schemaVersion: 1,
    verdict: "rejected",
    basis: ["invalid_input"],
    deterministic: { verdict: "rejected", evidence: ["invalid_input"], reason },
    triage: { stage: "none", verdict: "rejected", reasons: [], promptMarkdown: "", llmAvailable: false, allowCheapModelVerdict: false },
    feedback: reason,
    needsReview: false,
    llmFallbackAvailable: false,
  };
}

function withModelUnavailable(base: MathGradeResult, reason: string): MathGradeResult {
  return {
    ...base,
    basis: [...base.basis, reason],
    feedback: `${base.feedback} Model review is unavailable (${reason.replaceAll("_", " ")}).`,
    needsReview: true,
    llmFallbackAvailable: false,
  };
}

export function gradeFormula(payload: MathFormulaPayload, answer: MathFormulaAnswer): MathGradeResult {
  if (payload.mode !== answer.mode) return invalidGradeResult("Answer mode does not match the question mode.");
  if (payload.mode === "derivation" && (!Array.isArray(answer.steps) || answer.steps.length === 0)) {
    return invalidGradeResult("Derivation questions require at least one structured step.");
  }
  if (payload.grading?.requireSteps && (!Array.isArray(answer.steps) || answer.steps.length === 0)) {
    return invalidGradeResult("This question requires at least one structured step.");
  }

  const deterministic = checkDeterministic(answer, payload.expected, payload.grading);
  const derivation = deterministic.derivation;
  const triage = planTriage(payload, answer, deterministic);
  let verdict: Verdict;
  const basis: string[] = [...deterministic.evidence];
  if (derivation) {
    basis.push(derivation.status === "verified" ? "derivation_transitions_verified" : "derivation_transitions_review");
    if (derivation.firstError) basis.push(`derivation_first_error_${derivation.firstError.status}`);
  }

  if (deterministic.verdict === "correct") verdict = "correct";
  else if (deterministic.verdict === "incorrect") verdict = "incorrect";
  else if (deterministic.verdict === "rejected") verdict = "rejected";
  else {
    verdict = "needs_review";
    if (triage.stage === "cheap") basis.push("cheap_model_triage_planned");
    else if (triage.stage === "strong") basis.push("strong_model_review_planned");
  }

  let feedback: string;
  if (verdict === "correct") feedback = "The answer passed deterministic verification.";
  else if (verdict === "incorrect") feedback = deterministic.units?.reason ?? (deterministic.numeric
    ? `Numeric answer differs from expected by ${deterministic.numeric.absoluteError.toFixed(6)} (outside allowed tolerance).`
    : "The answer did not match expected criteria.");
  else if (verdict === "rejected") feedback = deterministic.reason ?? "The answer was rejected as malformed or empty.";
  else feedback = deterministic.reason
    ? `${deterministic.reason} Escalated for further evaluation (${triage.reasons.join(", ")}).`
    : "Answer requires further evaluation.";

  return {
    schemaVersion: 1,
    verdict,
    basis,
    deterministic,
    ...(derivation ? { derivation } : {}),
    triage,
    feedback,
    needsReview: verdict === "needs_review",
    llmFallbackAvailable: false,
  };
}

export async function gradeFormulaWithAdapter(payload: MathFormulaPayload, answer: MathFormulaAnswer, config?: AdapterConfig): Promise<MathGradeResult> {
  return applyModelReview(payload, answer, gradeFormula(payload, answer), config);
}

async function applyModelReview(payload: MathFormulaPayload, answer: MathFormulaAnswer, base: MathGradeResult, config?: AdapterConfig): Promise<MathGradeResult> {
  if (!config || base.deterministic.verdict !== "indeterminate") return base;
  const model = await runModelAdapter(payload, answer, base.deterministic, config);
  if (!model) return base;
  const evidence = model.evidence.map(item => `${item.stage}_model_${item.verdict}`);
  // The model's opinion cannot convert an unverified derivation into a full pass.
  const holdForReview = !!base.derivation && model.verdict === "correct";
  const verdict = holdForReview ? "needs_review" : model.verdict;
  return {
    ...base,
    verdict,
    basis: [...base.basis, ...evidence],
    model: { evidence: model.evidence, usedStrong: model.usedStrong },
    feedback: holdForReview ? base.feedback : model.feedback ?? base.feedback,
    needsReview: verdict === "needs_review" || verdict === "indeterminate" || verdict === "rejected",
    llmFallbackAvailable: true,
  };
}

export async function gradeFromContext(
  context: PluginQuestionGradingContext<MathFormulaPayload, MathFormulaAnswer>,
  options?: { inference?: PluginInference },
): Promise<MathGradeResult> {
  if (context.signal.aborted) throw new Error("Grading was cancelled before execution.");
  const payload = context.input?.payload;
  const answer = context.answer;
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !answer || typeof answer !== "object" || Array.isArray(answer)) {
    return invalidGradeResult("Formula question payload or answer is unavailable or not an object.");
  }

  const typedPayload = payload as MathFormulaPayload;
  const typedAnswer = answer as MathFormulaAnswer;
  const base = gradeFormula(typedPayload, typedAnswer);
  if (base.deterministic.verdict !== "indeterminate" || !options?.inference) return base;

  let resolution;
  try {
    resolution = await resolveAdapterConfig(options.inference, typedPayload.grading, context.signal);
  } catch (error) {
    if (context.signal.aborted) throw error;
    return withModelUnavailable(base, "model_catalog_unavailable");
  }
  if (resolution.status === "unavailable") return withModelUnavailable(base, resolution.reason);
  return applyModelReview(typedPayload, typedAnswer, base, resolution.config);
}
