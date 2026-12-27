/** Keyboard-accessible command palette and shared keyboard-navigation helpers. */
export interface MathCommandEntry {
  readonly label: string;
  readonly template: string;
}

/** Keyboard-accessible command palette entries (also rendered as the visual legend). */
export const MATH_COMMAND_ENTRIES: readonly MathCommandEntry[] = [
  { label: "Fraction", template: "\\frac{a}{b}" },
  { label: "Exponent", template: "x^2" },
  { label: "Subscript", template: "x_1" },
  { label: "Square root", template: "\\sqrt{x}" },
  { label: "Greek letter", template: "\\alpha, \\theta" },
  { label: "Functions", template: "\\sin(x), \\log(x)" },
  { label: "Matrix", template: "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}" },
];

/** Insert plain text at the active selection for the fallback textarea editor. */
export function insertTextAt(value: string, start: number, end: number, text: string): { value: string; caret: number } {
  const from = Math.max(0, Math.min(value.length, start));
  const to = Math.max(from, Math.min(value.length, end));
  return { value: value.slice(0, from) + text + value.slice(to), caret: from + text.length };
}

export type ArrowDirection = "left" | "right" | "up" | "down";

export function hasNavigationModifier(event: KeyboardEvent): boolean {
  return event.altKey || event.ctrlKey || event.metaKey;
}

export function arrowDirection(key: string): ArrowDirection | undefined {
  if (key === "ArrowLeft") return "left";
  if (key === "ArrowRight") return "right";
  if (key === "ArrowUp") return "up";
  if (key === "ArrowDown") return "down";
  return undefined;
}

/** Shared eligibility rule for keyboard traversal and palette focus. */
export function isEnabledControl(control: HTMLElement): boolean {
  return !(control as HTMLButtonElement).disabled &&
    !control.hasAttribute("disabled") &&
    control.getAttribute("aria-disabled") !== "true";
}

/** Move focus through a set of enabled controls with arrows and Home/End. */
export function handleRovingFocusKey(
  doc: Document,
  event: KeyboardEvent,
  controls: readonly HTMLElement[],
): boolean {
  if (hasNavigationModifier(event)) return false;
  const enabled = controls.filter(isEnabledControl);
  const current = enabled.indexOf(doc.activeElement as HTMLElement);
  if (current < 0) return false;
  const direction = arrowDirection(event.key);
  let next = -1;
  if (direction === "down" || direction === "right") next = (current + 1) % enabled.length;
  else if (direction === "up" || direction === "left") next = (current - 1 + enabled.length) % enabled.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = enabled.length - 1;
  if (next < 0) return false;
  event.preventDefault();
  event.stopPropagation();
  enabled[next]?.focus();
  return true;
}

export function addButton(doc: Document, label: string, className: string): HTMLButtonElement {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  return button;
}

/** Build the Guide palette with real buttons and arrow/Home/End navigation. */
export function appendLegend(
  doc: Document,
  root: HTMLElement,
  id: string,
  onInsert: (template: string) => void,
): { legend: HTMLElement; buttons: HTMLButtonElement[] } {
  const legend = doc.createElement("div");
  legend.className = "lh-math-editor__legend";
  legend.id = `${id}-guide`;
  legend.hidden = true;
  legend.setAttribute("role", "group");
  const title = doc.createElement("strong");
  title.id = `${id}-guide-title`;
  title.textContent = "Math input quick reference";
  legend.setAttribute("aria-labelledby", title.id);
  const list = doc.createElement("ul");
  const buttons: HTMLButtonElement[] = [];
  for (const { label, template } of MATH_COMMAND_ENTRIES) {
    const item = doc.createElement("li");
    const button = addButton(doc, `${label}: ${template}`, "lh-math-editor__legend-command");
    button.setAttribute("aria-label", `Insert ${label}: ${template}`);
    button.title = `Insert ${label} template`;
    button.dataset.mathCommand = label;
    button.addEventListener("click", () => onInsert(template));
    item.append(button);
    list.append(item);
    buttons.push(button);
  }
  legend.append(title, list);
  legend.addEventListener("keydown", event => {
    handleRovingFocusKey(doc, event, buttons);
  });
  root.append(legend);
  return { legend, buttons };
}
