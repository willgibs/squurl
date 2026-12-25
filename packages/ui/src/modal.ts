// What stands over the library, and the one place that answers whether it is up. From the top:
// the consent panel (the pairing prompt, an alert dialog), modal panels (`data-sq-modal`:
// Settings), and the other modal surfaces (`aria-modal="true"`: the command palette, the focused
// view). How they stack is in tokens.css (`--sq-layer-*`).
import {
  createContext,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePart } from "./lazy.ts";
import { popupPart } from "./popupPart.tsx";

/** How far down to look. Each level takes in the levels above it. */
export type ModalLevel = "consent" | "panel" | "surface";

export const MODAL_SELECTOR: Readonly<Record<ModalLevel, string>> = {
  consent: "[role='alertdialog']",
  panel: "[role='alertdialog'], [data-sq-modal]",
  surface: "[role='alertdialog'], [data-sq-modal], [aria-modal='true']",
};

/**
 * Whether something modal is on screen at `level`:
 * - `"consent"`: a consent prompt (the pairing panel). Settings neither opens, closes nor takes
 *   Escape under one.
 * - `"panel"`, the default: a consent prompt or a modal panel (Settings). The library is locked:
 *   no shortcut, paste, drop, drag or grid key acts on it, wherever focus happens to be, and
 *   Cmd+K and Cmd+N do nothing.
 * - `"surface"`: any modal surface, the command palette and the focused view too. A menu or
 *   popover that is open when one appears closes (`useCloseOnModal`).
 */
export function modalOpen(
  level: ModalLevel = "panel",
  root: Pick<ParentNode, "querySelectorAll"> = document,
): boolean {
  return upAt(level, root).length > 0;
}

/** The modal surface that is up, the one in front where there are several. */
export function topModal(): HTMLElement | null {
  const up = upAt("surface", document).at(-1);
  return up instanceof HTMLElement ? up : null;
}

/**
 * The modal elements at `level` that are up: not inside anything inert or hidden. The palette
 * stays mounted while closed, inert, so being in the page is not being open.
 */
function upAt(level: ModalLevel, root: Pick<ParentNode, "querySelectorAll">): Element[] {
  return Array.from(root.querySelectorAll(MODAL_SELECTOR[level])).filter(
    (el) => el.closest("[inert], [hidden]") === null,
  );
}

/**
 * While `open`, calls `close` as soon as a modal surface comes up that was not up when it
 * opened: a menu or popover never stays over Settings, the palette or the pairing panel, and one
 * opened inside Settings stays until the pairing panel comes up over it.
 */
export function useCloseOnModal(open: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const before = new Set(upAt("surface", document));
    const watch = new MutationObserver(() => {
      if (upAt("surface", document).every((el) => before.has(el))) return;
      watch.disconnect();
      latest.current();
    });
    // The focused view stays mounted and becomes a dialog, and the palette stays mounted and
    // stops being inert, so attributes count as well as nodes.
    watch.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["role", "aria-modal", "data-sq-modal", "inert", "hidden"],
    });
    return () => watch.disconnect();
  }, [open]);
}

interface PopupRootProps<D> {
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onOpenChange?: ((open: boolean, details: D) => void) | undefined;
}

/** The open menus' own ways to close (`usePopupRoot` with `menu`). */
const openMenus = new Set<() => void>();

/** The menus and popovers that are open, the last one opened at the end. */
const openPopups = new Set<object>();

/** Whether the person has gone on to something else since the menu or popover around it opened. */
type MovedOn = () => boolean;
export const PopupMovedOn = createContext<MovedOn>(() => false);

/** Has the focus, and is not in a popup that is itself on its way out. */
const isElsewhere = (el: Element | null): el is Element =>
  !!el && el !== document.body && el.closest("[data-closed], [data-ending-style]") === null;
const TYPED_IN =
  "input, textarea, [contenteditable]:not([contenteditable='false']), [role='textbox']";

type FocusTarget = boolean | HTMLElement | null | undefined;
/**
 * Where focus goes when a menu or popover closes: an element, or a function that names one. The
 * function is always asked, once; `movedOn` says that nothing it names will be focused, so one
 * that moves focus itself must not.
 */
