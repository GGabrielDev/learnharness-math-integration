export type UnitQuantity = { value: number; dimension: string; factor: number; unit: string };
export type UnitComparison = {
  status: "equivalent" | "mismatch" | "indeterminate";
  reason: string;
  given?: UnitQuantity;
  expected?: UnitQuantity;
  comparison?: { given: number; expected: number; tolerance: number; absoluteError: number; unit: string };
};

type Unit = { factor: number; dimensions: Record<string, number> };
const UNITS = new Map<string, Unit>([
  ["m", { factor: 1, dimensions: { L: 1 } }], ["km", { factor: 1000, dimensions: { L: 1 } }],
  ["cm", { factor: 0.01, dimensions: { L: 1 } }], ["mm", { factor: 0.001, dimensions: { L: 1 } }],
  ["s", { factor: 1, dimensions: { T: 1 } }], ["ms", { factor: 0.001, dimensions: { T: 1 } }],
  ["min", { factor: 60, dimensions: { T: 1 } }], ["h", { factor: 3600, dimensions: { T: 1 } }],
  ["g", { factor: 0.001, dimensions: { M: 1 } }], ["kg", { factor: 1, dimensions: { M: 1 } }],
  ["A", { factor: 1, dimensions: { I: 1 } }], ["K", { factor: 1, dimensions: { K: 1 } }],
  ["mol", { factor: 1, dimensions: { N: 1 } }], ["Hz", { factor: 1, dimensions: { T: -1 } }],
  ["N", { factor: 1, dimensions: { M: 1, L: 1, T: -2 } }],
  ["J", { factor: 1, dimensions: { M: 1, L: 2, T: -2 } }],
  ["W", { factor: 1, dimensions: { M: 1, L: 2, T: -3 } }],
  ["Pa", { factor: 1, dimensions: { M: 1, L: -1, T: -2 } }],
  ["L", { factor: 0.001, dimensions: { L: 3 } }], ["mL", { factor: 0.000001, dimensions: { L: 3 } }],
]);
const ALIASES = new Map([
  ["meter", "m"], ["meters", "m"], ["metre", "m"], ["metres", "m"], ["second", "s"], ["seconds", "s"],
  ["minute", "min"], ["minutes", "min"], ["hour", "h"], ["hours", "h"], ["gram", "g"], ["grams", "g"],
  ["kilogram", "kg"], ["kilograms", "kg"],
]);
const MAX_INPUT = 256;
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/u;
const UNIT_TOKEN = /^[a-zA-Z]+(?:\^-?\d{1,2})?$/u;

function decimal(text: string): number | undefined {
  const raw = DECIMAL.exec(text)?.[0];
  if (!raw || raw !== text) return undefined;
  const [mantissa = "", exponent = "0"] = raw.split(/[eE]/u);
  const digits = mantissa.replace(/\D/gu, "").replace(/^0+/u, "");
  if (digits.length > 15 || Math.abs(Number(exponent)) > 100) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && (value !== 0 || !digits) ? value : undefined;
}

function readUnit(text: string): Omit<UnitQuantity, "value"> | undefined {
  if (text.length > MAX_INPUT) return undefined;
  const input = text.trim()
    .replace(/\\(?:mathrm|text)\{([a-zA-Z]+)\}/gu, "$1")
    .replace(/\\(?:cdot|times)\b|[·⋅×]/gu, "*")
    .replace(/\\[,;:! ]|~/gu, " ")
    .replace(/\^\{(-?\d{1,2})\}/gu, "^$1")
    .trim().replace(/\s*([*/^])\s*/gu, "$1");
  // Deliberately require explicit products; never join whitespace-separated symbols.
  const tokens = input.split(/([*/])/u);
  if (tokens.length > 11 || tokens.length % 2 !== 1 || tokens.filter(t => t === "/").length > 1) return undefined;
  // Flat products or a single divisor only. Mixed denominator products require
  // grouping conventions that this subset intentionally does not implement.
  if (tokens.includes("/") && tokens.indexOf("/") !== tokens.length - 2) return undefined;
  let factor = 1;
  const dimensions = new Map<string, number>();
  const notation: string[] = [];
  for (let i = 0; i < tokens.length; i += 2) {
    const token = tokens[i]!;
    if (!UNIT_TOKEN.test(token)) return undefined;
    const [symbol, power = "1"] = token.split("^");
    const key = ALIASES.get(symbol!) ?? symbol!;
    const unit = UNITS.get(key);
    const exponent = Number(power);
    if (!unit || Math.abs(exponent) > 6 || exponent === 0) return undefined;
    const op = tokens[i - 1];
    const signed = op === "/" ? -exponent : exponent;
    factor *= unit.factor ** signed;
    for (const [name, n] of Object.entries(unit.dimensions)) dimensions.set(name, (dimensions.get(name) ?? 0) + n * signed);
    notation.push(`${op ?? ""}${key}${exponent !== 1 ? `^${exponent}` : ""}`);
  }
  if (!Number.isFinite(factor) || factor <= 0) return undefined;
  const dimension = [...dimensions].filter(([, exponent]) => exponent !== 0).sort()
    .map(([name, exponent]) => `${name}${exponent === 1 ? "" : `^${exponent}`}`).join("*") || "1";
  return { factor, dimension, unit: notation.join("") };
}

