import { ComputeEngine, type Expression } from "@cortex-js/compute-engine";

export type CasStatus = "equivalent" | "non_equivalent" | "indeterminate";
export type CasEvidence =
  | "cas_simplified_match"
  | "cas_difference_nonzero"
  | "cas_parse_error"
  | "cas_resource_limit"
  | "cas_assumption_applied"
  | "cas_assumption_unavailable";

export type CasComparison = {
  status: CasStatus;
  evidence: CasEvidence[];
  reason?: string;
  assumptions?: string;
  simplifiedGiven?: string;
  simplifiedExpected?: string;
  difference?: string;
};

/** Keep CAS work bounded independently of the much larger answer transport limit. */
export const CAS_MAX_INPUT_LENGTH = 12_000;
export const CAS_MAX_NODES = 2_000;
export const CAS_MAX_DEPTH = 64;
export const CAS_MAX_OUTPUT_LENGTH = 2_000;

function boundedText(value: unknown, max = CAS_MAX_OUTPUT_LENGTH): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.length <= max ? value : `${value.slice(0, max)}…`;
}

function inspectJson(value: unknown, depth = 0, state = { nodes: 0 }): boolean {
  state.nodes += 1;
  if (state.nodes > CAS_MAX_NODES || depth > CAS_MAX_DEPTH) return false;
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return true;
  if (Array.isArray(value)) return value.every(item => inspectJson(item, depth + 1, state));
  if (typeof value === "object") return Object.values(value).every(item => inspectJson(item, depth + 1, state));
  return false;
}

function containsError(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsError);
  if (value && typeof value === "object") return Object.values(value).some(containsError);
  return typeof value === "string" && value === "Error";
}

function parseExpression(engine: ComputeEngine, latex: string): { expression: Expression; json: unknown } | undefined {
  try {
    const expression = engine.parse(latex);
    const json = expression.json;
    if (!inspectJson(json) || containsError(json)) return undefined;
    return { expression, json };
  } catch {
    return undefined;
  }
}

function safeSimplify(expression: Expression): Expression | undefined {
  try {
    const simplified = expression.simplify();
    return inspectJson(simplified.json) && !containsError(simplified.json) ? simplified : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Compare two already-normalized LaTeX expressions. This is intentionally
 * conservative: a failed parse, unsupported identity, or resource limit is
 * indeterminate rather than incorrect.
 */
export function compareWithCas(givenLatex: string, expectedLatex: string, domain?: string): CasComparison {
  if (givenLatex.length > CAS_MAX_INPUT_LENGTH || expectedLatex.length > CAS_MAX_INPUT_LENGTH) {
    return { status: "indeterminate", evidence: ["cas_resource_limit"], reason: "Formula is too large for bounded symbolic grading." };
  }

  const engine = new ComputeEngine();
  const evidence: CasEvidence[] = [];
  let assumptions: string | undefined;
  if (domain?.trim()) {
    if (domain.length > 4_000) {
      return { status: "indeterminate", evidence: ["cas_resource_limit"], reason: "Domain assumptions exceed the symbolic grading limit." };
    }
    try {
      const result = engine.assume(domain);
      if (result === "ok" || result === "tautology") {
        assumptions = domain;
        evidence.push("cas_assumption_applied");
      } else {
        evidence.push("cas_assumption_unavailable");
      }
    } catch {
      evidence.push("cas_assumption_unavailable");
    }
  }

  const given = parseExpression(engine, givenLatex);
  const expected = parseExpression(engine, expectedLatex);
  if (!given || !expected) {
    return {
      status: "indeterminate",
      evidence: [...evidence, "cas_parse_error"],
      ...(assumptions ? { assumptions } : {}),
      reason: "The symbolic parser could not establish a safe expression tree.",
    };
  }

  const simplifiedGiven = safeSimplify(given.expression);
  const simplifiedExpected = safeSimplify(expected.expression);
  if (!simplifiedGiven || !simplifiedExpected) {
    return {
      status: "indeterminate",
      evidence: [...evidence, "cas_resource_limit"],
      ...(assumptions ? { assumptions } : {}),
      reason: "Symbolic simplification exceeded the bounded expression budget.",
    };
  }

  const simplifiedGivenLatex = boundedText(simplifiedGiven.latex);
  const simplifiedExpectedLatex = boundedText(simplifiedExpected.latex);
  if (simplifiedGiven.isSame(simplifiedExpected)) {
    return {
      status: "equivalent",
      evidence: [...evidence, "cas_simplified_match"],
      ...(assumptions ? { assumptions } : {}),
      ...(simplifiedGivenLatex ? { simplifiedGiven: simplifiedGivenLatex } : {}),
      ...(simplifiedExpectedLatex ? { simplifiedExpected: simplifiedExpectedLatex } : {}),
    };
  }

  // A nonzero simplified difference is a useful deterministic contradiction.
  // If the difference remains symbolic, do not claim non-equivalence: the CAS
  // may simply lack the identity or domain facts needed to prove it.
  try {
    const difference = safeSimplify(engine.parse(`(${givenLatex})-(${expectedLatex})`));
    if (difference) {
      const differenceLatex = boundedText(difference.latex);
      if (difference.isSame(0) || difference.isEqual(0) === true) {
        return {
          status: "equivalent",
          evidence: [...evidence, "cas_simplified_match"],
          ...(assumptions ? { assumptions } : {}),
          ...(simplifiedGivenLatex ? { simplifiedGiven: simplifiedGivenLatex } : {}),
          ...(simplifiedExpectedLatex ? { simplifiedExpected: simplifiedExpectedLatex } : {}),
          ...(differenceLatex ? { difference: differenceLatex } : {}),
        };
      }
      if (difference.isEqual(0) === false) {
        return {
          status: "non_equivalent",
          evidence: [...evidence, "cas_difference_nonzero"],
          ...(assumptions ? { assumptions } : {}),
          ...(simplifiedGivenLatex ? { simplifiedGiven: simplifiedGivenLatex } : {}),
          ...(simplifiedExpectedLatex ? { simplifiedExpected: simplifiedExpectedLatex } : {}),
          ...(differenceLatex ? { difference: differenceLatex } : {}),
          reason: "The simplified difference is nonzero.",
        };
      }
    }
  } catch {
    // Ordinary CAS uncertainty is deliberately non-fatal.
  }

  return {
    status: "indeterminate",
    evidence,
    ...(assumptions ? { assumptions } : {}),
    ...(simplifiedGivenLatex ? { simplifiedGiven: simplifiedGivenLatex } : {}),
    ...(simplifiedExpectedLatex ? { simplifiedExpected: simplifiedExpectedLatex } : {}),
    reason: "The CAS could not prove equivalence or non-equivalence under the available assumptions.",
  };
}
