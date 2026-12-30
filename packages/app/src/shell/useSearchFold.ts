// A toolbar too narrow for the search field shows a button in its place, and the field opens across
// the toolbar while it is used.
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface SearchFold {
  /** On the element that holds the button and the field. */
  root: RefObject<HTMLDivElement | null>;
  button: RefObject<HTMLButtonElement | null>;
  /** Open across a narrow toolbar. */
  opened: boolean;
  /** Only the button shows. */
  shut: boolean;
  /** Any way into the field opens it: the button, ⌘F, the palette, a chip's remove. */
  open(): void;
  /** Folds it and gives the focus back to the button. */
  close(): void;
}

export function useSearchFold(
  folded: boolean,
  input: RefObject<HTMLInputElement | null>,
): SearchFold {
  const [isOpen, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const toButton = useRef(false);
  const opened = folded && isOpen;
  const shut = folded && !isOpen;

  // Widened past the fold point, it is the field again.
  useEffect(() => {
    if (!folded) setOpen(false);
  }, [folded]);

  // A click outside or Tab out folds it. Its own menus ("+N") are not outside.
  useEffect(() => {
    const el = root.current;
    if (!opened || !el) return;
    const outside = (t: EventTarget | null) =>
      t instanceof Node && !el.contains(t) && !(t instanceof Element && t.closest(".sq-menu"));
    const onDown = (e: PointerEvent) => {
      if (outside(e.target)) setOpen(false);
    };
    const onOut = (e: FocusEvent) => {
      if (outside(e.relatedTarget)) setOpen(false);
    };
    // A double click on the button opens it with the first click; the second lands on whatever
    // now lies there (the clear button, a chip's remove) and must neither act nor take the focus.
    const onClick = (e: MouseEvent) => {
      if (e.detail > 1 && e.target !== input.current) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    el.addEventListener("focusout", onOut);
    el.addEventListener("click", onClick, true);
    el.addEventListener("mousedown", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      el.removeEventListener("focusout", onOut);
      el.removeEventListener("click", onClick, true);
      el.removeEventListener("mousedown", onClick, true);
    };
  }, [opened, input]);

  useLayoutEffect(() => {
    if (shut && toButton.current) button.current?.focus();
    toButton.current = false;
  }, [shut]);

  return {
    root,
    button,
    opened,
    shut,
    open: () => {
      if (folded) setOpen(true);
    },
    close: () => {
      toButton.current = true;
      setOpen(false);
    },
  };
}
