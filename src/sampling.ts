import { ComputeEngine } from "@cortex-js/compute-engine";

export type SamplingComparison = {
  status: "equivalent" | "non_equivalent" | "indeterminate";
  evidence: string[];
  seed: number;
  samples: number;
  passed: number;
  failed: number;
  variables: string[];
  witness?: { point: Record<string, number>; given: number; expected: number; tolerance: number };
  reason: string;
};

type Point = Record<string, number>;
type Evaluate = (point: Point) => number;
type Bound = { min?: number; max?: number; exclude: Set<number>; guards: ((n: number) => boolean)[] };
const MAX_INPUT = 512;
const MAX_NODES = 128;
const MAX_DEPTH = 16;
const MAX_SAMPLES = 12;
const MAX_VARIABLES = 3;

function seedOf(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return hash >>> 0;
}

function safePower(base: number, exponent: number): number {
  return Math.abs(exponent) <= 64 && (base !== 0 || exponent > 0) ? base ** exponent : NaN;
}

const unary = new Map<string, (n: number) => number>([
  ["Negate", n => -n], ["Abs", Math.abs], ["Sqrt", Math.sqrt], ["Exp", Math.exp],
  ["Ln", Math.log], ["Sin", Math.sin], ["Cos", Math.cos], ["Tan", Math.tan],
]);

// Interpret only supported nodes. The noncanonical tree preserves division by zero
// and other restrictions that may disappear during algebraic simplification.
function evaluator(root: unknown, variables: Set<string>): Evaluate | undefined {
  let nodes = 0;
  function visit(node: unknown, depth: number): Evaluate | undefined {
    if (++nodes > MAX_NODES || depth > MAX_DEPTH) return undefined;
    if (typeof node === "number" && Number.isFinite(node)) return () => node;
    if (node === "Pi") return () => Math.PI;
    if (node === "ExponentialE") return () => Math.E;
    if (typeof node === "string" && /^[a-z][a-z0-9_]{0,15}$/iu.test(node)) {
      variables.add(node);
      return point => point[node] ?? NaN;
    }
    if (!Array.isArray(node) || typeof node[0] !== "string") return undefined;
    const [op, ...children] = node;
    const fn = unary.get(op);
    if (children.length === 1 && (fn || op === "Delimiter")) {
      const child = visit(children[0], depth + 1);
      if (!child || !fn) return child;
      return point => fn(child(point));
    }
    if (children.length >= 2 && (op === "Add" || op === "Multiply" || op === "InvisibleOperator")) {
      // Restrict implicit multiplication to unambiguous numeric coefficients or
      // grouped factors. Do not interpret an unknown function call as a product.
      if (op === "InvisibleOperator" && children.some((child, i) =>
        i > 0 && typeof children[i - 1] === "string" && Array.isArray(child) && child[0] === "Delimiter")) return undefined;
      const operands = children.map(child => visit(child, depth + 1));
      if (operands.some(child => !child)) return undefined;
      return point => (operands as Evaluate[]).reduce((acc, child) => op === "Add" ? acc + child(point) : acc * child(point), op === "Add" ? 0 : 1);
    }
    if (children.length !== 2 || !["Subtract", "Divide", "Power"].includes(op)) return undefined;
    const left = visit(children[0], depth + 1);
    const right = visit(children[1], depth + 1);
    if (!left || !right) return undefined;
    return point => {
      const a = left(point), b = right(point);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
      if (op === "Subtract") return a - b;
      if (op === "Divide") return b !== 0 ? a / b : NaN;
      return safePower(a, b);
    };
  }
  return visit(root, 0);
}

function domainBounds(domain: string, variables: string[]): Map<string, Bound> | undefined {
  const bounds = new Map(variables.map(v => [v, { exclude: new Set<number>(), guards: [] } as Bound]));
  if (!domain) return bounds;
  if (domain.length > 256) return undefined;
  const conditions = domain.replace(/\\(?:leq?|geq?|neq?)\b|[≤≥≠]/gu, token => {
    if (token.startsWith("\\l") || token === "≤") return "<=";
    if (token.startsWith("\\g") || token === "≥") return ">=";
    return "!=";
  }).split(/[,;]/u);
  if (conditions.length > 12) return undefined;
  for (const condition of conditions) {
    const match = /^\s*([a-z][a-z0-9_]{0,15})\s*(<=|>=|!=|<|>|=)\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*$/iu.exec(condition);
    if (!match) return undefined;
    const [, name, op, literal] = match;
    const bound = bounds.get(name!);
    const limit = Number(literal);
    if (!bound || !Number.isFinite(limit) || Math.abs(limit) > 1e9) return undefined;
    if (op === "=" || op === "<" || op === "<=") bound.max = Math.min(bound.max ?? Infinity, limit);
    if (op === "=" || op === ">" || op === ">=") bound.min = Math.max(bound.min ?? -Infinity, limit);
    if (op === "!=") bound.exclude.add(limit);
    bound.guards.push(n => op === "<" ? n < limit : op === "<=" ? n <= limit : op === ">" ? n > limit : op === ">=" ? n >= limit : op === "!=" ? n !== limit : n === limit);
  }
  return bounds;
}

