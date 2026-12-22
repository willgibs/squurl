/** Typing on the board: the words of a text or the title of a frame, where they stand. */

import { BOARD_TEXT_MAX } from "@squurl/api/limits";

export interface WordsHost {
  label: string;
  /** Return starts a new line; otherwise it ends the typing. */
  lines: boolean;
  typed(): void;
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
    el.addEventListener("input", this.#onInput);
    el.addEventListener("keydown", this.#onKey);
    el.addEventListener("blur", this.#onBlur);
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
    el.removeEventListener("input", this.#onInput);
    el.removeEventListener("keydown", this.#onKey);
    el.removeEventListener("blur", this.#onBlur);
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

  #onBlur = (e: FocusEvent): void => {
    if (this.#over) return;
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