export type FinalFocus<How> =
  | boolean
  | RefObject<HTMLElement | null>
  | ((how: How, movedOn: boolean) => FocusTarget);

/**
 * The `finalFocus` for Base UI's popup. A popup gives focus back when it has left the page, some
 * 100 ms after it closed. By then the person can have opened the next menu, which closes when it
 * loses focus, or be typing in a field. Base UI looks where focus has gone only when no target is
 * named, and does not see a menu that has just opened and has no focus yet, so this does.
 */
export function useFinalFocus<How>(
  target: FinalFocus<How> = true,
): boolean | ((how: How) => FocusTarget) {
  const movedOn = useContext(PopupMovedOn);
  if (target === false) return false;
  return (how) => {
    // With no target named, anything that has the focus by then keeps it.
    const moved = movedOn() || (target === true && isElsewhere(document.activeElement));
    if (target === true) return !moved;
    const to = typeof target === "function" ? target(how, moved) : target.current;
    return moved ? false : to;
  };
}

/** `fn` on the next frame, or 100 ms later in a window that gets no frames (covered, out). */
function nextFrame(fn: () => void): void {
  const run = () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    fn();
  };
  const frame = requestAnimationFrame(run);
  const timer = setTimeout(run, 100);
}

/**
 * Closes every open menu and then calls `then`: at once when none is open, else once they are gone
 * and have given focus back (a second at most), or a command that moves focus would lose it to
 * the grid or the menu's trigger. Popovers stay: they are forms, not menus.
 */
export function closeMenus(then: () => void): void {
  const up = () => document.querySelector("[role='menu']") !== null;
  for (const close of [...openMenus]) close();
  if (!up()) {
    then();
    return;
  }
  const started = performance.now();
  const whenGone = () => {
    if (up() && performance.now() - started < 1000) nextFrame(whenGone);
    // A menu hands focus back just after it has left the page.
    else nextFrame(then);
  };
  nextFrame(whenGone);
}

/** What Base UI says with a change, for one that is made before its Root is here. */
function earlyChange<D>(reason: string, event: Event): D {
  const nothing = () => {};
  return {
    reason,
    event,
    trigger: undefined,
    cancel: nothing,
    allowPropagation: nothing,
    preventUnmountOnClose: nothing,
    isCanceled: false,
    isPropagationAllowed: false,
  } as D;
}

/** A menu or a popover as its trigger and its content share it. */
export interface PopupRoot<D = never, A = unknown> {
  open: boolean;
  onOpenChange: (open: boolean, details: D) => void;
  actionsRef: RefObject<A | null>;
  /**
   * Base UI's Root is here. It stands with the content, whose code comes after the first screen
   * (popupPart.tsx); until then the trigger's presses are `press`ed here, and `open` keeps them.
   */
  rooted: boolean;
  setRooted: (here: boolean) => void;
  /** Opens it, or takes that back. `key`: from the keyboard, so a menu opens on its first row. */
  press: (trigger: HTMLElement, event: Event, key?: boolean) => void;
  /** Whose press is kept. */
  pressed: RefObject<{ trigger: HTMLElement; key: boolean } | null>;
  /** It is wanted, and its code could not be fetched so far. */
  late: boolean;
  movedOn: MovedOn;
  /** What was chosen in it takes the focus itself (`MenuItem`'s `takesFocus`). */
  takeFocus: () => void;
}

/**
 * For a menu or a popover: follows whether it is open (controlled or not) and closes it
 * through Base UI's own actions when a modal surface opens over it, so its `onOpenChange` hears
 * of it as of any other close. With `menu`, `closeMenus` closes it the same way. The caller's
 * `actionsRef`, if any, is the one passed on. `movedOn` is for what is in it (`PopupMovedOn`).
 */
