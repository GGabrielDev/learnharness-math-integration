import { normalizeMathText } from "./math-text.ts";
export { normalizeMathText } from "./math-text.ts";
import { checkDerivation, type DerivationGrade } from "./derivation.ts";
import { compareWithCas, type CasComparison } from "./cas.ts";
import { sampleEquivalent, type SamplingComparison } from "./sampling.ts";
import { compareQuantities, type UnitComparison } from "./units.ts";
import type { ExpectedAnswer, GradingPolicy, MathFormulaAnswer } from "./contract.ts";

export type DeterministicVerdict = "correct" | "incorrect" | "indeterminate" | "rejected";

export type DeterministicEvidence =
  | "normalized_match"
  | "numeric_tolerance"
  | "structured_match"
  | "numeric_mismatch"
  | "normalized_mismatch"
  | "invalid_input"
  | "unsupported"
  | "cas_unavailable"
  | "cas_equivalence"
  | "cas_mismatch"
  | "cas_parse_error"
  | "cas_indeterminate"
  | "cas_resource_limit"
  | "sampling_consistent"
  | "sampling_counterexample"
  | "sampling_indeterminate"
  | "sampling_parse_error"
  | "units_equivalent"
  | "units_mismatch"
  | "units_indeterminate"
  | "derivation_steps_present"
  | "derivation_verified"
  | "derivation_invalid"
  | "derivation_indeterminate"
  | "derivation_final_mismatch";

export type DeterministicNumericComparison = {
  given: number;
  expected: number;
  absoluteError: number;
  tolerance: number;
  passed: boolean;
};

export type DeterministicResult = {
  verdict: DeterministicVerdict;
  evidence: DeterministicEvidence[];
  reason?: string;
  normalizedGiven?: string;
  normalizedExpected?: string;
  numeric?: DeterministicNumericComparison;
  cas?: {
    status: CasComparison["status"];
    evidence: CasComparison["evidence"];
    assumptions?: string;
    simplifiedGiven?: string;
    simplifiedExpected?: string;
    difference?: string;
    reason?: string;
  };
  derivation?: DerivationGrade;
  sampling?: SamplingComparison;
  units?: UnitComparison;
};
const DEFAULT_MAX_LENGTH = 100_000;
const MAX_CAS_LENGTH = 8_192;
const MAX_CAS_SYMBOLS = 64;
const NUMERIC_LITERAL_REGEX = /^[+-]?(?:(?:\d+(?:\.\d*)?)|(?:\.\d+))(?:[eE][+-]?\d+)?$/u;
const FRACTION_LATEX_REGEX = /^\\frac\s*\{([+-]?\d+(?:\.\d+)?)\}\s*\{([+-]?\d+(?:\.\d+)?)\}$/u;
const FRACTION_SLASH_REGEX = /^([+-]?\d+(?:\.\d+)?)\s*\/\s*([+-]?\d+(?:\.\d+)?)$/u;
export function collapseTokenWhitespace(value: string): string {
  return value.replace(/\s+/gu, "");
}

function structuredKey(value: string): string | undefined {
  const trimmed = value.trim();
  const opener = trimmed[0];
  const closer = trimmed.at(-1);
  if (!opener || !closer || !((opener === "(" && closer === ")") || (opener === "[" && closer === "]") || (opener === "{" && closer === "}"))) return undefined;
  return `${opener}${trimmed.slice(1, -1).replace(/\s+/gu, "")}${closer}`;
}

