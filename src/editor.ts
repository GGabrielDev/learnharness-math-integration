import type { MathfieldElement } from "mathlive";
import type {
  PluginQuestionAnswerState,
  PluginQuestionEditorHandle,
  PluginQuestionEditorProps,
  PluginQuestionMountContext,
} from "learnharness-plugin-api";
import { isReady, MAX_STEPS_COUNT, type FormulaStep, type MathFormulaAnswer, type MathFormulaPayload } from "./contract.ts";
import type { MathGradeResult } from "./grader.ts";

export type MathKeyboardLayout = "inline" | "bottom" | "side" | "floating";
export type MathEditorOptions = {
  useMathLive?: boolean;
  keyboardLayout?: MathKeyboardLayout;
  showLegendInitially?: boolean;
};

let derivationEnterCreatesStep = false;
export function setDerivationEnterCreatesStep(value: boolean): void { derivationEnterCreatesStep = value; }
export function getDerivationEnterCreatesStep(): boolean { return derivationEnterCreatesStep; }

export const DEFAULT_MATH_EDITOR_OPTIONS: Required<MathEditorOptions> = {
  useMathLive: true,
  keyboardLayout: "bottom",
  showLegendInitially: false,
};

const MAX_PROMPT_TEXT = 4_000;
const FONT_FAILURE_CLASS = "ML__fonts-did-not-load"; // MathLive 0.111.4 reports bundled font failures here.
let nextEditorId = 0;
let mathLivePromise: Promise<typeof MathfieldElement | undefined> | undefined;

export function normalizeMathKeyboardLayout(value: unknown): MathKeyboardLayout {
  return value === "inline" || value === "side" || value === "floating" ? value : "bottom";
}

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

export function answerFromState(state: PluginQuestionAnswerState): MathFormulaAnswer | null {
  if (state.status === "empty") return null;
  const val = state.value;
  if (!val || typeof val !== "object" || Array.isArray(val)) return null;
  const rec = val as Record<string, unknown>;
  if (typeof rec.latex !== "string" || (rec.mode !== "formula" && rec.mode !== "derivation")) return null;
  const steps = Array.isArray(rec.steps)
    ? rec.steps.filter((step): step is FormulaStep => !!step && typeof step === "object" && typeof (step as Record<string, unknown>).latex === "string")
    : undefined;
  return { mode: rec.mode, latex: rec.latex, confidence: typeof rec.confidence === "number" && Number.isFinite(rec.confidence) ? Math.max(0, Math.min(100, rec.confidence)) : 50, ...(steps?.length ? { steps } : {}) };
}

export const CONFIDENCE_STOPS = [0, 30, 50, 70, 90, 100] as const;
export const CONFIDENCE_COLORS = ["#ef4444", "#f97316", "#eab308", "#84cc16", "#22c55e", "#10b981"] as const;
export const DEFAULT_CONFIDENCE_INDEX = 2;

export function confidenceRailPaint(value: number, color: string): Pick<CSSStyleDeclaration, "backgroundColor" | "backgroundImage" | "backgroundSize" | "backgroundPosition" | "backgroundRepeat"> {
  const tick = "color-mix(in oklab, currentColor 35%, transparent)";
  return {
    backgroundColor: "var(--lh-math-background, transparent)",
    backgroundImage: [`linear-gradient(90deg, ${color} 0%, ${color} ${value}%, transparent ${value}%, transparent 100%)`, ...[30, 50, 70, 90].map(() => `linear-gradient(90deg, ${tick}, ${tick})`)].join(", "),
    backgroundSize: ["100% 100%", "1px 100%", "1px 100%", "1px 100%", "1px 100%"].join(", "),
    backgroundPosition: ["0 0", "30% 0", "50% 0", "70% 0", "90% 0"].join(", "),
    backgroundRepeat: "no-repeat",
  };
}

export function serializeMathAnswer(mode: MathFormulaAnswer["mode"], latex: string, steps: readonly string[] = [], confidence: number = CONFIDENCE_STOPS[DEFAULT_CONFIDENCE_INDEX]): MathFormulaAnswer {
  const structured = mode === "derivation"
    ? steps.map(latexValue => ({ latex: latexValue })).filter(step => /\S/u.test(step.latex))
    : [];
  return { mode, latex, confidence: Math.max(0, Math.min(100, Math.round(confidence))), ...(structured.length ? { steps: structured } : {}) };
}

function setMathLiveAssets(MathfieldCtor: typeof MathfieldElement): void {
  // Assets are copied beside the bundled entry by scripts/build.mjs. Using
  // import.meta.url also works for the Electron file:// origin and avoids CDNs.
  MathfieldCtor.fontsDirectory = new URL("./assets/mathlive/fonts/", import.meta.url).toString();
  MathfieldCtor.soundsDirectory = null;
}

function loadMathLive(): Promise<typeof MathfieldElement | undefined> {
  if (typeof window === "undefined" || typeof customElements === "undefined") return Promise.resolve(undefined);
  return mathLivePromise ??= import("mathlive").then(module => {
    const ctor = module.MathfieldElement;
    if (customElements.get("math-field") !== ctor) return undefined;
    setMathLiveAssets(ctor);
    return ctor;
  }).catch(() => undefined);
}

type FormulaInput = {
  element: HTMLDivElement;
  hasMathLive: boolean;
  setLabel(label: string): void;
  setPlain(plain: boolean): void;
  getValue(): string;
  setValue(value: string): void;
  isComposing(): boolean;
  setActive(active: boolean): void;
  focus(): void;
  insert(text: string): boolean;
  onInput(listener: () => void): void;
  dispose(): void;
};

