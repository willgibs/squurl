// The rail in a narrow window. There it folds by itself, as beside it two columns would be left, and
// slides over the page when it is asked for: by its toggle, ⌃⌘S, or items that are dragged. It goes
// once nobody is at it, and never from under a pointer or the focus.
import { modalOpen } from "@squurl/ui";
import { type RefObject, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { onResize } from "../resize.ts";
import { focusIsFree } from "./focus.ts";
import { take } from "./keys.ts";

/** The rail folds in a window narrower than this. */
export const FOLDS_UNDER = 900;
/** The rail's right edge (its inset and --sq-rail-width). */
const RAIL_END = 204;
/** A drag this close to the window's left edge asks for the rail from under it. */
const EDGE = 40;
/** The pointer may slip off the rail for so long. */
const GRACE_MS = 400;

/**
 * How the rail lies over the page: it slid in as it was asked for, it stays for who was at it as the
 * window narrowed, it slides out, or not at all.
 */
export type Over = "in" | "stays" | "out" | null;

const railOf = (shell: HTMLElement | null) =>
  shell?.querySelector<HTMLElement>(":scope > .sq-shell-rail") ?? null;

/** The pointer is on it, or the keys are in it. */
const isUsed = (rail: HTMLElement | null) =>
  !!rail && (rail.matches(":hover") || rail.querySelector(":focus-visible") !== null);

export function useNarrow(shell: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(() => window.innerWidth < FOLDS_UNDER);
  useEffect(() => {
    const el = shell.current;
    if (el) return onResize([el], () => setNarrow(el.clientWidth < FOLDS_UNDER), true);
  }, [shell]);
  return narrow;
}

export function useRailOver(
  shell: RefObject<HTMLElement | null>,
  o: {
    /** The rail has folded: only here does it lie over the page. */
    folds: boolean;
    /** The rail stands beside the page where there is room: it slides out as it folds. */
    beside: boolean;
    /** Items or files are being dragged, and the rail is what they can be dropped on. */
    dragging: boolean;
    /** Goes up each time the window goes somewhere: a row has done what it was pressed for. */
    visits: number;
  },
): { over: Over; ask(open: boolean): void } {
  const { folds, dragging } = o;
  const [lies, setLies] = useState<"in" | "stays" | null>(null);
  const [leaving, setLeaving] = useState(false);
  const isOpen = useRef(false);
  const ask = useCallback((open: boolean) => {
    if (open === isOpen.current) return;
    setLies(open ? "in" : null);
    setLeaving(!open);
  }, []);

  // As the window narrows it goes, or stays over the page for who is at it.
  const [folded, setFolded] = useState(folds);
  const [used, setUsed] = useState(false);
  if (folded !== folds) {
    setFolded(folds);
    setLies(folds && o.beside && used ? "stays" : null);
    setLeaving(folds && o.beside && !used);
  }
  useEffect(() => {
    if (folds) return;
    const look = () => setUsed(isUsed(railOf(shell.current)));
    return onResize([shell.current], look, true);
  }, [folds, shell]);

  const open = folds && lies !== null;
  isOpen.current = open;
  // Slid out (--sq-dur-bar-out), it leaves the page.
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => setLeaving(false), 180);
    return () => clearTimeout(t);
  }, [leaving]);

  // ------------------------------------------------------- who is at it

  const held = useRef(dragging);
  held.current = dragging;
  // A finger is on it only while it presses, though `:hover` holds after it: it goes by what was
  // chosen, or by a press beside it.
  const finger = useRef(false);
  useEffect(() => {
    if (!open) return;
    const rail = railOf(shell.current);
    if (!rail) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const foldIfLeft = () => {
      if (held.current || isUsed(rail)) return;
      // In a window behind others the focus does not show, but it is still there.
      if (!document.hasFocus() && rail.contains(document.activeElement)) return;
      ask(false);
    };
    const soon = (e: Event) => {
      if (e instanceof PointerEvent && e.pointerType === "touch") return;
      clearTimeout(timer);
      timer = setTimeout(foldIfLeft, GRACE_MS);
    };
    const stay = () => clearTimeout(timer);
    const heard = new AbortController();
    const { signal } = heard;
    rail.addEventListener("pointerleave", soon, { signal });
    rail.addEventListener("pointerenter", stay, { signal });
    rail.addEventListener("focusout", soon, { signal });
    // A press beside it is meant for the page.
    const onDown = (e: PointerEvent) => {
      finger.current = e.pointerType === "touch";
      if (e.target instanceof Node && !rail.contains(e.target)) ask(false);
    };
    window.addEventListener("pointerdown", onDown, { signal, capture: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || modalOpen()) return;
      if (document.querySelector("[role='menu']:not([hidden])")) return;
      take(e);
      ask(false);
    };
    window.addEventListener("keydown", onKey, { signal, capture: true });
    return () => {
      clearTimeout(timer);
      heard.abort();
    };
  }, [open, shell, ask]);

  // A row was chosen by its key: it goes. Under a pointer it waits until that has left.
  const chosen = useEffectEvent(() => {
    if (open && (finger.current || !railOf(shell.current)?.matches(":hover"))) ask(false);
  });
  const { visits } = o;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a visit is what chose.
  useEffect(() => chosen(), [visits]);

  // ------------------------------------------------------------- a drag

  // It comes as items are dragged, but not under the pointer: from there it is asked for at the
  // window's edge, or once the pointer has gone where the rail will not be.
  useEffect(() => {
    if (!folds || !dragging || !o.beside) return;
    const onMove = (e: MouseEvent) => {
      if (e.clientX > RAIL_END + 16 || e.clientX < EDGE) ask(true);
    };
    const moves = ["pointermove", "dragover"] as const;
    for (const move of moves) window.addEventListener(move, onMove, { capture: true });
    return () => {
      for (const move of moves) window.removeEventListener(move, onMove, { capture: true });
      if (!isUsed(railOf(shell.current))) ask(false);
    };
  }, [folds, dragging, o.beside, shell, ask]);

  // ------------------------------------------------------------ the keys

  // Asked for by a key, the keys are in it: on the page that shows, else on its first row.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (!open || lies === "stays" || held.current || modalOpen()) return;
    const frame = requestAnimationFrame(() => {
      const rail = railOf(shell.current);
      if (!rail || rail.matches(":hover") || rail.contains(document.activeElement)) return;
      if (!focusIsFree(".sq-shell-grid-area, .sq-shell-toolbar-wrap")) return;
      rail.querySelector<HTMLElement>("a[aria-current], a")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, lies, shell]);

  return { over: open ? lies : leaving && folds ? "out" : null, ask };
}
