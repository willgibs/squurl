// One rule for every field that renames in place (a collection's, a tag's): Return saves, Escape
// cancels, and losing focus does what Return does when the name can be saved. When it cannot
// (empty, unchanged, in use), losing focus closes the field and the old name stays, with no
// message left on screen. No field stays open without focus.
import { type FocusEvent, type KeyboardEvent, useRef, useState } from "react";

/** What a name answers: null when the field may close (saved, unchanged, or refused with a
 * notice), or the sentence saying why the name cannot be saved. */
export type RenameAnswer = string | null;

/** Why the field closes: Return saved, Escape canceled, or focus left. */
export type RenameClose = "kept" | "canceled" | "left";

export interface RenameRule {
  /** Return, or losing focus: judge the text and save it when it can be saved. */
  keep(text: string): RenameAnswer | Promise<RenameAnswer>;
  /** The field closes; once only. */
  close(how: RenameClose): void;
  /** The sentence under the field while it has focus; null takes it away. */
  say(message: string | null): void;
}

export interface RenameSession {
  /** A key in the field: true when the rule took it (the caller prevents its default). */
  key(key: string, repeat: boolean, text: string): boolean;
  /** The field lost focus. */
  blur(text: string): void;
}

/**
 * The rule as a small machine, free of the DOM so each case can be tested: one save at a time
 * (a held Return or a second press sends nothing more), and a field that has closed takes nothing.
 * `rule` is read at each step, so the caller's latest callbacks are used.
 */
export function renameSession(rule: () => RenameRule): RenameSession {
  let closed = false;
  let sending = false;
  let blurred = false;
  const close = (how: RenameClose) => {
    if (closed) return;
    closed = true;
    rule().close(how);
  };
  const answered = (answer: RenameAnswer) => {
    sending = false;
    if (closed) return;
    // Focus has left: a name that cannot be saved closes the field, with no message.
    if (answer === null || blurred) close(blurred ? "left" : "kept");
    else rule().say(answer);
  };
  const send = (text: string) => {
    sending = true;
    let answer: RenameAnswer | Promise<RenameAnswer>;
    try {
      answer = rule().keep(text);
    } catch {
      answer = null;
    }
    if (answer instanceof Promise) answer.then(answered, () => answered(null));
    else answered(answer);
  };
  return {
    key(key, repeat, text) {
      if (key === "Enter") {
        if (!repeat && !sending && !closed) send(text);
        return true;
      }
      if (key === "Escape") {
        close("canceled");
        return true;
      }
      return false;
    },
    blur(text) {
      if (closed) return;
      blurred = true;
      // A Return on its way: its answer closes the field.
      if (!sending) send(text);
    },
  };
}

/**
 * Until the Return that kept a name is let go, its repeats reach nothing: the field has closed and
 * focus has moved (to the pencil, to the card), which a repeat would press or open.
 */
function swallowHeldReturn(): void {
  const stop = (e: globalThis.KeyboardEvent) => {
    if (e.key !== "Enter" || !e.repeat) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const end = (e: Event) => {
    if (e instanceof globalThis.KeyboardEvent && e.key !== "Enter") return;
    window.removeEventListener("keydown", stop, true);
    window.removeEventListener("keyup", end, true);
    window.removeEventListener("blur", end);
  };
  window.addEventListener("keydown", stop, true);
  window.addEventListener("keyup", end, true);
  window.addEventListener("blur", end);
}

export interface RenameField {
  /** The sentence to show under the field, or null. */
  message: string | null;
  onKeyDown(e: KeyboardEvent<HTMLInputElement>): void;
  onBlur(e: FocusEvent<HTMLInputElement>): void;
  /** The person typed: the sentence goes until the next Return. */
  typed(): void;
}

/** The rule for one open field; a field that opens again is a new component, so a new session. */
export function useRenameField(rule: Omit<RenameRule, "say">): RenameField {
  const [message, setMessage] = useState<string | null>(null);
  const latest = useRef(rule);
  latest.current = rule;
  const [session] = useState(() =>
    renameSession(() => ({
      keep: (text) => latest.current.keep(text),
      close: (how) => {
        setMessage(null);
        latest.current.close(how);
      },
      say: setMessage,
    })),
  );
  return {
    message,
    onKeyDown(e) {
      if (e.key === "Enter" && !e.repeat) swallowHeldReturn();
      if (!session.key(e.key, e.repeat, e.currentTarget.value)) return;
      e.preventDefault();
      // Escape leaves the field, never what holds it (Settings, a dialog).
      e.stopPropagation();
    },
    onBlur(e) {
      session.blur(e.currentTarget.value);
    },
    typed() {
      setMessage(null);
    },
  };
}
