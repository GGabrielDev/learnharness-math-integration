import type { MathfieldElement } from "mathlive";
import { insertTextAt } from "./guide.ts";

export type FormulaInput = {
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

/** Internal formula input used by the editor and exercised by DOM unit tests. */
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