/** Exported for DOM-level editor tests; not part of the plugin API. */
export function createFormulaInput(doc: Document, initial: string, placeholder: string, ctor?: typeof MathfieldElement): FormulaInput {
  const element = doc.createElement("div");
  element.className = "lh-math-editor__field";
  const area = doc.createElement("textarea");
  area.className = "lh-math-editor__textarea";
  area.rows = 2;
  area.placeholder = placeholder;
  let field: MathfieldElement | undefined;
  try {
    if (ctor) {
      field = new ctor();
      field.className = "lh-math-editor__mathfield";
      field.mathVirtualKeyboardPolicy = "manual";
      field.smartFence = true;
      field.smartSuperscript = true;
    }
  } catch { field = undefined; }
  let value = initial;
  let plain = !field;
  let active = false;
  const target = () => !plain && field ? field : area;
  const sync = () => {
    area.hidden = !plain;
    area.disabled = !active;
    if (plain && area.value !== value) area.value = value;
    if (field) {
      field.hidden = plain;
      field.disabled = !active;
      if (!plain && field.value !== value) field.setValue(value, { silenceNotifications: true });
    }
  };
  const listeners = new Set<() => void>();
  let composing = false;
  const notify = () => listeners.forEach(listener => listener());
  const handleCompositionStart = (event: Event) => {
    if (!active || event.currentTarget !== target() || composing) return;
    composing = true;
    // Publish the last committed value as unready while the IME owns editing.
    notify();
  };
  const handleCompositionEnd = (event: Event) => {
    if (!active || event.currentTarget !== target()) return;
    composing = false;
    value = target().value;
    notify();
  };
  const handleInput = (event: Event) => {
    if (!active || event.currentTarget !== target()) return;
    if ((event as InputEvent).isComposing) { handleCompositionStart(event); return; }
    if (composing) return;
    value = target().value;
    notify();
  };
  area.addEventListener("compositionstart", handleCompositionStart);
  area.addEventListener("compositionend", handleCompositionEnd);
  area.addEventListener("input", handleInput);
  field?.addEventListener("compositionstart", handleCompositionStart);
  field?.addEventListener("compositionend", handleCompositionEnd);
  field?.addEventListener("input", handleInput);
  element.append(area);
  if (field) element.append(field);
  sync();
  return {
    element,
    hasMathLive: !!field,
    setLabel: label => { area.setAttribute("aria-label", label); field?.setAttribute("aria-label", label); },
    setPlain: next => {
      if (plain !== (next || !field)) { composing = false; plain = next || !field; sync(); }
    },
    getValue: () => value,
    setValue: next => { if (value !== next) { value = next; sync(); } },
    isComposing: () => composing,
    setActive: next => {
      if (active !== next) { active = next; if (!active) composing = false; sync(); }
    },
    focus: () => target().focus(),
    insert: text => {
      if (!active) return false;
      if (!plain && field) {
        try {
          field.focus();
          const inserted = field.insert(text, { focus: true, feedback: false, scrollIntoView: true });
          if (!inserted) return false;
          value = field.value;
          notify();
          return true;
        } catch { return false; }
      }
      const start = typeof area.selectionStart === "number" ? area.selectionStart : value.length;
      const end = typeof area.selectionEnd === "number" ? area.selectionEnd : start;
      const next = insertTextAt(value, start, end, text);
      value = next.value;
      area.value = value;
      area.focus();
      try { area.setSelectionRange(next.caret, next.caret); } catch { /* selection API is optional in test DOMs */ }
      notify();
      return true;
    },
    onInput: listener => { listeners.add(listener); },
    dispose: () => {
      area.removeEventListener("compositionstart", handleCompositionStart);
      area.removeEventListener("compositionend", handleCompositionEnd);
      area.removeEventListener("input", handleInput);
      field?.removeEventListener("compositionstart", handleCompositionStart);
      field?.removeEventListener("compositionend", handleCompositionEnd);
      field?.removeEventListener("input", handleInput);
      listeners.clear();
      element.remove();
    },
  };
}

function addButton(doc: Document, label: string, className: string): HTMLButtonElement {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  return button;
}

type ArrowDirection = "left" | "right" | "up" | "down";

function hasNavigationModifier(event: KeyboardEvent): boolean {
  return event.altKey || event.ctrlKey || event.metaKey;
}

function arrowDirection(key: string): ArrowDirection | undefined {
  if (key === "ArrowLeft") return "left";
  if (key === "ArrowRight") return "right";
  if (key === "ArrowUp") return "up";
  if (key === "ArrowDown") return "down";
  return undefined;
}

function appendLegend(doc: Document, root: HTMLElement, id: string, onInsert: (template: string) => void): { legend: HTMLElement; buttons: HTMLButtonElement[] } {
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
    if (hasNavigationModifier(event)) return;
    const enabled = buttons.filter(button => !button.disabled);
    const current = enabled.indexOf(doc.activeElement as HTMLButtonElement);
    if (current < 0) return;
    const direction = arrowDirection(event.key);
    let next = -1;
    if (direction === "down" || direction === "right") next = (current + 1) % enabled.length;
    else if (direction === "up" || direction === "left") next = (current - 1 + enabled.length) % enabled.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = enabled.length - 1;
    if (next < 0) return;
    event.preventDefault();
    event.stopPropagation();
    enabled[next]?.focus();
  });
  root.append(legend);
  return { legend, buttons };
}

