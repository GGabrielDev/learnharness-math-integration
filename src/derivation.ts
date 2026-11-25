import { ComputeEngine } from "@cortex-js/compute-engine";
import { compareWithCas, type CasComparison } from "./cas.ts";
import { normalizeMathText } from "./math-text.ts";

const MAX_LINES = 65; // 64 intermediate fields plus the final field.
const MAX_LINE = 1024;
const MAX_TOTAL = 8192;
const MAX_DEPTH = 24;
const MAX_NODES = 128;
const MAX_COEFFICIENT = 1n << 256n;

export type DerivationTransitionStatus = "equivalent" | "non_equivalent" | "indeterminate" | "malformed";
type Comparison = { status: DerivationTransitionStatus; cas?: CasComparison; reason?: string };
export type DerivationTransition = Comparison & { index: number };
export type DerivationGrade = {
  status: "verified" | "partial" | "indeterminate" | "invalid";
  transitions: DerivationTransition[];
  firstError?: DerivationTransition;
  firstNonEquivalent?: DerivationTransition;
  verifiedTransitions: number;
  totalTransitions: number;
  partialCredit: number;
  reason?: string;
};

// (a*x+b)/d. Exact arithmetic avoids both a hard-coded variable and guesses
// from incomplete solution sets returned by a general-purpose solver.
type Affine = { a: bigint; b: bigint; d: bigint; variable?: string };
function bounded(value: Affine): Affine | undefined {
  return [value.a, value.b, value.d].every(n => n < MAX_COEFFICIENT && n > -MAX_COEFFICIENT) && value.d !== 0n ? value : undefined;
}
function combine(l: Affine, r: Affine, operator: string): Affine | undefined {
  if (l.variable && r.variable && l.variable !== r.variable) return undefined;
  const variable = l.variable ?? r.variable;
  const product = () => bounded({ a: l.a * r.b + r.a * l.b, b: l.b * r.b, d: l.d * r.d, variable });
  switch (operator) {
    case "Add": return bounded({ a: l.a * r.d + r.a * l.d, b: l.b * r.d + r.b * l.d, d: l.d * r.d, variable });
    case "Subtract": return combine(l, { ...r, a: -r.a, b: -r.b }, "Add");
    case "Multiply": return l.a && r.a ? undefined : product();
    case "Divide": return !r.variable && r.b ? productDivision(l, r) : undefined;
    default: return undefined;
  }
}
function productDivision(l: Affine, r: Affine): Affine | undefined {
  return bounded({ ...l, a: l.a * r.d, b: l.b * r.d, d: l.d * r.b });
}
function affine(tree: unknown): Affine | undefined {
  if (typeof tree === "number" && Number.isSafeInteger(tree)) return { a: 0n, b: BigInt(tree), d: 1n };
  if (typeof tree === "string" && /^[A-Za-z]$/u.test(tree) && tree !== "i" && tree !== "e") return { a: 1n, b: 0n, d: 1n, variable: tree };
  if (!Array.isArray(tree)) return undefined;
  const [head, ...args] = tree as unknown[];
  if (typeof head !== "string") return undefined;
  if (["Delimiter", "Negate"].includes(head) && args.length === 1) {
    const val = affine(args[0]);
    return val && head === "Negate" ? { ...val, a: -val.a, b: -val.b } : val;
  }
  const op = head === "InvisibleOperator" ? "Multiply" : head;
  if (!["Add", "Multiply", "Divide", "Subtract"].includes(op) || args.length < 2 || (["Divide", "Subtract"].includes(op) && args.length !== 2)) return undefined;
  let left = affine(args[0]);
  for (const arg of args.slice(1)) {
    const right = affine(arg);
    if (!left || !right) return undefined;
    left = combine(left, right, op);
  }
  return left;
}

function boundedTree(tree: unknown, depth = 0, count = { nodes: 0 }): boolean {
  if (depth > MAX_DEPTH || ++count.nodes > MAX_NODES) return false;
  return !Array.isArray(tree) || tree.every(item => boundedTree(item, depth + 1, count));
}

// Only total polynomial expressions reach ordinary CAS comparison. In
// particular simplification must not silently cancel a variable denominator.
function degree(tree: unknown, variables: Set<string>): number {
  // Count constants too, so nested powers of literals cannot explode.
  if (typeof tree === "number" && Number.isSafeInteger(tree)) return 1;
  if (typeof tree === "string" && /^[A-Za-z]$/u.test(tree)) {
    variables.add(tree);
    return 1;
  }
  if (!Array.isArray(tree)) return Infinity;
  const [op, ...args] = tree as unknown[];
  if ((op === "Delimiter" || op === "Negate") && args.length === 1) return degree(args[0], variables);
  if ((op === "Add" || op === "Subtract") && args.length >= 2) return Math.max(...args.map(arg => degree(arg, variables)));
  if ((op === "Multiply" || op === "InvisibleOperator") && args.length >= 2) return args.map(arg => degree(arg, variables)).reduce((a, b) => a + b);
  if (op === "Power" && args.length === 2 && typeof args[1] === "number" && Number.isSafeInteger(args[1]) && args[1] > 0 && args[1] <= 12) return degree(args[0], variables) * args[1];
  if (op === "Divide" && args.length === 2) {
    const d = affine(args[1]);
    if (d && !d.variable && d.b !== 0n) return degree(args[0], variables);
  }
  return Infinity;
}