/** Reproducible numeric diagnostics, never an automatic mathematical verdict. */
export function sampleEquivalent(givenLatex: string, expectedLatex: string, options: {
  seed?: string;
  domain?: string;
  absoluteTolerance?: number;
  relativeTolerance?: number;
  maxSamples?: number;
} = {}): SamplingComparison {
  const domain = options.domain?.trim() ?? "";
  let seed = 0, passed = 0, failed = 0;
  let variables: string[] = [];
  const result = (status: SamplingComparison["status"], evidence: string, reason: string): SamplingComparison =>
    ({ status, evidence: [evidence], seed, samples: passed + failed, passed, failed, variables, reason });
  if (givenLatex.length > MAX_INPUT || expectedLatex.length > MAX_INPUT) {
    return result("indeterminate", "sampling_resource_limit", "Formula exceeds the sampling input limit.");
  }
  seed = seedOf((options.seed ?? `${givenLatex}\n${expectedLatex}\n${domain.slice(0, 256)}`).slice(0, 1500));
  const absTol = options.absoluteTolerance ?? 1e-8;
  const relTol = options.relativeTolerance ?? 1e-8;
  const count = options.maxSamples ?? 8;
  if (![absTol, relTol].every(value => Number.isFinite(value) && value >= 0) || !Number.isInteger(count) || count < 1) {
    return result("indeterminate", "sampling_indeterminate", "Invalid sampling tolerance or sample budget.");
  }
  try {
    const engine = new ComputeEngine();
    const given = engine.parse(givenLatex, { form: "raw" });
    const expected = engine.parse(expectedLatex, { form: "raw" });
    if (!given.isValid || !expected.isValid) return result("indeterminate", "sampling_parse_error", "Could not parse both formulas for sampling.");
    const names = new Set<string>();
    const left = evaluator(given.json, names);
    const right = evaluator(expected.json, names);
    if (!left || !right || names.size === 0 || names.size > MAX_VARIABLES) {
      return result("indeterminate", "sampling_unsupported", "Sampling requires supported real expressions with one to three variables.");
    }
    variables = [...names].sort();
    const bounds = domainBounds(domain, variables);
    if (!bounds) return result("indeterminate", "sampling_domain_unavailable", "Cannot safely apply every declared domain condition for sampling.");
    let state = seed;
    const random = () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return (state + 0.5) / 0x100000000; };
    const target = Math.min(count, MAX_SAMPLES);
    const seen = new Set<string>();
    for (let attempt = 0; attempt < target * 4 && passed < target; attempt++) {
      const point: Point = Object.create(null) as Point;
      for (const [name, bound] of bounds) {
        const low = bound.min ?? (bound.max === undefined ? -9 : bound.max - 18);
        const high = bound.max ?? (bound.min === undefined ? 9 : bound.min + 18);
        const candidate = attempt === 0 && low <= 0 && high >= 0 ? 0 : low + (high - low) * random();
        if (high < low || bound.exclude.has(candidate) || !bound.guards.every(check => check(candidate))) break;
        point[name] = candidate;
      }
      if (Object.keys(point).length !== variables.length) continue;
      const key = JSON.stringify(point);
      if (seen.has(key)) continue;
      seen.add(key);
      const a = left(point), b = right(point);
      const tolerance = Math.max(absTol, relTol * Math.max(Math.abs(a), Math.abs(b)));
      const error = Math.abs(a - b);
      if (![a, b, tolerance, error].every(Number.isFinite)) continue;
      if (error > tolerance) {
        failed++;
        return { ...result("non_equivalent", "sampling_counterexample", "A sample in the declared domain differed beyond tolerance."), witness: { point: { ...point }, given: a, expected: b, tolerance } };
      }
      passed++;
    }
    if (passed >= 2) return result("equivalent", "sampling_consistent", "Evaluable samples agreed within tolerance; this is not proof of equivalence.");
    return result("indeterminate", "sampling_indeterminate", "Too few distinct finite sample points could be evaluated.");
  } catch {
    return result("indeterminate", "sampling_parse_error", "Could not parse or evaluate formulas for sampling.");
  }
}
