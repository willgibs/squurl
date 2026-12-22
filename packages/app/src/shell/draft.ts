// A text field over a stored value (the Inspector's title and note): the person's text is never
// lost to a change made elsewhere, and a save is never shown as done before the core confirms it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface Draft {
  text: string;
  set(text: string): void;
  /** Editing starts (the field takes focus): what it opened with is what a save compares to. */
  begin(): void;
  /** Saves the text if the person changed it; resolves when the core answered. */
  commit(): Promise<void>;
  /** Puts back the stored text (the text the field opened with, unless it changed elsewhere). */
  cancel(): void;
}

/**
 * Holds the person's text while the field is focused, while its save is on its way and after a
 * save was refused; otherwise the field follows the stored value (another window, an agent).
 * `key` names the record: a new one starts afresh. A change is one that differs from what the
 * field opened with, so leaving an untouched field never reverts a change made elsewhere.
 */
export function useDraft(
  value: string,
  key: unknown,
  save: (text: string) => Promise<void>,
): Draft {
  const [text, setText] = useState(value);
  const [released, setReleased] = useState(0);
  const opened = useRef<string | null>(null);
  const holding = useRef(false);
  const latest = useRef(value);
  latest.current = value;
  const textRef = useRef(text);
  textRef.current = text;
  const saveRef = useRef(save);
  saveRef.current = save;
  const keyRef = useRef(key);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `released` re-runs the follow.
  useEffect(() => {
    if (keyRef.current !== key) {
      keyRef.current = key;
      opened.current = null;
      holding.current = false;
      setText(value);
    } else if (!holding.current && opened.current === null) setText(value);
  }, [key, value, released]);

  const begin = useCallback(() => {
    if (opened.current === null)
      opened.current = holding.current ? latest.current : textRef.current;
  }, []);

  const commit = useCallback(async () => {
    const from = opened.current ?? latest.current;
    opened.current = null;
    const next = textRef.current;
    if (next === from && !holding.current) {
      setText(latest.current);
      return;
    }
    if (next === latest.current) {
      holding.current = false;
      return;
    }
    holding.current = true;
    const forKey = keyRef.current;
    try {
      await saveRef.current(next);
      if (keyRef.current !== forKey || opened.current !== null) return;
      holding.current = false;
      // The caller has taken the saved record by now: the field follows it again.
      setReleased((n) => n + 1);
    } catch {
      // Refused: the text stays in the field (the caller says why); the next commit tries again.
    }
  }, []);

  const cancel = useCallback(() => {
    // The stored value: the text it opened with, or what another window or an agent made it since.
    const back = latest.current;
    opened.current = null;
    holding.current = false;
    // The blur that follows commits what is in the field now: make that the text put back.
    textRef.current = back;
    setText(back);
  }, []);

  return { text, set: setText, begin, commit, cancel };
}

/** A text area that grows with its text, one line at least, at whatever width it has. */
export function useGrow(text: string): (el: HTMLTextAreaElement | null) => void {
  const node = useRef<HTMLTextAreaElement | null>(null);
  const watch = useRef<ResizeObserver | null>(null);
  const fit = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the text changes the height.
  useLayoutEffect(() => fit(node.current), [fit, text]);
  return useCallback(
    (el: HTMLTextAreaElement | null) => {
      node.current = el;
      fit(el);
      watch.current?.disconnect();
      if (!el || typeof ResizeObserver === "undefined") return;
      // Its lines break anew as its width changes (the window, the Inspector hidden or shown).
      let width = el.clientWidth;
      watch.current = new ResizeObserver(() => {
        if (el.clientWidth === width) return;
        width = el.clientWidth;
        fit(el);
      });
      watch.current.observe(el);
    },
    [fit],
  );
}
