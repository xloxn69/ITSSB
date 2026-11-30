import { h } from "./views.js";
import { retainComposition } from "./render.js";

type Mode = "upper" | "lower" | "symbols" | "accents";
interface EditorState { mode: Mode; confirmClear: boolean }
const states = new WeakMap<HTMLElement, EditorState>();
const layouts: Record<Mode, string[]> = {
  upper: ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"],
  lower: ["qwertyuiop", "asdfghjkl", "zxcvbnm"],
  symbols: ["1234567890", "'-_/.,:;()", "!?@#+&="],
  accents: ["áàâäæçéèêë", "íìîïñóòôöœ", "úùûüýÿß"],
};

/** Limits use the same UTF-16 length as the existing form, without cutting a surrogate pair. */
export function boundedText(text: string, max: number): string {
  const result = text.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(result) ? result.slice(0, -1) : result;
}

function boundaries(text: string): number[] {
  const segments = typeof Intl.Segmenter === "function"
    ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map(part => part.segment)
    : [...text];
  const result = [0];
  for (const segment of segments) result.push(result[result.length - 1]! + segment.length);
  return result;
}

export function editText(value: string, start: number, end: number, insert: string, max: number) {
  const text = boundedText(insert, Math.max(0, max - (value.length - (end - start))));
  return { value: value.slice(0, start) + text + value.slice(end), caret: start + text.length };
}

/** One real text field per editor: native caret/selection and physical/alternative input remain usable. */
export function textKeyboard(value: string, onChange: (value: string) => void, max: number,
  context: string, label: string): HTMLElement {
  const id = `text-editor-${context}`;
  const previous = document.getElementById(id);
  const state = (previous && states.get(previous)) || { mode: "upper", confirmClear: false };
  const root = h("div", { class: "keyboard", key: context });
  root.id = id;
  states.set(root, state);
  const current = () => document.getElementById(id) ?? root;
  const field = () => current().querySelector<HTMLInputElement>("input")!;
  const input = document.createElement("input");
  retainComposition(input);
  input.type = "text";
  input.className = "keyboard-input";
  input.value = value;
  input.maxLength = max;
  input.inputMode = "none";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("aria-label", label);
  input.oninput = event => {
    const target = event.currentTarget as HTMLInputElement;
    if (event instanceof InputEvent && event.isComposing) return;
    state.confirmClear = false;
    onChange(boundedText(target.value, max));
  };
  const refresh = () => {
    const live = current();
    live.querySelector(".keyboard-keys")?.replaceWith(keys());
    const count = live.querySelector(".keyboard-count")!;
    count.textContent = state.confirmClear ? "Clear all? Tap Confirm clear." : `${max - field().value.length} left`;
  };
  const apply = (insert: string, deleting = false) => {
    const target = field();
    let start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? start;
    if (deleting && start === end) start = boundaries(target.value).filter(offset => offset < start).at(-1) ?? 0;
    const next = editText(target.value, start, end, insert, max);
    state.confirmClear = false;
    target.value = next.value;
    target.focus({ preventScroll: true });
    target.setSelectionRange(next.caret, next.caret);
    onChange(next.value);
  };
  const move = (forward: boolean) => {
    const target = field();
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? start;
    const offsets = boundaries(target.value);
    const nextOffset = start !== end ? (forward ? end : start)
      : forward ? offsets.find(offset => offset > end) ?? end : offsets.filter(offset => offset < start).at(-1) ?? 0;
    target.focus({ preventScroll: true });
    target.setSelectionRange(nextOffset, nextOffset);
    state.confirmClear = false;
    refresh();
  };
  const control = (title: string, action: () => void, accessible = title) => {
    const button = h("button", { class: "key", key: title, onclick: action, label: accessible }, title);
    // Preserve the text selection while tapping virtual keys. Keyboard activation still works.
    button.onpointerdown = event => event.preventDefault();
    return button;
  };
  const setMode = (mode: Mode) => { state.mode = mode; state.confirmClear = false; refresh(); };
  const keys = (): HTMLElement => h("div", { class: "keyboard-keys" },
    ...layouts[state.mode].map((row, index) => h("div", { class: "keys" },
      ...[...row].map(char => control(char, () => apply(char))),
      ...(index === 2 ? [
        control("a/A", () => setMode(state.mode === "lower" ? "upper" : "lower"), "Lowercase or uppercase letters"),
        control("123", () => setMode(state.mode === "symbols" ? "upper" : "symbols"), "Numbers and punctuation"),
        control("é", () => setMode(state.mode === "accents" ? "upper" : "accents"), "Accented letters"),
      ] : []))),
    h("div", { class: "keys keyboard-actions" },
      control("Space", () => apply(" ")),
      control("←", () => move(false), "Move cursor left"),
      control("→", () => move(true), "Move cursor right"),
      control("Delete", () => apply("", true), "Delete previous character or selection"),
      control(state.confirmClear ? "Confirm clear" : "Clear", () => {
        if (field().value.length > 12 && !state.confirmClear) { state.confirmClear = true; refresh(); return; }
        const target = field();
        target.setSelectionRange(0, target.value.length);
        apply("");
      }, state.confirmClear ? "Confirm clear text" : "Clear text")));
  root.append(h("div", { class: "keyboard-entry" }, h("div", { class: "keyboard-meta" },
    h("span", {}, label), h("span", { class: "keyboard-count" },
      state.confirmClear ? "Clear all? Tap Confirm clear." : `${max - value.length} left`)), input), keys());
  return root;
}