/** Parse a bounded signed decimal and a simple, explicitly written unit expression. */
export function parseQuantity(text: string): UnitQuantity | undefined {
  if (text.length > MAX_INPUT) return undefined;
  const input = text.trim();
  const raw = DECIMAL.exec(input)?.[0];
  if (!raw) return undefined;
  const value = decimal(raw);
  const unit = readUnit(input.slice(raw.length));
  return value === undefined || !unit ? undefined : { value, ...unit };
}

export function compareQuantities(given: string, expected: string, options: {
  declaredUnit?: string;
  absoluteTolerance?: number;
  relativeTolerance?: number;
  exact?: boolean;
  allowConversions?: boolean;
} = {}): UnitComparison {
  const review = (reason: string): UnitComparison => ({ status: "indeterminate", reason });
  if (given.length > MAX_INPUT || expected.length > MAX_INPUT) return review("Quantity exceeds the supported input length.");
  const target = options.declaredUnit === undefined ? undefined : readUnit(options.declaredUnit);
  if (options.declaredUnit !== undefined && !target) return review("Declared units are not supported by the quantity checker.");
  const bare = decimal(expected.trim());
  const reference = parseQuantity(expected) ?? (target && bare !== undefined ? { ...target, value: bare } : undefined);
  if (!reference || (target && reference.dimension !== target.dimension)) {
    return review("Reference quantity is unsupported or inconsistent with the declared units.");
  }
  const left = parseQuantity(given);
  if (!left) return target && decimal(given.trim()) !== undefined
    ? { status: "mismatch", expected: reference, reason: "The answer is missing the required units." }
    : review("Learner quantity is outside the supported number and unit grammar.");
  const details = { given: left, expected: reference };
  if (left.dimension !== reference.dimension) return { ...details, status: "mismatch", reason: "Quantities have incompatible dimensions." };
  if ((options.exact || options.allowConversions === false) && left.unit !== (target ?? reference).unit) {
    return { ...details, status: "mismatch", reason: "The answer must use the specified unit notation." };
  }
  const scale = target ?? reference;
  const a = left.value * (left.factor / scale.factor);
  const b = reference.value * (reference.factor / scale.factor);
  const error = Math.abs(a - b);
  const absTol = options.exact ? 0 : options.absoluteTolerance ?? 0;
  const relTol = options.exact ? 0 : options.relativeTolerance ?? 0;
  const magnitude = Math.max(Math.abs(a), Math.abs(b));
  const rounding = options.exact || (left.factor === scale.factor && reference.factor === scale.factor) ? 0 : 4 * Number.EPSILON * magnitude;
  const tolerance = Math.max(absTol, relTol * magnitude, rounding);
  if (![a, b, error, absTol, relTol, tolerance].every(Number.isFinite) || absTol < 0 || relTol < 0 || (a === 0 && left.value !== 0) || (b === 0 && reference.value !== 0)) {
    return review("Quantity conversion or tolerance is outside the supported numeric range.");
  }
  const comparison = { given: a, expected: b, absoluteError: error, tolerance, unit: scale.unit };
  return error <= tolerance
    ? { ...details, comparison, status: "equivalent", reason: "The quantities match after unit conversion." }
    : { ...details, comparison, status: "mismatch", reason: "The quantities differ beyond the allowed tolerance." };
}
