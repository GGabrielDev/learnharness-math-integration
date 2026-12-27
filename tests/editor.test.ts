import assert from "node:assert/strict";
import { test } from "node:test";
import { confidenceRailPaint, insertTextAt, MATH_COMMAND_ENTRIES, mountAnswerEditor, normalizeMathKeyboardLayout, serializeMathAnswer } from "../src/editor.ts";
import { createFormulaInput } from "../src/formula-input.ts";
import { createTestDocument, FakeElement, FakeEvent } from "./dom.ts";

test("math editor serialization preserves formula and ordered derivation steps", () => {
  assert.deepEqual(serializeMathAnswer("formula", "x^2"), { mode: "formula", latex: "x^2", confidence: 50 });
  assert.deepEqual(serializeMathAnswer("derivation", "x=3", ["2x=6", "x=3", ""]), {
    mode: "derivation",
    latex: "x=3",
    confidence: 50,
    steps: [{ latex: "2x=6" }, { latex: "x=3" }],
  });
});

test("confidence rail paint uses native stop ticks and selected color", () => {
  const paint = confidenceRailPaint(70, "#84cc16");
  assert.equal(paint.backgroundColor, "var(--lh-math-background, transparent)");
  assert.match(paint.backgroundImage, /#84cc16 0%/);
  assert.match(paint.backgroundPosition, /30% 0/);
  assert.match(paint.backgroundPosition, /90% 0/);
});

test("keyboard layout normalization keeps supported placements and falls back safely", () => {
  assert.equal(normalizeMathKeyboardLayout("side"), "side");
  assert.equal(normalizeMathKeyboardLayout("inline"), "inline");
  assert.equal(normalizeMathKeyboardLayout("floating"), "floating");
  assert.equal(normalizeMathKeyboardLayout("unknown"), "bottom");
});

test("insertTextAt inserts at the caret and replaces an active selection", () => {
  assert.deepEqual(insertTextAt("", 0, 0, "\\frac{a}{b}"), { value: "\\frac{a}{b}", caret: 11 });
  assert.deepEqual(insertTextAt("x=3", 3, 3, " + 1"), { value: "x=3 + 1", caret: 7 });
  assert.deepEqual(insertTextAt("abc", 1, 2, "X"), { value: "aXc", caret: 2 });
  assert.deepEqual(insertTextAt("abc", -4, 99, "!"), { value: "!", caret: 1 });
});

test("keyboard command palette entries are unique and non-empty", () => {
  assert.ok(MATH_COMMAND_ENTRIES.length >= 7);
  assert.equal(new Set(MATH_COMMAND_ENTRIES.map(entry => entry.label)).size, MATH_COMMAND_ENTRIES.length);
  assert.ok(MATH_COMMAND_ENTRIES.every(entry => entry.label.trim().length > 0 && entry.template.trim().length > 0));
  assert.equal(MATH_COMMAND_ENTRIES[0]?.template, "\\frac{a}{b}");
});

function mountContext(overrides: Record<string, any> = {}) {
  const states: any[] = [];
  const controller = new AbortController();
  return {
    controller,
    states,
    context: {
      input: { question: "q", payload: { mode: "formula" } },
      chatId: "chat-1",
      questionId: "question-1",
      contractVersion: 1,
      variant: "teach",
      signal: controller.signal,
      active: true,
      answer: { status: "empty" },
      onChange(state: any) { states.push(state); },
      ...overrides,
    },
  };
}

test("Tab traversal reaches the confidence slider and other editor controls", async () => {
  const doc = createTestDocument();
  const container = doc.createElement("div");
  doc.body.append(container);
  const { context } = mountContext({
    input: { question: "Solve", payload: { mode: "derivation" } },
    answer: { status: "ready", value: { mode: "derivation", latex: "x=3", steps: [{ latex: "2x=6" }] } },
  });
  const handle = await mountAnswerEditor(container as any, context as any, { useMathLive: false, keyboardLayout: "bottom" });
  const pressKey = handle.handleKeyDown!;
  const firstTextarea = container.querySelector("textarea")!;
  firstTextarea.focus();
  const visited: any[] = [];
  for (let index = 0; index < 15; index++) {
    visited.push(doc.activeElement);
    if (pressKey("Tab") !== "handled") break;
  }
  const confidence = container.querySelector("input")!;
  const stepRemove = container.querySelector(".lh-math-editor__remove-step")!;
  const addStep = container.querySelector(".lh-math-editor__add-step")!;
  const guideToggle = container.querySelectorAll("button").find(button => button.textContent === "Guide")!;
  assert.ok(visited.includes(confidence), "confidence slider is in the Tab cycle");
  assert.ok(visited.includes(stepRemove), "derivation remove-step button is in the Tab cycle");
  assert.ok(visited.includes(addStep), "add-step button is in the Tab cycle");
  assert.ok(visited.includes(guideToggle), "toolbar controls are in the Tab cycle");
  handle.dispose();
});

test("Guide command palette navigates with arrows/Home/End, inserts at caret, and Escape restores focus", async () => {
  const doc = createTestDocument();
  const container = doc.createElement("div");
  doc.body.append(container);
  const { context, states } = mountContext({
    answer: { status: "ready", value: { mode: "formula", latex: "x=1", confidence: 50 } },
  });
  const handle = await mountAnswerEditor(container as any, context as any, { useMathLive: false, keyboardLayout: "bottom" });
  const pressKey = handle.handleKeyDown!;
  const finalTextarea = container.querySelector("textarea")!;
  finalTextarea.selectionStart = 3;
  finalTextarea.selectionEnd = 3;
  finalTextarea.focus();
  const guideToggle = container.querySelectorAll("button").find(button => button.textContent === "Guide")!;
  guideToggle.click();
  const legend = container.querySelector(".lh-math-editor__legend")!;
  const buttons = container.querySelectorAll(".lh-math-editor__legend-command");
  assert.equal(legend.hidden, false);
  assert.equal(doc.activeElement, buttons[0]);
  buttons[0]!.dispatchEvent(new FakeEvent("keydown", { key: "ArrowDown" }));
  assert.equal(doc.activeElement, buttons[1]);
  buttons[1]!.dispatchEvent(new FakeEvent("keydown", { key: "End" }));
  assert.equal(doc.activeElement, buttons.at(-1));
  buttons.at(-1)!.dispatchEvent(new FakeEvent("keydown", { key: "Home" }));
  assert.equal(doc.activeElement, buttons[0]);
  const dirty = new FakeEvent("keydown", { key: "ArrowUp" });
  buttons[0]!.dispatchEvent(dirty);
  assert.equal(dirty.defaultPrevented, true);
  assert.equal(doc.activeElement, buttons.at(-1));
  buttons[0]!.click();
  assert.equal(finalTextarea.value, "x=1\\frac{a}{b}");
  assert.equal(states.at(-1).value.latex, "x=1\\frac{a}{b}");
  assert.equal(doc.activeElement, finalTextarea);
  // Closing after command insertion restores focus to the Guide toggle that opened the palette.
  const escapeAfterInsert = pressKey("Escape");
  assert.equal(escapeAfterInsert, "handled");
  assert.equal(legend.hidden, true);
  assert.equal(doc.activeElement, guideToggle);
  guideToggle.click();
  assert.equal(legend.hidden, false);
  buttons.at(-1)!.focus();
  const escapeKey = pressKey("Escape");
  assert.equal(escapeKey, "handled");
  assert.equal(legend.hidden, true);
  assert.equal(doc.activeElement, guideToggle);
  handle.dispose();
});

test("Guide palette activates commands from real Enter and Space key events without double insertion", async () => {
  const doc = createTestDocument();
  const container = doc.createElement("div");
  doc.body.append(container);
  const { context, states } = mountContext({
    answer: { status: "ready", value: { mode: "formula", latex: "x=1", confidence: 50 } },
  });
  const handle = await mountAnswerEditor(container as any, context as any, { useMathLive: false, keyboardLayout: "bottom" });
  const pressKey = handle.handleKeyDown!;
  const finalTextarea = container.querySelector("textarea")! as any;
  finalTextarea.selectionStart = 3;
  finalTextarea.selectionEnd = 3;
  finalTextarea.focus();
  const guideToggle = container.querySelectorAll("button").find(button => button.textContent === "Guide")!;
  guideToggle.click();
  const buttons = container.querySelectorAll(".lh-math-editor__legend-command");
  assert.equal(doc.activeElement, buttons[0]);
  const beforeEnter = states.length;
  assert.equal(pressKey("Enter"), "handled");
  assert.equal(finalTextarea.value, "x=1\\frac{a}{b}");
  const afterEnter = states.length;
  assert.ok(afterEnter > beforeEnter);
  // A host-claimed Enter event must not produce a second native button activation.
  const claimedEnter = new FakeEvent("keydown", { key: "Enter" });
  claimedEnter.preventDefault();
  buttons[0]!.dispatchEvent(claimedEnter);
  assert.equal(finalTextarea.value, "x=1\\frac{a}{b}");
  assert.equal(states.length, afterEnter);
  // Native Space activation on a focused button activates once via keydown/keyup.
  buttons[1]!.focus();
  buttons[1]!.dispatchEvent(new FakeEvent("keydown", { key: " " }));
  buttons[1]!.dispatchEvent(new FakeEvent("keyup", { key: " " }));
  assert.equal(finalTextarea.value, "x=1\\frac{a}{b}x^2");
  assert.ok(states.length > afterEnter);
  handle.dispose();
});

test("Tab traversal includes open Guide commands and visible floating handle, excludes hidden ones", async () => {
  const doc = createTestDocument();
  const container = doc.createElement("div");
  doc.body.append(container);
  const { context } = mountContext();
  const handle = await mountAnswerEditor(container as any, context as any, { useMathLive: false, keyboardLayout: "floating" });
  const pressKey = handle.handleKeyDown!;
  const finalTextarea = container.querySelector("textarea")! as any;
  const guideToggle = container.querySelectorAll("button").find(button => button.textContent === "Guide")!;
  const legend = container.querySelector(".lh-math-editor__legend")! as any;
  const legendButtons = container.querySelectorAll(".lh-math-editor__legend-command");
  const floating = doc.body.querySelector("[data-math-floating-handle]")! as any;
  const keyboardHost = floating.parentElement as any;
  const collectTabs = () => {
    const visited: any[] = [];
    finalTextarea.focus();
    for (let index = 0; index < 60; index++) {
      visited.push(doc.activeElement);
      if (pressKey("Tab") !== "handled") break;
    }
    return visited;
  };
  // Closed palette + hidden handle: neither appears in Tab traversal.
  let visited = collectTabs();
  assert.equal(visited.some(node => legendButtons.includes(node)), false);
  assert.equal(visited.includes(floating), false);
  // Open palette includes every guide command button.
  guideToggle.click();
  visited = collectTabs();
  for (const button of legendButtons) assert.equal(visited.includes(button), true, "open guide command is in Tab traversal");
  assert.equal(visited.includes(floating), false);
  // Visible floating keyboard handle is a Tab stop; hidden keyboard host excludes it.
  keyboardHost.hidden = false;
  visited = collectTabs();
  assert.equal(visited.includes(floating), true, "visible floating handle is in Tab traversal");
  keyboardHost.hidden = true;
  visited = collectTabs();
  assert.equal(visited.includes(floating), false, "hidden floating handle is not in Tab traversal");
  legend.hidden = true;
  handle.dispose();
});

test("MathLive formula input inserts a command at its caret", () => {
  const doc = createTestDocument();
  class FakeMathfield extends FakeElement {
    constructor() { super("math-field", doc); }
    setValue(value: string) { this.value = value; }
    insert(text: string) {
      const start = typeof this.selectionStart === "number" ? this.selectionStart : this.value.length;
      const end = typeof this.selectionEnd === "number" ? this.selectionEnd : start;
      const next = insertTextAt(this.value, start, end, text);
      this.value = next.value;
      this.selectionStart = next.caret;
      this.selectionEnd = next.caret;
      this.focus();
      return true;
    }
  }
  const input = createFormulaInput(doc as any, "x", "formula", FakeMathfield as any);
  const field = input.element.querySelector("math-field") as unknown as FakeMathfield;
  input.setActive(true);
  field.selectionStart = 1;
  field.selectionEnd = 1;
  assert.equal(input.insert("^2"), true);
  assert.equal(field.value, "x^2");
  assert.equal(input.getValue(), "x^2");
  assert.equal(doc.activeElement, field);
});

test("floating keyboard handle leaves Enter/Space to the host, moves with arrows, and Tab/Escape behave", async () => {
  const doc = createTestDocument();
  const container = doc.createElement("div");
  doc.body.append(container);
  const { context } = mountContext();
  const handle = await mountAnswerEditor(container as any, context as any, { useMathLive: false, keyboardLayout: "floating" });
  const pressKey = handle.handleKeyDown!;
  const floating = doc.body.querySelector("[data-math-floating-handle]")!;
  const host = floating.parentElement as unknown as FakeElement;
  host.hidden = false;
  let hostSubmits = 0;
  doc.defaultView!.addEventListener("keydown", (event: any) => {
    if (event.key === "Enter" && !event.defaultPrevented) hostSubmits++;
  });
  floating.focus();
  const enter = new FakeEvent("keydown", { key: "Enter" });
  floating.dispatchEvent(enter);
  assert.equal(enter.defaultPrevented, false);
  assert.equal(hostSubmits, 1);
  const space = new FakeEvent("keydown", { key: " " });
  floating.dispatchEvent(space);
  assert.equal(space.defaultPrevented, false);
  assert.equal(pressKey("Enter"), "pass");
  const left = new FakeEvent("keydown", { key: "ArrowLeft" });
  floating.dispatchEvent(left);
  assert.equal(left.defaultPrevented, true);
  assert.equal(host.style.left, "8px");
  const right = new FakeEvent("keydown", { key: "ArrowRight" });
  floating.dispatchEvent(right);
  assert.equal(host.style.left, "24px");
  const tab = new FakeEvent("keydown", { key: "Tab" });
  floating.dispatchEvent(tab);
  const finalTextarea = container.querySelector("textarea")!;
  assert.equal(doc.activeElement, finalTextarea);
  floating.focus();
  const escapeKey = new FakeEvent("keydown", { key: "Escape" });
  floating.dispatchEvent(escapeKey);
  assert.equal(escapeKey.defaultPrevented, true);
  assert.equal(host.hidden, true);
  assert.equal(doc.activeElement, finalTextarea);
  handle.dispose();
});

test("Guide navigation and Tab traversal skip disabled and aria-disabled controls", async () => {
  const doc = createTestDocument();
  const container = doc.createElement("div");
  doc.body.append(container);
  const { context } = mountContext();
  const handle = await mountAnswerEditor(container as any, context as any, { useMathLive: false, keyboardLayout: "bottom" });
  const pressKey = handle.handleKeyDown!;
  const finalTextarea = container.querySelector("textarea")! as any;
  const confidence = container.querySelector("input")! as any;
  const guideToggle = container.querySelectorAll("button").find(button => button.textContent === "Guide")! as any;
  guideToggle.click();
  const buttons = container.querySelectorAll(".lh-math-editor__legend-command") as any;
  buttons[1]!.setAttribute("aria-disabled", "true");
  buttons[2]!.disabled = true;
  buttons[0]!.focus();
  const down = new FakeEvent("keydown", { key: "ArrowDown" });
  buttons[0]!.dispatchEvent(down);
  assert.equal(down.defaultPrevented, true);
  assert.equal(doc.activeElement, buttons[3], "roving focus skips aria-disabled and disabled buttons");
  confidence.disabled = true;
  finalTextarea.focus();
  const visited: any[] = [];
  for (let index = 0; index < 40; index++) {
    visited.push(doc.activeElement);
    if (pressKey("Tab") !== "handled") break;
  }
  assert.equal(visited.includes(confidence), false, "Tab traversal skips disabled confidence slider");
  assert.equal(visited.includes(buttons[1]), false, "Tab traversal skips aria-disabled guide button");
  assert.equal(visited.includes(buttons[2]), false, "Tab traversal skips disabled guide button");
  handle.dispose();
});
