/** Minimal DOM/event test double for editor behaviour tests.
 * Test-only and never packaged into dist/. The package has no DOM test
 * dependency; this intentionally implements only the browser surface the
 * plugin-owned editor tests use. Keep this surface constrained if extending
 * tests rather than growing a browser shim.
 */
export class FakeEvent {
  type: string;
  key = "";
  code = "";
  keyCode = 0;
  shiftKey = false;
  altKey = false;
  ctrlKey = false;
  metaKey = false;
  isComposing = false;
  repeat = false;
  bubbles: boolean;
  cancelable: boolean;
  defaultPrevented = false;
  propagationStopped = false;
  immediateStopped = false;
  target: any = null;
  currentTarget: any = null;
  constructor(type: string, init: Record<string, unknown> = {}) {
    this.type = type;
    Object.assign(this, init);
    this.bubbles = init.bubbles !== false;
    this.cancelable = init.cancelable !== false;
  }
  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
  stopPropagation() {
    this.propagationStopped = true;
  }
  stopImmediatePropagation() {
    this.propagationStopped = true;
    this.immediateStopped = true;
  }
}

class FakeStyle {
  [key: string]: unknown;
  setProperty(name: string, value: string) {
    this[name] = value;
  }
  removeProperty(name: string) {
    delete this[name];
  }
  getPropertyValue(name: string) {
    const value = this[name];
    return typeof value === "string" ? value : "";
  }
  get cssText() {
    return Object.entries(this)
      .filter(([, value]) => typeof value === "string")
      .map(([key, value]) => `${key}: ${value}`)
      .join("; ");
  }
  set cssText(value: string) {
    for (const key of Object.keys(this)) delete this[key];
    if (!value) return;
    for (const part of value.split(";")) {
      const [rawKey, ...rest] = part.split(":");
      if (!rawKey || rest.length === 0) continue;
      this[rawKey.trim()] = rest.join(":").trim();
    }
  }
}

