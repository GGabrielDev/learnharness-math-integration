const UNSAFE_PAYLOAD_REGEX = /(?:<script|javascript:|\\html(?:Data|Class)|\\href)/iu;

function stripMathDelimiters(text: string): string {
  let cleaned = text.trim();
  if (cleaned.startsWith("$$") && cleaned.endsWith("$$") && cleaned.length >= 4) {
    cleaned = cleaned.slice(2, -2).trim();
  } else if (cleaned.startsWith("$") && cleaned.endsWith("$") && cleaned.length >= 2) {
    cleaned = cleaned.slice(1, -1).trim();
  } else if (cleaned.startsWith("\\[") && cleaned.endsWith("\\]") && cleaned.length >= 4) {
    cleaned = cleaned.slice(2, -2).trim();
  } else if (cleaned.startsWith("\\(") && cleaned.endsWith("\\)") && cleaned.length >= 4) {
    cleaned = cleaned.slice(2, -2).trim();
  }
  return cleaned;
}

export function normalizeMathText(value: string, maxLength = 100_000): string {
  if (typeof value !== "string" || value.length > maxLength) {
    throw new Error("Formula text exceeds length limit or is unavailable.");
  }
  if (UNSAFE_PAYLOAD_REGEX.test(value)) {
    throw new Error("Formula contains unsupported or unsafe script commands.");
  }

  const DISALLOWED_CONTROL = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u;
  if (DISALLOWED_CONTROL.test(value)) {
    throw new Error("Formula contains disallowed control characters.");
  }
  const unbracketed = stripMathDelimiters(value);

  return unbracketed
    .replace(/\r\n?/gu, "\n")
    .replace(/\\d?frac\b/gu, "\\frac")
    .replace(/\\tfrac\b/gu, "\\frac")
    .replace(/\\left\b|\\right\b/gu, "")
    .replace(/[\u2212]/gu, "-")
    .replace(/[\u00d7]/gu, "\\times")
    .replace(/[\u00a0\t ]+/gu, " ")
    .trim();
}