/** MathLive-first editor with a safe textarea fallback and plugin-owned keyboard UI. */
export async function mountAnswerEditor(container: HTMLElement, context: PluginQuestionEditorProps<MathFormulaPayload>, options: MathEditorOptions = {}): Promise<PluginQuestionEditorHandle> {
  const doc = container.ownerDocument;
  const id = `lh-math-editor-${++nextEditorId}`;
  const settings = { ...DEFAULT_MATH_EDITOR_OPTIONS, ...options, keyboardLayout: normalizeMathKeyboardLayout(options.keyboardLayout ?? DEFAULT_MATH_EDITOR_OPTIONS.keyboardLayout) };
  const mathfieldCtor = settings.useMathLive ? await loadMathLive() : undefined;
  const shell = doc.createElement("div");
  shell.className = "lh-math-editor-shell";
  const root = doc.createElement("div");
  root.className = "lh-math-editor";
  shell.append(root);
  root.dataset.keyboardLayout = settings.keyboardLayout;
  const mode = context.input.payload?.mode ?? "formula";
  const currentAnswer = answerFromState(context.answer);
  let disposed = false;
  let activeState = context.active;
  const initialConfidenceIndex = CONFIDENCE_STOPS.findIndex(value => value === (currentAnswer?.confidence ?? 50));
  let confidenceIndex = initialConfidenceIndex >= 0 ? initialConfidenceIndex : DEFAULT_CONFIDENCE_INDEX;
  let plain = !mathfieldCtor;
  root.dataset.editorMode = plain ? "plain" : "mathlive";
  const fallbackNotice = doc.createElement("div");
  fallbackNotice.className = "lh-math-editor__fallback-notice";
  fallbackNotice.setAttribute("role", "status");
  fallbackNotice.hidden = true;
  const keyboard = mathfieldCtor ? doc.defaultView?.mathVirtualKeyboard : undefined;
  let previousContainer: HTMLElement | null = null;
  let ownsKeyboard = false;
  let keyboardGeometryCleanup: (() => void) | undefined;
  let floatingDragCleanup: (() => void) | undefined;
  let floatingPosition = { left: 24, top: 120 };
  let legendVisible = settings.showLegendInitially;

  const main = doc.createElement("div");
  main.className = "lh-math-editor__main";
  const toolbar = doc.createElement("div");
  toolbar.className = "lh-math-editor__toolbar";
  const keyboardToggle = addButton(doc, "Keyboard", "lh-math-editor__toolbar-button");
  const legendToggle = addButton(doc, "Guide", "lh-math-editor__toolbar-button");
  const plainToggle = addButton(doc, "Plain LaTeX", "lh-math-editor__toolbar-button");
  keyboardToggle.setAttribute("aria-controls", `${id}-keyboard`);
  keyboardToggle.setAttribute("aria-expanded", "false");
  keyboardToggle.title = "Show or hide the on-screen math keyboard";
  legendToggle.setAttribute("aria-controls", `${id}-guide`);
  legendToggle.setAttribute("aria-expanded", String(legendVisible));
  plainToggle.title = "Toggle the plain LaTeX textarea fallback";
  const layoutLabel = doc.createElement("label");
  layoutLabel.className = "lh-math-editor__layout-label";
  layoutLabel.textContent = "Keyboard placement";
  const layoutSelect = doc.createElement("select");
  layoutSelect.className = "lh-math-editor__layout-select";
  for (const [value, label] of [["bottom", "Below"], ["side", "Side"], ["floating", "Floating"], ["inline", "Inline"]] as const) {
    const option = doc.createElement("option");
    option.value = value;
    option.textContent = label;
    option.selected = value === settings.keyboardLayout;
    layoutSelect.append(option);
  }
  layoutSelect.setAttribute("aria-label", "Keyboard placement");
  layoutSelect.setAttribute("aria-controls", `${id}-keyboard`);
  layoutLabel.append(layoutSelect);
  toolbar.append(keyboardToggle, layoutLabel, legendToggle, plainToggle);

  const label = doc.createElement("div");
  label.className = "lh-math-editor__label";
  label.textContent = mode === "derivation" && context.input.payload?.grading?.allowFinalStepAsResult !== false
    ? "Final expression (optional if last step is final)"
    : mode === "derivation" ? "Final expression" : "Mathematical formula";
  const finalInput = createFormulaInput(doc, currentAnswer?.latex ?? "", mode === "derivation" ? "Final result, or leave blank to use the last step" : "Enter a formula, e.g. x^2 - 4", mathfieldCtor);
  finalInput.setLabel(label.textContent);
  if (!finalInput.hasMathLive) plain = true;
  root.dataset.editorMode = plain ? "plain" : "mathlive";
  const inputs = () => [finalInput, ...stepInputs];
  let lastInput = finalInput;
  const trackFocus = (input: FormulaInput) => input.element.addEventListener("focusin", () => { lastInput = input; });
  trackFocus(finalInput);
  const activeInput = () => inputs().includes(lastInput) ? lastInput : finalInput;

  const stepsLabel = doc.createElement("div");
  stepsLabel.className = "lh-math-editor__label";
  stepsLabel.id = `${id}-steps-label`;
  stepsLabel.textContent = "Derivation steps (in order):";
  const stepsRoot = doc.createElement("div");
  stepsRoot.className = "lh-math-editor__steps";
  stepsRoot.setAttribute("role", "list");
  stepsRoot.setAttribute("aria-labelledby", stepsLabel.id);
  const addStep = addButton(doc, "Add step", "lh-math-editor__add-step");
  addStep.setAttribute("aria-controls", `${id}-steps`);
  stepsRoot.id = `${id}-steps`;
  const stepInputs: FormulaInput[] = [];
  const stepRows: HTMLElement[] = [];
  const keyboardHost = doc.createElement("div");
  keyboardHost.className = "lh-math-editor__keyboard-host";
  keyboardHost.id = `${id}-keyboard`;
  keyboardHost.hidden = true;
  keyboardHost.setAttribute("role", "group");
  keyboardHost.setAttribute("aria-label", "On-screen math keyboard");
  const confidenceRow = doc.createElement("div");
  confidenceRow.className = "lh-math-editor__confidence-row";
  confidenceRow.setAttribute("data-confidence-row", "");
  const confidenceLabel = doc.createElement("span");
  confidenceLabel.className = "lh-math-editor__confidence-label";
  confidenceLabel.textContent = "Confidence";
  const confidenceTrack = doc.createElement("div");
  confidenceTrack.className = "lh-math-editor__confidence-track";
  const confidenceRail = doc.createElement("div");
  confidenceRail.className = "lh-math-editor__confidence-rail";
  confidenceRail.setAttribute("aria-hidden", "true");
  const confidenceInput = doc.createElement("input");
  confidenceInput.type = "range";
  confidenceInput.min = "0";
  confidenceInput.max = "100";
  confidenceInput.step = "1";
  confidenceInput.className = "lh-math-editor__confidence-slider";
  confidenceInput.setAttribute("aria-label", "Confidence — the probability your formula answer is correct");
  const confidenceValue = doc.createElement("span");
  confidenceValue.className = "lh-math-editor__confidence-value";
  const syncConfidence = () => {
    const value = CONFIDENCE_STOPS[confidenceIndex] ?? 50;
    confidenceInput.value = String(value);
    confidenceValue.textContent = `${value}%`;
    confidenceInput.setAttribute("aria-valuetext", `${value} percent`);
    confidenceRail.style.setProperty("--lh-confidence", `${value}%`);
    const color = CONFIDENCE_COLORS[confidenceIndex] ?? CONFIDENCE_COLORS[DEFAULT_CONFIDENCE_INDEX];
    Object.assign(confidenceRail.style, confidenceRailPaint(value, color));
    confidenceInput.style.setProperty("--lh-confidence-color", color);
  };
  confidenceInput.addEventListener("input", () => {
    const requested = Number(confidenceInput.value);
    confidenceIndex = CONFIDENCE_STOPS.reduce((best, stop, index) => Math.abs(stop - requested) < Math.abs(CONFIDENCE_STOPS[best]! - requested) ? index : best, DEFAULT_CONFIDENCE_INDEX);
    syncConfidence();
    publish();
  });
  confidenceTrack.append(confidenceRail, confidenceInput);
  confidenceRow.append(confidenceLabel, confidenceTrack, confidenceValue);
  syncConfidence();

  const { legend, buttons: legendButtons } = appendLegend(doc, root, id, template => insertCommand(template));
  legend.hidden = !legendVisible;

  function insertCommand(template: string): void {
    if (disposed || !activeState) return;
    const target = activeInput();
    if (target.insert(template)) {
      target.focus();
      publish();
    }
  }
  function setLegendVisible(visible: boolean, focusFirst = false): void {
    legendVisible = visible;
    legend.hidden = !visible;
    legendToggle.setAttribute("aria-expanded", String(visible));
    if (visible && focusFirst) {
      legendButtons.find(button => !button.disabled)?.focus();
      return;
    }
    if (!visible) {
      const active = doc.activeElement;
      if (activeState && active && legend.contains(active) && !legendToggle.disabled) legendToggle.focus();
    }
  }

  const allowFinalStepAsResult = mode === "derivation" && context.input.payload?.grading?.allowFinalStepAsResult !== false;
  const readAnswer = () => {
    const stepValues = stepInputs.map(input => input.getValue());
    const finalLatex = finalInput.getValue() || (allowFinalStepAsResult ? stepValues.at(-1) ?? "" : "");
    return serializeMathAnswer(mode, finalLatex, stepValues, CONFIDENCE_STOPS[confidenceIndex] ?? 50);
  };
  const publish = () => {
    if (disposed || !activeState || context.signal.aborted) return;
    const answer = readAnswer();
    const hasPlaceholder = [answer.latex, ...(answer.steps ?? []).map(step => step.latex)].some(value => /\\placeholder\b/u.test(value));
    const ready = !inputs().some(input => input.isComposing()) && isReady(answer) && !hasPlaceholder;
    context.onChange({ status: ready ? "ready" : "unready", value: answer });
  };

  const renumberSteps = () => stepRows.forEach((row, index) => {
    row.querySelector<HTMLElement>(".lh-math-editor__step-number")!.textContent = `Step ${index + 1}`;
    stepInputs[index]?.setLabel(`Derivation step ${index + 1}`);
    row.querySelector<HTMLButtonElement>("button")!.textContent = `Remove step ${index + 1}`;
  });
  const addStepRow = (initial = "") => {
    const row = doc.createElement("div");
    row.className = "lh-math-editor__step-row";
    row.setAttribute("role", "listitem");
    const number = doc.createElement("span");
    number.className = "lh-math-editor__step-number";
    const input = createFormulaInput(doc, initial, `Step ${stepInputs.length + 1}`, mathfieldCtor);
    input.setPlain(plain);
    input.setActive(activeState);
    const remove = addButton(doc, "Remove", "lh-math-editor__remove-step");
    remove.disabled = !activeState;
    trackFocus(input);
    input.onInput(publish);
    input.element.addEventListener("keydown", (event) => {
      if (!derivationEnterCreatesStep || mode !== "derivation" || event.key !== "Enter" || event.shiftKey || event.isComposing || input.isComposing()) return;
      if (stepInputs.length >= MAX_STEPS_COUNT) return;
      event.preventDefault();
      event.stopPropagation();
      addStepRow();
      updateControls();
      stepInputs.at(-1)?.focus();
      publish();
    });
    remove.addEventListener("click", () => {
      const index = stepInputs.indexOf(input);
      if (!activeState || index < 0) return;
      stepInputs.splice(index, 1);
      stepRows.splice(index, 1);
      input.dispose();
      row.remove();
      renumberSteps();
      updateControls();
      (stepInputs[index] ?? stepInputs.at(-1) ?? finalInput).focus();
      publish();
    });
    stepInputs.push(input);
    stepRows.push(row);
    row.append(number, input.element, remove);
    stepsRoot.append(row);
    renumberSteps();
  };

  function updateInputStatus() {
    const unavailable = !finalInput.hasMathLive;
    const fontsFailed = !plain && doc.body?.classList.contains(FONT_FAILURE_CLASS);
    const stepFallback = !plain && stepInputs.some(input => !input.hasMathLive);
    const message = unavailable
      ? settings.useMathLive ? "Visual math input is unavailable. Enter your answer as plain LaTeX." : "Plain LaTeX input is active."
      : fontsFailed ? "Visual math fonts did not load. Switch to Plain LaTeX if symbols are hard to read."
      : stepFallback ? "Visual math input is unavailable for one or more steps. Enter those steps as plain LaTeX."
      : "";
    if (fallbackNotice.textContent !== message) fallbackNotice.textContent = message;
    fallbackNotice.hidden = !message;
  }
  function updateControls() {
    keyboardToggle.hidden = plain || !keyboard;
    layoutLabel.hidden = keyboardToggle.hidden;
    plainToggle.hidden = !finalInput.hasMathLive;
    plainToggle.setAttribute("aria-pressed", String(plain && finalInput.hasMathLive));
    updateInputStatus();
    addStep.disabled = !activeState || stepInputs.length >= MAX_STEPS_COUNT;
    for (const control of [keyboardToggle, layoutSelect, legendToggle, plainToggle, confidenceInput, ...stepsRoot.querySelectorAll("button")]) {
      control.disabled = !activeState;
    }
    for (const button of legendButtons) button.disabled = !activeState;
    keyboardToggle.setAttribute("aria-expanded", String(!!(ownsKeyboard && keyboard?.visible)));
  }
  function clampFloatingKeyboard() {
    if (disposed || root.dataset.keyboardLayout !== "floating" || keyboardHost.hidden || !keyboardHost.isConnected) return;
    const view = doc.defaultView;
    if (!view) return;
    const width = keyboardHost.getBoundingClientRect().width || 420;
    const height = keyboardHost.getBoundingClientRect().height || 220;
    const maxLeft = Math.max(8, view.innerWidth - width - 8);
    const maxTop = Math.max(8, view.innerHeight - height - 8);
    floatingPosition.left = Math.max(8, Math.min(maxLeft, floatingPosition.left));
    floatingPosition.top = Math.max(8, Math.min(maxTop, floatingPosition.top));
    Object.assign(keyboardHost.style, { position: "fixed", left: `${Math.round(floatingPosition.left)}px`, top: `${Math.round(floatingPosition.top)}px`, width: `${Math.min(480, Math.max(260, width))}px`, maxWidth: "min(90vw, 480px)", zIndex: "70" });
  }
  function setupFloatingDrag() {
    floatingDragCleanup?.();
    if (root.dataset.keyboardLayout !== "floating") return;
    const view = doc.defaultView;
    if (!view) return;
    const handle = keyboardHost.querySelector<HTMLElement>("[data-math-floating-handle]");
    if (!handle) return;
    let dragging = false, startX = 0, startY = 0, originLeft = 0, originTop = 0;
    const move = (event: PointerEvent) => { if (!dragging) return; floatingPosition.left = originLeft + event.clientX - startX; floatingPosition.top = originTop + event.clientY - startY; clampFloatingKeyboard(); };
    const up = () => { dragging = false; handle.releasePointerCapture?.(0); };
    const down = (event: PointerEvent) => { if (event.button !== 0) return; dragging = true; startX = event.clientX; startY = event.clientY; originLeft = floatingPosition.left; originTop = floatingPosition.top; handle.setPointerCapture?.(event.pointerId); event.preventDefault(); };
    handle.addEventListener("pointerdown", down); view.addEventListener("pointermove", move); view.addEventListener("pointerup", up); view.addEventListener("resize", clampFloatingKeyboard); view.addEventListener("scroll", clampFloatingKeyboard, true);
    floatingDragCleanup = () => { handle.removeEventListener("pointerdown", down); view.removeEventListener("pointermove", move); view.removeEventListener("pointerup", up); view.removeEventListener("resize", clampFloatingKeyboard); view.removeEventListener("scroll", clampFloatingKeyboard, true); };
    clampFloatingKeyboard();
  }
  function placeFloatingKeyboard() {
    if (root.dataset.keyboardLayout !== "floating") return;
    doc.body.append(keyboardHost);
    keyboardHost.classList.add("lh-math-keyboard-host--floating");
    if (!keyboardHost.querySelector("[data-math-floating-handle]")) {
      const handle = doc.createElement("div");
      handle.dataset.mathFloatingHandle = "";
      handle.className = "lh-math-floating-handle";
      handle.textContent = "Drag keyboard";
      handle.tabIndex = 0;
      handle.setAttribute("role", "group");
      handle.setAttribute("aria-label", "Move floating math keyboard");
      handle.title = "Use arrow keys to move the floating keyboard; Tab returns to the expression field";
      handle.addEventListener("keydown", event => {
        if (disposed || hasNavigationModifier(event)) return;
        if (event.key === "Escape") {
          if (event.stopPropagation) event.stopPropagation();
          event.preventDefault();
          closeKeyboard();
          return;
        }
        if (event.key === "Tab" && !event.shiftKey) {
          event.preventDefault();
          event.stopPropagation();
          finalInput.focus();
          return;
        }
        const direction = arrowDirection(event.key);
        if (!direction) return;
        const step = event.shiftKey ? 48 : 16;
        if (direction === "left") floatingPosition.left -= step;
        else if (direction === "right") floatingPosition.left += step;
        else if (direction === "up") floatingPosition.top -= step;
        else floatingPosition.top += step;
        event.preventDefault();
        event.stopPropagation();
        clampFloatingKeyboard();
      });
      keyboardHost.prepend(handle);
    }
    setupFloatingDrag();
  }
  function positionSideKeyboard() {
    if (disposed || root.dataset.keyboardLayout !== "side" || keyboardHost.hidden || !keyboardHost.isConnected) return;
    const view = doc.defaultView;
    if (!view) return;
    const rect = root.getBoundingClientRect();
    const viewportWidth = Math.max(doc.documentElement.clientWidth, view.innerWidth);
    const leftSpace = Math.max(0, rect.left - 12);
    const rightSpace = Math.max(0, viewportWidth - rect.right - 12);
    const onRight = rightSpace >= leftSpace;
    const available = onRight ? rightSpace : leftSpace;
    if (available < 240) {
      layoutSelect.value = "bottom";
      root.dataset.keyboardLayout = "bottom";
      keyboardHost.classList.remove("lh-math-keyboard-host--portal");
      keyboardHost.style.cssText = "";
      root.append(keyboardHost);
      return;
    }
    const width = Math.min(420, available);
    const top = Math.max(12, Math.min(rect.top, view.innerHeight - 180));
    const left = onRight ? Math.min(viewportWidth - width - 8, rect.right + 12) : Math.max(8, rect.left - width - 12);
    Object.assign(keyboardHost.style, { position: "fixed", left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, width: `${Math.round(width)}px`, maxWidth: `${Math.round(width)}px`, zIndex: "60" });
  }
  function watchSideKeyboardGeometry() {
    keyboardGeometryCleanup?.();
    const view = doc.defaultView;
    if (!view) return;
    const update = () => { view.requestAnimationFrame(positionSideKeyboard); };
    view.addEventListener("resize", update);
    view.addEventListener("scroll", update, true);
    keyboardGeometryCleanup = () => { view.removeEventListener("resize", update); view.removeEventListener("scroll", update, true); };
    update();
  }
  function focusLastInput() {
    if (disposed || !activeState) return;
    activeInput().focus();
  }
  function syncKeyboard() {
    const hadKeyboardFocus = !!doc.activeElement && keyboardHost.contains(doc.activeElement);
    const visible = ownsKeyboard && keyboard?.container === keyboardHost && keyboard.visible;
    keyboardHost.hidden = !visible;
    keyboardToggle.setAttribute("aria-pressed", String(!!visible));
    keyboardToggle.setAttribute("aria-expanded", String(!!visible));
    root.toggleAttribute("data-keyboard-open", !!visible);
    if (visible && root.dataset.keyboardLayout === "side") positionSideKeyboard();
    if (visible && root.dataset.keyboardLayout === "floating") { placeFloatingKeyboard(); clampFloatingKeyboard(); }
    if (!visible && hadKeyboardFocus) focusLastInput();
  }
  function closeKeyboard() {
    if (keyboard && ownsKeyboard && keyboard.container === keyboardHost) {
      keyboard.hide({ animate: false });
      keyboard.container = previousContainer;
    }
    ownsKeyboard = false;
    syncKeyboard();
  }
  function placeKeyboard() {
    const layout = normalizeMathKeyboardLayout(layoutSelect.value);
    root.dataset.keyboardLayout = layout;
    floatingDragCleanup?.(); floatingDragCleanup = undefined;
    keyboardGeometryCleanup?.();
    keyboardHost.classList.remove("lh-math-keyboard-host--portal", "lh-math-keyboard-host--floating");
    keyboardHost.style.cssText = "";
    if (layout !== "floating") keyboardHost.querySelector("[data-math-floating-handle]")?.remove();
    if (layout === "side") {
      // The host question shell clips its body. Move only the keyboard mount
      // to the document body; the portal is positioned from this editor's
      // geometry and never changes host routing/sidebar ownership.
      doc.body.append(keyboardHost);
      keyboardHost.classList.add("lh-math-keyboard-host--portal");
      watchSideKeyboardGeometry();
    } else if (layout === "floating") {
      placeFloatingKeyboard();
    } else {
      if (layout === "inline") finalInput.element.after(keyboardHost);
      else root.append(keyboardHost);
    }
    syncKeyboard();
  }
  function editorTabStops(): HTMLElement[] {
    const enabled = (element: HTMLElement) =>
      !(element as HTMLButtonElement).disabled && !element.hasAttribute("disabled") && element.getAttribute("aria-disabled") !== "true";
    const stops = [...root.querySelectorAll<HTMLElement>("textarea, math-field, input:not([type=\"hidden\"]), button, select")]
      .filter(element => !element.closest("[hidden], .lh-math-editor__keyboard-host") && enabled(element));
    const handle = keyboardHost.querySelector<HTMLElement>("[data-math-floating-handle]");
    if (handle && root.dataset.keyboardLayout === "floating" && !keyboardHost.hidden && !handle.closest("[hidden]") && enabled(handle)) stops.push(handle);
    return stops;
  }
  finalInput.onInput(publish);
  addStep.addEventListener("click", () => {
    if (!activeState || stepInputs.length >= MAX_STEPS_COUNT) return;
    addStepRow();
    updateControls();
    stepInputs.at(-1)?.focus();
    publish();
  });
  keyboardToggle.addEventListener("click", () => {
    if (plain || !activeState || !keyboard) return;
    if (ownsKeyboard && keyboard.container === keyboardHost && keyboard.visible) { closeKeyboard(); return; }
    // Don't take over a visible keyboard owned by another editor/plugin.
    if (keyboard.visible && keyboard.container !== keyboardHost) return;
    if (!ownsKeyboard || keyboard.container !== keyboardHost) {
      previousContainer = keyboard.container;
      ownsKeyboard = true;
      keyboard.container = keyboardHost;
    }
    const target = activeInput();
    (target.hasMathLive ? target : finalInput).focus();
    keyboardHost.hidden = false;
    keyboard.show({ animate: false });
    syncKeyboard();
  });
  keyboard?.addEventListener("virtual-keyboard-toggle", syncKeyboard);
  plainToggle.addEventListener("click", () => {
    if (!activeState) return;
    plain = !plain;
    root.dataset.editorMode = plain ? "plain" : "mathlive";
    if (plain) closeKeyboard();
    inputs().forEach(input => input.setPlain(plain));
    updateControls();
    publish();
  });
  legendToggle.addEventListener("click", () => {
    if (!activeState) return;
    setLegendVisible(!legendVisible, !legendVisible);
  });
  layoutSelect.addEventListener("change", placeKeyboard);

  if (mode === "derivation") for (const step of currentAnswer?.steps ?? []) addStepRow(step.latex);
  main.append(fallbackNotice, label, finalInput.element);
  if (mode === "derivation") main.append(stepsLabel, stepsRoot, addStep);
  main.append(confidenceRow, toolbar);
  root.prepend(main);
  placeKeyboard();
  finalInput.setActive(activeState);
  updateControls();
  syncKeyboard();
  if (!context.signal.aborted) container.append(shell);
  const Observer = doc.defaultView?.MutationObserver;
  const fontObserver = finalInput.hasMathLive && doc.body && Observer ? new Observer(updateInputStatus) : undefined;
  fontObserver?.observe(doc.body, { attributes: true, attributeFilter: ["class"] });

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    context.signal.removeEventListener("abort", dispose);
    fontObserver?.disconnect();
    keyboard?.removeEventListener("virtual-keyboard-toggle", syncKeyboard);
    closeKeyboard();
    keyboardGeometryCleanup?.();
    keyboardGeometryCleanup = undefined;
    floatingDragCleanup?.();
    floatingDragCleanup = undefined;
    keyboardHost.remove();
    finalInput.dispose();
    stepInputs.forEach(input => input.dispose());
    shell.remove();
  };
  if (context.signal.aborted) dispose();
  else context.signal.addEventListener("abort", dispose, { once: true });
  if (currentAnswer) publish();

  return {
    update(props) {
      if (disposed) return;
      activeState = props.active;
      if (!activeState) { closeKeyboard(); if (legendVisible) setLegendVisible(false); }
      if (activeState && inputs().some(input => input.isComposing())) return;
      const next = answerFromState(props.answer);
      finalInput.setValue(next?.latex ?? "");
      if (next) {
        const nextIndex = CONFIDENCE_STOPS.findIndex(value => value === next.confidence);
        if (nextIndex >= 0) { confidenceIndex = nextIndex; syncConfidence(); }
      }
      if (mode === "derivation" && JSON.stringify(next?.steps?.map(step => step.latex) ?? []) !== JSON.stringify(readAnswer().steps?.map(step => step.latex) ?? [])) {
        stepInputs.forEach(input => input.dispose());
        stepInputs.length = 0;
        stepRows.length = 0;
        stepsRoot.replaceChildren();
        for (const step of next?.steps ?? []) addStepRow(step.latex);
      }
      inputs().forEach(input => input.setActive(activeState));
      updateControls();
    },
    focus() { if (!disposed && activeState) finalInput.focus(); },
    handleKeyDown(key) {
      if (disposed || !activeState) return "pass";
      // The host already leaves native IME/229 events alone. Also guard host
      // key routing if composition is active but event flags were lost.
      if (inputs().some(input => input.isComposing() && input.element.contains(doc.activeElement))) return "handled";
      const focused = doc.activeElement;
      if (key === "Escape") {
        if (legendVisible && focused && legend.contains(focused)) { setLegendVisible(false); return "handled"; }
        if (ownsKeyboard && keyboard?.visible) { closeKeyboard(); return "handled"; }
        if (legendVisible) { setLegendVisible(false); return "handled"; }
        return "pass";
      }
      if (key === "Enter" && derivationEnterCreatesStep && mode === "derivation" && !focused?.closest("[contenteditable=true]") && stepInputs.some(input => input.element.contains(focused))) {
        if (stepInputs.length >= MAX_STEPS_COUNT) return "handled";
        addStepRow();
        updateControls();
        stepInputs.at(-1)?.focus();
        publish();
        return "handled";
      }
      if (key === "Enter" && focused && toolbar.contains(focused) && focused === layoutSelect) {
        try { layoutSelect.showPicker(); } catch { /* Arrow keys also select a placement. */ }
        return "handled";
      }
      if (key === "Enter" && focused?.tagName === "BUTTON" && root.contains(focused)) {
        (focused as HTMLButtonElement).click();
        return "handled";
      }
      if (key !== "Tab") return "pass";
      // The host asks the editor before running its own focus cycle.
      const controls = editorTabStops();
      const index = controls.findIndex(el => el === focused || el.contains(focused));
      const next = controls[index + 1];
      if (index === -1 || !next) return "pass";
      next.focus();
      return "handled";
    },
    appendTranscript(text: string) {
      if (disposed || !activeState) return;
      finalInput.setValue(`${finalInput.getValue()}${finalInput.getValue() ? " " : ""}${text}`);
      publish();
    },
    dispose,
  };
}