function attrNameForDataset(prop: string): string {
  return `data-${prop.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
}

class FakeClassList {
  private owner: FakeElement;
  constructor(owner: FakeElement) {
    this.owner = owner;
  }
  private classes() {
    return new Set(this.owner.className.split(/\s+/).filter(Boolean));
  }
  private write(set: Set<string>) {
    this.owner.className = [...set].join(" ");
  }
  add(...names: string[]) {
    const set = this.classes();
    for (const name of names) if (name) set.add(name);
    this.write(set);
  }
  remove(...names: string[]) {
    const set = this.classes();
    for (const name of names) set.delete(name);
    this.write(set);
  }
  contains(name: string) {
    return this.classes().has(name);
  }
  toggle(name: string, force?: boolean) {
    const has = this.contains(name);
    const next = force === undefined ? !has : force;
    if (next) this.add(name);
    else this.remove(name);
    return next;
  }
}

export class FakeElement {
  readonly tagName: string;
  ownerDocument: FakeDocument;
  parentElement: FakeElement | FakeDocument | null = null;
  children: FakeElement[] = [];
  private attrs = new Map<string, string>();
  private text = "";
  private listenerMap = new Map<string, Array<(event: FakeEvent) => void>>();
  classList: FakeClassList;
  style = new FakeStyle();
  dataset: Record<string, string>;
  selectionStart: number | undefined;
  selectionEnd: number | undefined;
  selected = false;
  private spaceActivation = false;
  options: FakeElement[] = [];
  _value: string | undefined;

  constructor(tagName: string, ownerDocument: FakeDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.classList = new FakeClassList(this);
    this.dataset = new Proxy({} as Record<string, string>, {
      get: (_target, prop: string) => this.getAttribute(attrNameForDataset(prop)) ?? undefined,
      set: (_target, prop: string, value: string) => {
        this.setAttribute(attrNameForDataset(prop), String(value));
        return true;
      },
      deleteProperty: (_target, prop: string) => {
        this.removeAttribute(attrNameForDataset(prop));
        return true;
      },
    });
  }

  get className(): string {
    return this.getAttribute("class") ?? "";
  }
  set className(value: string) {
    this.setAttribute("class", value);
  }
  get id(): string {
    return this.getAttribute("id") ?? "";
  }
  set id(value: string) {
    this.setAttribute("id", value);
  }
  get hidden(): boolean {
    return this.hasAttribute("hidden");
  }
  set hidden(value: boolean | string) {
    if (value) this.setAttribute("hidden", "");
    else this.removeAttribute("hidden");
  }
  get disabled(): boolean {
    return this.hasAttribute("disabled");
  }
  set disabled(value: boolean | string) {
    if (value) this.setAttribute("disabled", "");
    else this.removeAttribute("disabled");
  }
  get type(): string {
    return this.getAttribute("type") ?? "";
  }
  set type(value: string) {
    this.setAttribute("type", value);
  }
  get tabIndex(): number {
    const value = this.getAttribute("tabindex");
    return value === null ? -1 : Number(value);
  }
  set tabIndex(value: number | boolean) {
    this.setAttribute("tabindex", String(Number(value)));
  }
  get title(): string {
    return this.getAttribute("title") ?? "";
  }
  set title(value: string) {
    this.setAttribute("title", value);
  }
  get value(): string {
    if (this.tagName === "SELECT") {
      return this.children.find(child => child.tagName === "OPTION" && child.selected)?.value ?? this._value ?? "";
    }
    return this._value ?? this.getAttribute("value") ?? "";
  }
  set value(value: string) {
    this._value = String(value);
    if (this.tagName === "SELECT") {
      for (const option of this.children) if (option.tagName === "OPTION") option.selected = option.value === String(value);
    }
  }
  get textContent(): string {
    if (this.children.length === 0) return this.text;
    return this.text + this.children.map(child => child.textContent).join("");
  }
  set textContent(value: string) {
    this.children = [];
    this.text = String(value ?? "");
  }
  get isConnected(): boolean {
    let node: any = this;
    while (node) {
      if (node === this.ownerDocument.body) return true;
      node = node.parentElement;
    }
    return false;
  }

  setAttribute(name: string, value: string) {
    this.attrs.set(name, String(value));
  }
  getAttribute(name: string) {
    return this.attrs.has(name) ? this.attrs.get(name)! : null;
  }
  hasAttribute(name: string) {
    return this.attrs.has(name);
  }
  removeAttribute(name: string) {
    this.attrs.delete(name);
  }
  toggleAttribute(name: string, force?: boolean) {
    const next = force === undefined ? !this.hasAttribute(name) : force;
    if (next) this.setAttribute(name, "");
    else this.removeAttribute(name);
    return next;
  }
  append(...nodes: Array<FakeElement | string | null | undefined>) {
    for (const node of nodes) {
      if (!node) continue;
      if (typeof node === "string") {
        this.text += node;
        continue;
      }
      if (node.parentElement) {
        const siblings = (node.parentElement as any).children as FakeElement[] | undefined;
        if (siblings) {
          const index = siblings.indexOf(node);
          if (index >= 0) siblings.splice(index, 1);
        }
      }
      node.parentElement = this;
      this.children.push(node);
    }
  }
  prepend(...nodes: Array<FakeElement | string | null | undefined>) {
    const existing = [...this.children];
    const prefix: FakeElement[] = [];
    for (const node of nodes) {
      if (!node) continue;
      if (typeof node === "string") {
        this.text = node + this.text;
        continue;
      }
      node.parentElement = this;
      prefix.push(node);
    }
    this.children = [...prefix, ...existing];
  }
  after(node: FakeElement) {
    const parent = this.parentElement as FakeElement | null;
    if (!parent || !parent.children) {
      this.parentElement = this.ownerDocument.body;
      this.ownerDocument.body.children.push(this);
      return;
    }
    const index = parent.children.indexOf(this);
    node.parentElement = parent;
    if (index >= 0) parent.children.splice(index + 1, 0, node);
    else parent.children.push(node);
  }
  remove() {
    const parent = this.parentElement as FakeElement | null;
    if (parent?.children) {
      const index = parent.children.indexOf(this);
      if (index >= 0) parent.children.splice(index, 1);
    }
    this.parentElement = null;
  }
  replaceChildren(...nodes: Array<FakeElement | string>) {
    this.children = [];
    this.text = "";
    this.append(...nodes);
  }
  contains(node: any): boolean {
    if (!node) return false;
    if (node === this) return true;
    return this.children.some(child => child.contains(node));
  }
  matches(selector: string): boolean {
    return selector.split(",").some(part => this.matchesSimple(part.trim()));
  }
  private matchesSimple(selector: string): boolean {
    if (!selector) return false;
    let rest = selector;
    const negated: string[] = [];
    rest = rest.replace(/:not\(([^)]+)\)/g, (_match, inner: string) => {
      negated.push(inner.trim());
      return "";
    });
    if (negated.some(inner => this.matchesSimple(inner))) return false;
    const tagMatch = /^[a-zA-Z][\w-]*/.exec(rest);
    if (tagMatch) {
      if (this.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    } else if (rest.startsWith("*")) {
      rest = rest.slice(1);
    }
    const attrPattern = /\[([^\]=]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g;
    let match: RegExpExecArray | null;
    while ((match = attrPattern.exec(rest))) {
      const name = match[1]!.trim();
      const expected = match[2] ?? match[3] ?? match[4];
      if (expected === undefined) {
        const present = this.hasAttribute(name) || (name === "hidden" && this.hidden) || (name === "disabled" && this.disabled);
        if (!present) return false;
      } else if (this.getAttribute(name) !== expected) return false;
    }
    rest = rest.replace(attrPattern, "");
    for (const part of rest.match(/\.[^.#\s[]+/g) ?? []) {
      if (!this.classList.contains(part.slice(1))) return false;
    }
    rest = rest.replace(/\.[^.#\s[]+/g, "");
    return rest.trim() === "";
  }
  closest(selector: string): FakeElement | null {
    let node: FakeElement | null = this;
    while (node) {
      if (node.matches(selector)) return node;
      node = node.parentElement instanceof FakeElement ? node.parentElement : null;
    }
    return null;
  }
  private walkElements(output: FakeElement[]) {
    for (const child of this.children) {
      output.push(child);
      child.walkElements(output);
    }
  }
  querySelectorAll(selector: string): FakeElement[] {
    const all: FakeElement[] = [];
    this.walkElements(all);
    return all.filter(element => element.matches(selector));
  }
  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  getElementById(id: string): FakeElement | null {
    return this.querySelectorAll("*").find(element => element.id === id) ?? null;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) };
  }
  addEventListener(type: string, listener: (event: FakeEvent) => void) {
    const list = this.listenerMap.get(type) ?? [];
    list.push(listener);
    this.listenerMap.set(type, list);
  }
  removeEventListener(type: string, listener: (event: FakeEvent) => void) {
    const list = this.listenerMap.get(type);
    if (!list) return;
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
  }
  dispatchEvent(event: FakeEvent): boolean {
    if (!event.target) event.target = this;
    const path: any[] = [];
    let node: any = this;
    while (node) {
      path.push(node);
      if (node === this.ownerDocument) {
        path.push(this.ownerDocument.defaultView);
        break;
      }
      if (node === this.ownerDocument.body) node = this.ownerDocument;
      else node = node.parentElement;
    }
    let index = 0;
    for (const current of path) {
      if (event.propagationStopped) break;
      event.currentTarget = current;
      const listeners = current.listenerMap?.get(event.type);
      if (listeners) {
        for (const listener of [...listeners]) {
          if (event.immediateStopped) break;
          listener.call(current, event);
        }
      }
      if (index > 0 && !event.bubbles) break;
      index++;
    }
    if (this.tagName === "BUTTON" && !event.defaultPrevented) {
      if (event.type === "keydown" && event.key === "Enter") this.click();
      else if (event.type === "keydown" && event.key === " ") this.spaceActivation = true;
      else if (event.type === "keyup" && event.key === " " && this.spaceActivation) {
        this.spaceActivation = false;
        this.click();
      }
    }
    event.currentTarget = null;
    return !event.defaultPrevented;
  }
  focus() {
    const previous = this.ownerDocument.activeElement;
    if (previous && previous !== this) previous.blur();
    this.ownerDocument.activeElement = this;
    this.dispatchEvent(new FakeEvent("focus", { bubbles: false, cancelable: false }));
    this.dispatchEvent(new FakeEvent("focusin", { bubbles: true, cancelable: false }));
  }
  blur() {
    if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body;
    this.dispatchEvent(new FakeEvent("blur", { bubbles: false, cancelable: false }));
    this.dispatchEvent(new FakeEvent("focusout", { bubbles: true, cancelable: false }));
  }
  click() {
    if (this.disabled) return;
    this.dispatchEvent(new FakeEvent("click"));
  }
  setSelectionRange(start: number, end: number) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
  scrollIntoView() {}
  setPointerCapture() {}
  releasePointerCapture() {}
}

export class FakeDocument {
  body: FakeElement;
  documentElement: FakeElement;
  activeElement: FakeElement;
  defaultView: FakeWindow | undefined;
  private listenerMap = new Map<string, Array<(event: FakeEvent) => void>>();
  constructor() {
    this.body = new FakeElement("body", this);
    this.documentElement = new FakeElement("html", this);
    this.body.parentElement = this;
    this.documentElement.parentElement = this;
    this.activeElement = this.body;
    this.body.children.push(this.documentElement);
  }
  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName, this);
  }
  getElementById(id: string): FakeElement | null {
    return this.body.getElementById(id);
  }
  querySelector(selector: string): FakeElement | null {
    return this.body.querySelector(selector);
  }
  querySelectorAll(selector: string): FakeElement[] {
    return this.body.querySelectorAll(selector);
  }
  addEventListener(type: string, listener: (event: FakeEvent) => void) {
    const list = this.listenerMap.get(type) ?? [];
    list.push(listener);
    this.listenerMap.set(type, list);
  }
  removeEventListener(type: string, listener: (event: FakeEvent) => void) {
    const list = this.listenerMap.get(type);
    if (!list) return;
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
  }
  dispatchEvent(event: FakeEvent): boolean {
    return this.defaultView ? this.defaultView.dispatchEvent(event) : false;
  }
}

export class FakeWindow {
  document: FakeDocument;
  innerWidth = 1024;
  innerHeight = 768;
  private listenerMap = new Map<string, Array<(event: FakeEvent) => void>>();
  constructor(document: FakeDocument) {
    this.document = document;
  }
  addEventListener(type: string, listener: (event: FakeEvent) => void) {
    const list = this.listenerMap.get(type) ?? [];
    list.push(listener);
    this.listenerMap.set(type, list);
  }
  removeEventListener(type: string, listener: (event: FakeEvent) => void) {
    const list = this.listenerMap.get(type);
    if (!list) return;
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
  }
  requestAnimationFrame(callback: () => void) {
    callback();
    return 1;
  }
  dispatchEvent(event: FakeEvent): boolean {
    if (!event.target) event.target = this;
    event.currentTarget = this;
    const listeners = this.listenerMap.get(event.type);
    if (listeners) {
      for (const listener of [...listeners]) {
        if (event.immediateStopped) break;
        listener.call(this, event);
      }
    }
    event.currentTarget = null;
    return !event.defaultPrevented;
  }
}

export function createTestDocument(): FakeDocument {
  const doc = new FakeDocument();
  const window = new FakeWindow(doc);
  doc.defaultView = window;
  return doc;
}
