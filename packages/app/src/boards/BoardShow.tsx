// A board shown to someone. The canvas takes the camera from frame to frame (present.ts there); this
// is what lies over it meanwhile: a sheet of nothing that has the keys and the pointer, so that the
// board cannot be changed, and a small bar that is there while the pointer moves.
import {
  type BoardView,
  canPresent,
  nameOf,
  type PresentingState,
  type PresentStep,
} from "@squurl/canvas";
import { Glass, Icon, IconButton, modalOpen, Tooltip } from "@squurl/ui";
import { ChevronLeft, ChevronRight, Play, X } from "lucide-react";
import {
  type ReactElement,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { HostServices } from "../host.ts";
import { usePaletteCommands } from "../palette/registry.ts";
import { isMeta, take } from "../shell/keys.ts";
import type { BoardDrawing } from "./draw.tsx";
import { SHOW_HELP, showEnd, showStop } from "./openWords.ts";
import { STILL_MS } from "./useStillness.ts";

/** P by its place: with Option, what it types is another letter. */
const P = 80;
/** A press that moves so far is no click. */
const CLICK_PX = 5;
/** The pointer stays so long as the show begins. */
const FIRST_MS = 900;
/** The names of what is on a stop that a screen reader can go through. */
const NAMES_MOST = 100;
const NEARER = 1.5;
/** Where the window's own buttons are, from its top left corner. */
const BUTTONS = { w: 92, h: 52 };

const STEPS: Record<string, PresentStep | undefined> = {
  ArrowRight: "next",
  ArrowDown: "next",
  PageDown: "next",
  Enter: "next",
  ArrowLeft: "back",
  ArrowUp: "back",
  PageUp: "back",
  Home: "first",
  End: "last",
};

export interface BoardShowProps {
  view: BoardView;
  drawing: BoardDrawing;
  /** The board's name. */
  name: string;
  /** Nothing is over the board, and it is not on its way out. */
  ready: boolean;
  /** Fades the window's own buttons; absent where it has none. */
  hideWindowButtons?: HostServices["hideWindowButtons"];
  /** Hears of the show's start and of its end. */
  presentingBoard?: HostServices["presentingBoard"];
}

/** The key that begins a show, and the show itself while there is one. */
export function BoardShow(p: BoardShowProps): ReactElement | null {
  const { view, ready } = p;
  const state = useSyncExternalStore(view.subscribe, () => view.state.presenting);
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (!isMeta(e) || !e.altKey || e.shiftKey || e.keyCode !== P) return;
    if (state) {
      if (modalOpen("consent")) return;
      take(e);
      view.presenting.end();
    } else if (ready && !modalOpen("surface") && canPresent(view.engine.doc)) {
      take(e);
      view.present();
    }
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
  // View › Present, and the palette's.
  usePaletteCommands([
    {
      id: "board.present",
      label: "Present",
      keywords: ["show", "slideshow", "play", "frames"],
      shortcut: ["⌥", "⌘", "P"],
      icon: Play,
      available: () => ready && canPresent(view.engine.doc),
      run: () => void view.present(),
    },
  ]);
  // The board left, or an item came over it.
  useEffect(() => {
    if (!ready) view.presenting.end();
  }, [ready, view]);
  return state ? <Show {...p} state={state} /> : null;
}

function Show(p: BoardShowProps & { state: PresentingState }): ReactElement {
  const { view, drawing, state } = p;
  const show = view.presenting;
  const sheet = useRef<HTMLDivElement>(null);
  /** The pointer is in use: it shows, and once it has moved the bar does too. */
  const [awake, setAwake] = useState<"pointer" | "bar" | null>("pointer");
  /** Which end was gone past, until the next step. */
  const [end, setEnd] = useState<PresentStep | null>(null);

  /** Where the pointer was last. */
  const seen = useRef({ x: Number.NaN, y: Number.NaN });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sleep = useEffectEvent(() => {
    const bar = sheet.current?.querySelector(".sq-board-show-bar");
    const { x, y } = seen.current;
    // Over the window's own buttons, too: they go and come with the pointer.
    const atButtons = p.hideWindowButtons && x < BUTTONS.w && y < BUTTONS.h;
    if (atButtons || bar?.matches(":hover, :focus-within")) wake("bar");
    else setAwake(null);
  });
  const wake = (as: "pointer" | "bar", ms: number = STILL_MS) => {
    setAwake(as);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => sleep(), ms);
  };
  const begin = useEffectEvent(() => wake("pointer", FIRST_MS));
  useEffect(() => {
    begin();
    return () => clearTimeout(timer.current);
  }, []);

  const { hideWindowButtons, presentingBoard } = p;
  useEffect(() => hideWindowButtons?.(awake === null), [hideWindowButtons, awake]);
  useEffect(() => () => hideWindowButtons?.(false), [hideWindowButtons]);
  useEffect(() => {
    presentingBoard?.(true);
    return () => presentingBoard?.(false);
  }, [presentingBoard]);

  // It has the keys for as long as it lasts; then the board has them again.
  useLayoutEffect(() => {
    sheet.current?.focus({ preventScroll: true });
    return () => view.root.focus({ preventScroll: true });
  }, [view]);

  const step = (to: PresentStep) => {
    const went = show.step(to);
    setEnd(went ? null : to);
    if (!went) wake("bar");
  };

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || modalOpen("consent")) return;
    // Its own buttons are pressed with these.
    const pressed = e.target instanceof Element && e.target.closest("button");
    if (e.key === "Tab") {
      wake("bar");
      return;
    }
    if (isMeta(e)) {
      if (e.altKey || (e.metaKey && e.ctrlKey)) return;
      if (e.key === "=" || e.key === "+") show.zoomBy(NEARER, undefined, true);
      else if (e.key === "-") show.zoomBy(1 / NEARER, undefined, true);
      else if (e.key === "0") show.whole();
      // Select All would take the page's words.
      else if (e.key !== "a") return;
      take(e);
      return;
    }
    if (e.key === "Escape") {
      take(e);
      show.end();
      return;
    }
    if (pressed && (e.key === " " || e.key === "Enter")) return;
    const to = e.key === " " ? (e.shiftKey ? "back" : "next") : STEPS[e.key];
    // Also what means nothing here: Delete would go back a page.
    take(e);
    // Held down it would race through.
    if (to && !e.repeat) step(to);
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  // A pinch looks closer, and two fingers move about there: not heard passively, or the page would
  // zoom as well.
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    const at = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const k = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) {
        const by = Math.min(25, Math.max(-25, e.deltaY * k));
        show.zoomBy(Math.exp(-by * 0.01), at(e));
      } else show.pan(-e.deltaX * k, -e.deltaY * k);
    };
    let scale = 1;
    const onPinch = (e: Event & { scale?: number; clientX?: number; clientY?: number }) => {
      e.preventDefault();
      if (e.type === "gesturestart") scale = 1;
      else if (e.scale) {
        show.zoomBy(e.scale / scale, at({ clientX: e.clientX ?? 0, clientY: e.clientY ?? 0 }));
        scale = e.scale;
      }
    };
    const pinches = ["gesturestart", "gesturechange"] as const;
    el.addEventListener("wheel", onWheel, { passive: false });
    for (const name of pinches) el.addEventListener(name, onPinch as EventListener);
    return () => {
      el.removeEventListener("wheel", onWheel);
      for (const name of pinches) el.removeEventListener(name, onPinch as EventListener);
    };
  }, [show]);

  // What moves on the stop that is shown moves, without a sound, until the next one is there.
  const { things, there } = state;
  useEffect(() => {
    if (there) drawing.play(new Set(things));
  }, [drawing, things, there]);
  useEffect(() => () => drawing.play(null), [drawing]);

  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const { doc } = view.engine;
  const names = things.slice(0, NAMES_MOST).flatMap((id) => {
    const n = doc.get(id);
    const item = n && doc.itemOf(n);
    return n && !n.arrow ? [[id, nameOf(n, item && drawing.name(item))] as const] : [];
  });
  const { step: part, steps: parts } = state;
  const said = showStop(
    state.title,
    state.at,
    state.of,
    part > 0 ? { at: part, of: parts } : undefined,
  );
  const [atFirst, atLast] = [state.at === 1 && part === 0, state.at === state.of && part === parts];
  const button = (label: string, keys: string[], icon: typeof X, act: () => void, off = false) => (
    <Tooltip content={label} keys={keys}>
      <IconButton label={label} tone="on-glass" aria-disabled={off || undefined} onClick={act}>
        <Icon icon={icon} />
      </IconButton>
    </Tooltip>
  );
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the window's keys do what a click does.
    <div
      ref={sheet}
      className="sq-board-show"
      // The window behind it is locked, as under Settings: no key, paste or drop acts on it.
      data-sq-modal=""
      role="dialog"
      aria-modal="true"
      aria-label={`Presenting ${p.name}`}
      aria-description={SHOW_HELP}
      tabIndex={-1}
      data-awake={awake ?? undefined}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        press.current = e.button === 0 ? { x: e.clientX, y: e.clientY, moved: false } : null;
      }}
      onPointerMove={(e) => {
        // The board moved under the pointer, which itself did not.
        const { x, y } = seen.current;
        if (e.clientX === x && e.clientY === y) return;
        seen.current = { x: e.clientX, y: e.clientY };
        const held = press.current;
        if (held && e.buttons === 1) {
          if (Math.hypot(e.clientX - held.x, e.clientY - held.y) > CLICK_PX) held.moved = true;
          if (held.moved) show.pan(e.clientX - x, e.clientY - y);
        }
        if (!Number.isNaN(x)) wake("bar");
      }}
      onClick={(e) => {
        const on = press.current;
        press.current = null;
        if (on?.moved || (e.target as Element).closest(".sq-board-show-bar")) return;
        step("next");
      }}
    >
      <p className="sq-visually-hidden" role="status">
        {end ? showEnd(said, end === "next") : said}
      </p>
      <ul className="sq-visually-hidden">
        {names.map(([id, name]) => (
          <li key={id}>{name}</li>
        ))}
      </ul>
      <Glass className="sq-board-capsule sq-board-show-bar" role="group" aria-label="Presenting">
        {button("Previous", ["←"], ChevronLeft, () => step("back"), atFirst)}
        <span className="sq-board-show-count" aria-hidden="true">
          {state.at} of {state.of}
        </span>
        {button("Next", ["→"], ChevronRight, () => step("next"), atLast)}
        <span className="sq-divider-v" aria-hidden="true" />
        {button("Stop Presenting", ["Esc"], X, () => show.end())}
      </Glass>
    </div>
  );
}