export function mountAnswered(
  container: HTMLElement,
  context: PluginQuestionMountContext<MathFormulaPayload> & {
    readonly answer: MathFormulaAnswer;
    readonly grading?: { result: unknown } | { error: string };
    readonly headerContainer?: HTMLElement;
    readonly footerContainer?: HTMLElement;
  }
): () => void {
  if (context.signal.aborted) return () => {};
  const doc = container.ownerDocument;
  const root = doc.createElement("div");
  root.className = "lh-math-answered";
  const codeBox = doc.createElement("pre");
  codeBox.className = "lh-math-answered__latex";
  codeBox.setAttribute("aria-label", "Submitted LaTeX");
  codeBox.textContent = context.answer.latex.slice(0, MAX_PROMPT_TEXT);
  root.append(codeBox);
  const confidence: number = typeof context.answer.confidence === "number" ? Math.max(0, Math.min(100, context.answer.confidence)) : 50;
  const confidenceRow = doc.createElement("div");
  confidenceRow.className = "lh-math-answered__confidence";
  confidenceRow.setAttribute("aria-label", `Confidence: ${Math.round(confidence)} percent`);
  const confidenceLabel = doc.createElement("span");
  confidenceLabel.textContent = "Confidence";
  const confidenceRail = doc.createElement("span");
  confidenceRail.className = "lh-math-answered__confidence-rail";
  confidenceRail.style.setProperty("--lh-confidence", `${confidence}%`);
  const confidenceIndex = CONFIDENCE_STOPS.reduce((best, stop, index) => Math.abs(stop - confidence) < Math.abs(CONFIDENCE_STOPS[best]! - confidence) ? index : best, DEFAULT_CONFIDENCE_INDEX);
  const confidenceColor = CONFIDENCE_COLORS[confidenceIndex] ?? CONFIDENCE_COLORS[DEFAULT_CONFIDENCE_INDEX];
  confidenceRail.style.setProperty("--lh-confidence-color", confidenceColor);
  Object.assign(confidenceRail.style, confidenceRailPaint(confidence, confidenceColor));
  confidenceRail.setAttribute("aria-hidden", "true");
  const confidenceValue = doc.createElement("span");
  confidenceValue.textContent = `${Math.round(confidence)}%`;
  confidenceRow.append(confidenceLabel, confidenceRail, confidenceValue);
  root.append(confidenceRow);

  let badgeEl: HTMLDivElement | undefined;
  if (context.grading) {
    badgeEl = doc.createElement("div");
    badgeEl.className = "lh-math-grading-badge";
    badgeEl.setAttribute("role", "status");
    badgeEl.setAttribute("aria-live", "polite");
    if ("error" in context.grading) {
      badgeEl.dataset.verdict = "error";
      badgeEl.textContent = `Grading error: ${context.grading.error}`;
    } else {
      const res = context.grading.result as MathGradeResult | undefined;
      const verdict = res?.verdict ?? "indeterminate";
      badgeEl.dataset.verdict = verdict;
      badgeEl.textContent = `Verdict: ${verdict}`;
      if (res?.feedback) {
        const feedbackEl = doc.createElement("div");
        feedbackEl.className = "lh-math-grading-feedback";
        feedbackEl.textContent = res.feedback;
        root.append(feedbackEl);
      }
    }
    if (context.headerContainer) context.headerContainer.append(badgeEl);
    else root.prepend(badgeEl);
  }
  (context.footerContainer ?? container).append(root);
  const dispose = () => { context.signal.removeEventListener("abort", dispose); badgeEl?.remove(); root.remove(); };
  context.signal.addEventListener("abort", dispose, { once: true });
  return dispose;
}
