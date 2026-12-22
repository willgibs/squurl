/** Typing on the board: the words of a text or the title of a frame, where they stand. */

import { BOARD_TEXT_MAX } from "@squurl/api/limits";

export interface WordsHost {
  label: string;
  /** Return starts a new line; otherwise it ends the typing. */
  lines: boolean;
  typed(): void;
  /** Whether there is room for `length` characters in it. */
  fits(length: number): boolean;
  /** What was pasted, dropped or typed would have made it `length` long. None of it was taken. */
  tooLong(length: number): void;
  /** `keep` is false for Escape in a title, which puts the old one back. */
  done(keep: boolean, refocus: boolean): void;
  /** Command B. */
  bold?(): void;
}

export class WordsEditor {
  readonly el: HTMLElement;
  readonly #host: WordsHost;
  readonly #hidden: string | null;
  #over = false;
  /** Where the caret was, or what was selected, when the focus last left. */
  #caret: Range | null = null;
  /** A key at the limit is spoken of once, not for as long as it is held. */
  #told = false;

  constructor(el: HTMLElement, host: WordsHost) {
    this.el = el;
    this.#host = host;
    el.contentEditable = "plaintext-only";
    el.spellcheck = false;
    el.dataset.editing = "";
    el.setAttribute("role", "textbox");
    this.#hidden = el.getAttribute("aria-hidden");
    el.removeAttribute("aria-hidden");
    el.setAttribute("aria-label", host.label);
    if (host.lines) el.setAttribute("aria-multiline", "true");
    el.addEventListener("beforeinput", this.#onBefore);
    el.addEventListener("input", this.#onInput);
    el.addEventListener("keydown", this.#onKey);
    el.addEventListener("blur", this.#onBlur);
    el.addEventListener("focus", this.#onFocus);
    el.focus({ preventScroll: true });
    this.selectAll();
  }

  selectAll(): void {
    const range = document.createRange();
    range.selectNodeContents(this.el);
    const s = window.getSelection();
    s?.removeAllRanges();
    s?.addRange(range);
  }

  read(): string {
    return [...this.#text().replace(/\u00a0/g, " ")].slice(0, BOARD_TEXT_MAX).join("");
  }

  #text(): string {
    if (!this.#host.lines) return this.el.textContent ?? "";
    // innerText, because an editor may end lines with <br> or <div>, not "\n".
    // biome-ignore lint/performance/useDomNodeTextContent: line breaks need rendered text
    return this.el.innerText.replace(/\n$/, "");
  }

  end(): void {
    this.#over = true;
    const { el } = this;
    el.removeEventListener("beforeinput", this.#onBefore);
    el.removeEventListener("input", this.#onInput);
    el.removeEventListener("keydown", this.#onKey);
    el.removeEventListener("blur", this.#onBlur);
    el.removeEventListener("focus", this.#onFocus);
    for (const name of [
      "contenteditable",
      "role",
      "aria-label",
      "aria-multiline",
      "data-editing",
    ]) {
      el.removeAttribute(name);
    }
    if (this.#hidden) el.setAttribute("aria-hidden", this.#hidden);
    if (el.contains(window.getSelection()?.anchorNode ?? null))
      window.getSelection()?.removeAllRanges();
  }

  /** Refuses more than there is room for before any of it is in the text, rather than losing its end. */
  #onBefore = (e: InputEvent): void => {
    if (e.isComposing || !e.inputType.startsWith("insert")) return;
    const coming = e.data ?? e.dataTransfer?.getData("text/plain") ?? "";
    const goes = window.getSelection()?.toString() ?? "";
    const length = [...this.#text()].length - [...goes].length + [...coming].length;
    if (coming === "" || this.#host.fits(length)) return;
    e.preventDefault();
    if (e.inputType === "insertText" && this.#told) return;
    this.#told = true;
    this.#host.tooLong(length);
  };

  #onInput = (): void => this.#host.typed();

  #onKey = (e: KeyboardEvent): void => {
    // Every key is the text's while it is typed; the board's own keys wait.
    e.stopPropagation();
    // An input method owns Return and Escape while it composes (keyCode 229 in older WebKit).
    if (e.isComposing || e.keyCode === 229) return;
    const command = e.metaKey || e.ctrlKey;
    if (e.key === "Escape") {
      e.preventDefault();
      this.#host.done(this.#host.lines, true);
    } else if (e.key === "Enter" && (command || !this.#host.lines)) {
      e.preventDefault();
      this.#host.done(true, true);
    } else if (command && e.key.toLowerCase() === "b" && this.#host.bold) {
      e.preventDefault();
      this.#host.bold();
    }
  };

  /** Back from a menu or the colors: WebKit would put the caret before the first word. */
  #onFocus = (): void => {
    const [caret, s] = [this.#caret, window.getSelection()];
    this.#caret = null;
    if (!caret || !s || !this.el.contains(caret.startContainer)) return;
    s.removeAllRanges();
    s.addRange(caret);
  };

  #onBlur = (e: FocusEvent): void => {
    if (this.#over) return;
    const s = window.getSelection();
    const now = s?.rangeCount ? s.getRangeAt(0) : null;
    // A popup that took the focus may have taken the selection with it: then the last one counts.
    if (now && this.el.contains(now.startContainer)) this.#caret = now.cloneRange();
    // The board's own controls (the type bar) act on the words without ending them.
    const to = e.relatedTarget as Element | null;
    if (to?.closest?.("[data-board-keep]") || pressedKeep) return;
    this.#host.done(true, false);
  };
}

// WebKit gives no focus to a pressed button, so a blur does not say where it went.
let pressedKeep = false;
if (typeof document !== "undefined") {
  document.addEventListener(
    "pointerdown",
    (e) => {
      pressedKeep = (e.target as Element | null)?.closest?.("[data-board-keep]") != null;
    },
    true,
  );
}