function compare(engine: ComputeEngine, from: string, to: string, domain?: string): Comparison {
  try {
    const a = engine.parse(from, { form: "raw" });
    const b = engine.parse(to, { form: "raw" });
    if (!a.isValid || !b.isValid) return { status: "malformed", reason: "A line could not be parsed as complete LaTeX math." };
    const left: unknown = a.json, right: unknown = b.json;
    if (!boundedTree(left) || !boundedTree(right)) return { status: "indeterminate", reason: "Transition exceeds the symbolic expression budget." };
    const leftEq = Array.isArray(left) && left[0] === "Equal";
    const rightEq = Array.isArray(right) && right[0] === "Equal";
    if (leftEq || rightEq) {
      if (leftEq && rightEq && left.length === 3 && right.length === 3) {
        const l = affine(["Subtract", left[1], left[2]]);
        const r = affine(["Subtract", right[1], right[2]]);
        if (l?.a && r?.a && l.variable === r.variable) {
          if (l.b * r.a === r.b * l.a) return { status: "equivalent", reason: "The single-variable linear equations have the same exact root." };
          if (!domain?.trim()) return { status: "non_equivalent", reason: "The single-variable linear equations have different roots." };
        }
      }
      return { status: "indeterminate", reason: "This equation transition is outside supported linear solution-set checks." };
    }
    const variables = new Set<string>();
    if (degree(left, variables) > 12 || degree(right, variables) > 12 || variables.size > 2) return { status: "indeterminate", reason: "This expression transition is outside supported polynomial checks." };
    const cas = compareWithCas(from, to, domain);
    if (cas.evidence.includes("cas_assumption_unavailable")) return { status: "indeterminate", cas, reason: "The declared assumptions could not be applied." };
    if (cas.evidence.includes("cas_parse_error")) return { status: "malformed", cas, ...(cas.reason ? { reason: cas.reason } : {}) };
    // On a restricted domain a non-identity need not have a counterexample in the domain.
    return { status: domain?.trim() && cas.status === "non_equivalent" ? "indeterminate" : cas.status, cas, ...(cas.reason ? { reason: cas.reason } : {}) };
  } catch {
    return { status: "indeterminate", reason: "The CAS could not check this transition." };
  }
}

function prepare(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > MAX_LINE) return undefined;
  try {
    const text = normalizeMathText(value, MAX_LINE);
    let depth = 0;
    for (let index = 0; index < text.length; index++) {
      const c = text[index]!;
      if (c === "\\" && /[{}()[\]]/u.test(text[index + 1] ?? "")) { index++; continue; }
      if ("({[".includes(c) && ++depth > MAX_DEPTH) return undefined;
      if (")}]".includes(c) && --depth < 0) return undefined;
    }
    return depth === 0 && text ? text : undefined;
  } catch { return undefined; }
}

function examine(steps: readonly { latex: string }[], domain?: string, expectedFinal?: string): { derivation: DerivationGrade; final?: Comparison } {
  if (!Array.isArray(steps) || steps.length < 2 || steps.length > MAX_LINES || steps.reduce((n, s) => n + (typeof s?.latex === "string" ? s.latex.length : 0), 0) > MAX_TOTAL) {
    return { derivation: { status: "indeterminate", transitions: [], verifiedTransitions: 0, totalTransitions: Array.isArray(steps) ? Math.max(0, steps.length - 1) : 0, partialCredit: 0, reason: "At least two lines within the derivation budget are required." } };
  }
  const lines = steps.map(step => prepare(step?.latex));
  const engine = new ComputeEngine();
  const transitions: DerivationTransition[] = [];
  for (let index = 0; index < lines.length - 1; index++) {
    const from = lines[index], to = lines[index + 1];
    transitions.push({ index, ...(from && to ? compare(engine, from, to, domain) : { status: "malformed" as const, reason: "A line is empty, unsupported, or exceeds the input limit." }) });
  }
  const verifiedTransitions = transitions.filter(item => item.status === "equivalent").length;
  const firstError = transitions.find(item => item.status !== "equivalent");
  const firstNonEquivalent = transitions.find(item => item.status === "non_equivalent");
  const totalTransitions = transitions.length;
  const hasRewrite = lines.some((line, index) => index > 0 && line?.replace(/\s+/gu, "") !== lines[index - 1]?.replace(/\s+/gu, ""));
  const status = !firstError ? (hasRewrite ? "verified" : "indeterminate") : transitions.some(item => item.status === "malformed") ? "invalid" : verifiedTransitions ? "partial" : firstNonEquivalent ? "invalid" : "indeterminate";
  const finalLine = lines.at(-1), target = prepare(expectedFinal);
  return {
    derivation: {
      status, transitions, ...(firstError ? { firstError } : {}), ...(firstNonEquivalent ? { firstNonEquivalent } : {}), verifiedTransitions, totalTransitions,
      partialCredit: verifiedTransitions / totalTransitions,
      ...(!hasRewrite ? { reason: "Repeated lines alone do not demonstrate a derivation." } : {}),
    },
    ...(finalLine && target ? { final: compare(engine, finalLine, target, domain) } : {}),
  };
}

export function gradeDerivationTransitions(steps: readonly { latex: string }[], domain?: string): DerivationGrade {
  return examine(steps, domain).derivation;
}

export function checkDerivation(steps: readonly { latex: string }[], finalLatex: string, expected: string, domain?: string) {
  const lines = steps.at(-1)?.latex === finalLatex ? steps : [...steps, { latex: finalLatex }];
  return examine(lines, domain, expected);
}