export function usePopupRoot<D, A extends { close: () => void }>(
  props: PopupRootProps<D>,
  actionsRef: RefObject<A | null> | undefined,
  menu = false,
): PopupRoot<D, A> {
  const own = useRef<A | null>(null);
  const actions = actionsRef ?? own;
  const [tracked, setTracked] = useState(props.defaultOpen ?? false);
  const [rooted, setRooted] = useState(false);
  const pressed = useRef<{ trigger: HTMLElement; key: boolean } | null>(null);
  const handler = useRef(props.onOpenChange);
  handler.current = props.onOpenChange;
  const onOpenChange = useCallback((next: boolean, details: D) => {
    handler.current?.(next, details);
    setTracked(next);
  }, []);
  const open = props.open ?? tracked;
  const now = useRef({ open, rooted });
  now.current = { open, rooted };
  const press = useCallback(
    (trigger: HTMLElement, event: Event, key = false) => {
      const next = !now.current.open;
      pressed.current = next ? { trigger, key } : null;
      onOpenChange(next, earlyChange("trigger-press", event));
    },
    [onOpenChange],
  );
  const close = useCallback(() => {
    if (now.current.rooted) actions.current?.close();
    else onOpenChange(false, earlyChange("imperative-action", new Event("close")));
  }, [actions, onOpenChange]);
  useCloseOnModal(open, close);
  useEffect(() => {
    if (!menu || !open) return;
    openMenus.add(close);
    return () => {
      openMenus.delete(close);
    };
  }, [menu, open, close]);

  // Asked for before its code is here: that is fetched at once. What would close it if it were
  // open takes the asking back, so nothing opens over what a person has gone on to.
  const waiting = open && !rooted;
  usePart(popupPart, waiting);
  useEffect(() => {
    if (!waiting) return;
    const leave = (reason: string, e: Event) => onOpenChange(false, earlyChange(reason, e));
    const onPointerDown = (e: PointerEvent) => {
      if (!pressed.current?.trigger.contains(e.target as Node)) leave("outside-press", e);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab") leave("focus-out", e);
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      leave("escape-key", e);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [waiting, onOpenChange]);

  const seen = useRef<{ popups: Set<object>; modals: Set<Element> } | null>(null);
  const taken = useRef(false);
  const takeFocus = useCallback(() => {
    taken.current = true;
  }, []);
  useEffect(() => {
    if (!open) return;
    taken.current = false;
    const me = {};
    openPopups.add(me);
    seen.current = { popups: new Set(openPopups), modals: new Set(upAt("surface", document)) };
    return () => {
      openPopups.delete(me);
    };
  }, [open]);
  const movedOn = useCallback(() => {
    if (taken.current) return true;
    const before = seen.current;
    if (!before) return false;
    return (
      (isElsewhere(document.activeElement) && document.activeElement.matches(TYPED_IN)) ||
      [...openPopups].some((p) => !before.popups.has(p)) ||
      upAt("surface", document).some((el) => !before.modals.has(el))
    );
  }, []);
  return {
    open,
    onOpenChange,
    actionsRef: actions,
    rooted,
    setRooted,
    press,
    pressed,
    late: waiting && popupPart.failed(),
    movedOn,
    takeFocus,
  };
}

/**
 * For whoever draws Base UI's Root, whether that is open. It is closed in its first commit, before
 * anything is painted, so a menu that was asked for before its code came opens like any other. A
 * press of the keyboard is given to the trigger again once that hears Base UI: a menu opens on its
 * first row then, and at once.
 */
export function useRootOpen(root: Pick<PopupRoot, "open" | "setRooted" | "pressed">): boolean {
  const { open, setRooted, pressed } = root;
  const [step, setStep] = useState<"new" | "pressing" | "here">("new");
  useLayoutEffect(() => {
    setRooted(true);
    return () => setRooted(false);
  }, [setRooted]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what is open as the Root comes in
  useLayoutEffect(() => {
    if (step === "here") return;
    const was = open ? pressed.current : null;
    if (step === "new" && was?.key) {
      setStep("pressing");
      return;
    }
    pressed.current = null;
    if (step === "pressing") was?.trigger.click();
    setStep("here");
  }, [step]);
  return step === "here" && open;
}

/**
 * The layer a menu or popover opens on: over the library, or, inside a modal panel or dialog
 * (which provide `"modal"`), over that panel and still under the consent panel.
 */
export const PopupLayer = createContext<"library" | "modal">("library");

/** The class that puts a menu's or a popover's positioner on its layer. */
export function usePopupLayerClass(): string {
  return useContext(PopupLayer) === "modal" ? "sq-layer-modal-popup" : "sq-layer-popup";
}