export function parseNumericValue(text: string): number | undefined {
  const trimmed = text.trim();
  if (NUMERIC_LITERAL_REGEX.test(trimmed)) {
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : undefined;
  }
  const fracLatex = trimmed.match(FRACTION_LATEX_REGEX);
  if (fracLatex) {
    const num = Number(fracLatex[1]);
    const den = Number(fracLatex[2]);
    if (den !== 0 && Number.isFinite(num) && Number.isFinite(den)) {
      return num / den;
    }
  }
  const fracSlash = trimmed.match(FRACTION_SLASH_REGEX);
  if (fracSlash) {
    const num = Number(fracSlash[1]);
    const den = Number(fracSlash[2]);
    if (den !== 0 && Number.isFinite(num) && Number.isFinite(den)) {
      return num / den;
    }
  }
  if (trimmed === "\\pi" || trimmed.toLowerCase() === "pi") {
    return Math.PI;
  }
  if (trimmed === "e") {
    return Math.E;
  }
  return undefined;
}

export function compareNumericTolerance(
  given: number,
  expected: number,
  policy: GradingPolicy
): DeterministicNumericComparison {
  const absTol = policy.absoluteTolerance ?? 0;
  const relTol = policy.relativeTolerance ?? 0;
  const maxMagnitude = Math.max(Math.abs(given), Math.abs(expected), 1.0);
  const tolerance = Math.max(absTol, relTol * maxMagnitude);
  const absoluteError = Math.abs(given - expected);
  const passed = absoluteError <= tolerance;
  return { given, expected, absoluteError, tolerance, passed };
}

function casEquivalence(given: string, expected: string, domain?: string): NonNullable<DeterministicResult["cas"]> {
  if (given.length > MAX_CAS_LENGTH || expected.length > MAX_CAS_LENGTH) return { status: "indeterminate", evidence: ["cas_resource_limit"], reason: "Formula exceeds the CAS input limit." };
  const comparison = compareWithCas(given, expected, domain);
  return {
    status: comparison.status,
    evidence: comparison.evidence,
    ...(comparison.assumptions ? { assumptions: comparison.assumptions } : {}),
    ...(comparison.simplifiedGiven ? { simplifiedGiven: comparison.simplifiedGiven } : {}),
    ...(comparison.simplifiedExpected ? { simplifiedExpected: comparison.simplifiedExpected } : {}),
    ...(comparison.difference ? { difference: comparison.difference } : {}),
    ...(comparison.reason ? { reason: comparison.reason } : {}),
  };
}
export function checkDeterministic(
  answer: MathFormulaAnswer,
  expected: ExpectedAnswer,
  policy: GradingPolicy = {}
): DeterministicResult {
  if (!answer || typeof answer.latex !== "string") {
    return {
      verdict: "rejected",
      evidence: ["invalid_input"],
      reason: "Answer must contain formula LaTeX.",
    };
  }

  const maxLen = DEFAULT_MAX_LENGTH;
  let normalizedGiven: string;
  let normalizedExpected: string;

  try {
    normalizedGiven = normalizeMathText(answer.latex, maxLen);
    normalizedExpected = normalizeMathText(expected.latex, maxLen);
  } catch (error) {
    return {
      verdict: "rejected",
      evidence: ["invalid_input"],
      reason: error instanceof Error ? error.message : "Invalid or unsafe formula text.",
    };
  }

  if (!normalizedGiven) {
    return {
      verdict: "rejected",
      evidence: ["invalid_input"],
      reason: "Answer formula text is empty after normalization.",
    };
  }

  // Derivations require structured steps when the item asks for them. Never trust
  // answer.mode alone: the question payload is authoritative.
  if (policy.requireSteps && (!Array.isArray(answer.steps) || answer.steps.length === 0)) {
    return {
      verdict: "indeterminate",
      evidence: ["unsupported", "derivation_steps_present"],
      normalizedGiven,
      normalizedExpected,
      reason: "This question requires derivation steps.",
    };
  }
  if (answer.mode === "derivation" || (answer.steps && answer.steps.length > 0) || policy.requireSteps) {
    const { derivation, final } = checkDerivation(answer.steps ?? [], answer.latex, expected.latex, expected.domain);
    const requiresExactFinal = policy.mode === "exact" || policy.requireExact === true || policy.allowEquivalentForms === false || policy.requireSimplified === true;
    const finalMatches = final?.status === "equivalent" && (!requiresExactFinal || normalizedGiven === normalizedExpected);
    const common = { normalizedGiven, normalizedExpected, derivation, ...(final?.cas ? { cas: final.cas } : {}) };
    if (derivation.status === "verified" && finalMatches && !expected.units?.trim()) {
      return { ...common, verdict: "correct", evidence: ["derivation_verified"] };
    }
    const evidence: DeterministicEvidence[] = [derivation.status === "verified" ? "derivation_verified" : derivation.firstNonEquivalent || derivation.status === "invalid" ? "derivation_invalid" : "derivation_indeterminate"];
    if (final?.status === "non_equivalent") evidence.push("derivation_final_mismatch");
    return {
      ...common, verdict: "indeterminate", evidence,
      reason: derivation.firstError?.reason ?? derivation.reason ?? (finalMatches ? "Derivation requirements need further review." : "The final line could not be verified against the expected answer."),
    };
  }

  const candidateGolds = [normalizedExpected];
  if (expected.alternatives && policy.allowEquivalentForms !== false && Array.isArray(expected.alternatives)) {
    for (const alt of expected.alternatives) {
      try {
        const normAlt = normalizeMathText(alt, maxLen);
        if (normAlt && !candidateGolds.includes(normAlt)) {
          candidateGolds.push(normAlt);
        }
      } catch {
        // Skip malformed alternatives
      }
    }
  }

  // Explicit unit requirements must not fall through to a bare string, scalar,
  // or symbolic match. Compare in the declared unit before using other checks.
  if (expected.units?.trim()) {
    const options = {
      declaredUnit: expected.units,
      absoluteTolerance: policy.absoluteTolerance,
      relativeTolerance: policy.relativeTolerance,
      exact: policy.mode === "exact" || policy.requireExact === true,
      allowConversions: policy.allowEquivalentForms !== false,
    };
    const candidates = candidateGolds.map(gold => compareQuantities(normalizedGiven, gold, options));
    const units = candidates.find(item => item.status === "equivalent")
      ?? candidates.find(item => item.status === "indeterminate") ?? candidates[0]!;
    const verdict = units.status === "equivalent" ? "correct" : units.status === "mismatch" ? "incorrect" : "indeterminate";
    return { verdict, evidence: [`units_${units.status}`], normalizedGiven, normalizedExpected, units, reason: units.reason };
  }

  // 1. Exact normalized match
  if (candidateGolds.includes(normalizedGiven)) {
    return {
      verdict: "correct",
      evidence: ["normalized_match"],
      normalizedGiven,
      normalizedExpected,
    };
  }

  // 2. Structured key match (e.g. coordinates/tuples (1, 2) vs (1,2) or intervals)
  const givenStructured = structuredKey(normalizedGiven);
  const expectedStructured = candidateGolds.map(structuredKey).find(Boolean);
  if (givenStructured && expectedStructured) {
    const isMatch = givenStructured === expectedStructured;
    return {
      verdict: isMatch ? "correct" : "indeterminate",
      evidence: [isMatch ? "structured_match" : "unsupported"],
      normalizedGiven,
      normalizedExpected,
      ...(isMatch ? {} : { reason: "Structured expressions need a symbolic parser for equivalence." }),
    };
  }

  // 3. Numeric literal / fraction parsing and tolerance check
  const givenNum = parseNumericValue(normalizedGiven);
  if (givenNum !== undefined) {
    for (const gold of candidateGolds) {
      const expectedNum = parseNumericValue(gold);
      if (expectedNum !== undefined) {
        const exactOnly = policy.mode === "exact" || policy.requireExact === true;
        const comparison = exactOnly
          ? { given: givenNum, expected: expectedNum, absoluteError: Math.abs(givenNum - expectedNum), tolerance: 0, passed: givenNum === expectedNum }
          : compareNumericTolerance(givenNum, expectedNum, policy);
        return {
          verdict: comparison.passed ? "correct" : "incorrect",
          evidence: [comparison.passed ? "numeric_tolerance" : "numeric_mismatch"],
          normalizedGiven,
          normalizedExpected,
          numeric: comparison,
        };
      }
    }
  }

  // 4. Token whitespace collapsed match for simple formulas
  const givenCollapsed = collapseTokenWhitespace(normalizedGiven);
  if (candidateGolds.some(g => collapseTokenWhitespace(g) === givenCollapsed)) {
    return {
      verdict: "correct",
      evidence: ["normalized_match"],
      normalizedGiven,
      normalizedExpected,
    };
  }

  // 5. CAS equivalence for symbolic expressions. This is deliberately after
  // narrow exact/numeric checks and before model triage.
  if (policy.mode !== "exact" && policy.requireExact !== true && policy.mode !== "numeric" && policy.allowEquivalentForms !== false) {
    const cas = casEquivalence(normalizedGiven, normalizedExpected, expected.domain);
    const casEvidence = cas.evidence;
    const casResult = {
      status: cas.status,
      evidence: cas.evidence,
      ...(cas.assumptions ? { assumptions: cas.assumptions } : {}),
      ...(cas.simplifiedGiven ? { simplifiedGiven: cas.simplifiedGiven } : {}),
      ...(cas.simplifiedExpected ? { simplifiedExpected: cas.simplifiedExpected } : {}),
      ...(cas.difference ? { difference: cas.difference } : {}),
      ...(cas.reason ? { reason: cas.reason } : {}),
    };
    if (cas.status === "equivalent") {
      if (policy.requireSimplified && cas.simplifiedGiven) {
        try {
          const normalizedSimplified = normalizeMathText(cas.simplifiedGiven, MAX_CAS_LENGTH);
          if (collapseTokenWhitespace(normalizedGiven) !== collapseTokenWhitespace(normalizedSimplified)) {
            return { verdict: "incorrect", evidence: ["normalized_mismatch", "cas_equivalence"], normalizedGiven, normalizedExpected, cas: casResult, reason: "The expression is equivalent but does not satisfy the required simplified form." };
          }
        } catch { return { verdict: "indeterminate", evidence: ["normalized_mismatch", "cas_indeterminate"], normalizedGiven, normalizedExpected, cas: casResult, reason: "Could not verify the required simplified form." }; }
      }
      return { verdict: "correct", evidence: ["cas_equivalence"], normalizedGiven, normalizedExpected, cas: casResult };
    }
    const reason = cas.reason ?? "CAS could not establish equivalence.";
    const casStatus = cas.evidence.includes("cas_parse_error") ? "cas_parse_error"
      : cas.evidence.includes("cas_resource_limit") ? "cas_resource_limit"
      : cas.status === "non_equivalent" ? "cas_mismatch" : "cas_indeterminate";
    const evidence: DeterministicEvidence[] = ["normalized_mismatch", casStatus];
    const unresolved = { verdict: "indeterminate" as const, evidence, normalizedGiven, normalizedExpected, cas: casResult };
    if (casStatus === "cas_parse_error" || casStatus === "cas_resource_limit") return { ...unresolved, reason };
    const sampling = sampleEquivalent(normalizedGiven, normalizedExpected, { domain: expected.domain, absoluteTolerance: policy.absoluteTolerance, relativeTolerance: policy.relativeTolerance });
    evidence.push(sampling.status === "equivalent" ? "sampling_consistent" : sampling.status === "non_equivalent" ? "sampling_counterexample" : sampling.evidence.includes("sampling_parse_error") ? "sampling_parse_error" : "sampling_indeterminate");
    return { ...unresolved, sampling, reason: sampling.reason ?? reason };
  }

  // Explicit rule: We do NOT use regex to pretend algebraic equivalence.
  return {
    verdict: "indeterminate",
    evidence: ["normalized_mismatch", "unsupported", "cas_unavailable"],
    normalizedGiven,
    normalizedExpected,
    reason: "No deterministic equivalence rule applies; CAS or model review is required.",
  };
}
