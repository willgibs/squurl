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
import { Button, Glass, Icon, IconButton, modalOpen, Tooltip } from "@squurl/ui";
import { ChevronLeft, ChevronRight, CircleCheck, LayoutTemplate, Play, X } from "lucide-react";
import {
  type ReactElement,
  type RefObject,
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
import { newNodeID } from "./ids.ts";
import {
  NOT_PICKED,
  PICKED,
  picksCount,
  SHOW_HELP,
  showEnd,
  showPicks,
  showStop,
} from "./openWords.ts";
import { PicksTogether } from "./PicksTogether.tsx";
import { boardOf, type Picked, pickOf, toggled } from "./picks.ts";
import type { Boards } from "./useBoards.ts";
import { STILL_MS } from "./useStillness.ts";
import { boardOfPicks, picksName } from "./words.ts";

/** P by its place: with Option, what it types is another letter. */
const P = 80;
/** A press that moves so far is no click. */
const CLICK_PX = 5;
/** The pointer stays so long as the show begins. */
const FIRST_MS = 900;
/** The small sign stays so long. */
const SIGN_MS = 1100;
/** The bar stays longer as the picks come: it holds what makes a board of them. */
const PICKS_MS = 4000;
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
  create: Boards["create"];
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
  /** Ends the show as Escape does. */
  const leave = useRef<(() => void) | null>(null);
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (!isMeta(e) || !e.altKey || e.shiftKey || e.keyCode !== P) return;
    if (state) {
      if (modalOpen("consent")) return;
      take(e);
      leave.current?.();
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
  return state ? <Show {...p} state={state} leave={leave} /> : null;
}

function Show(
  p: BoardShowProps & { state: PresentingState; leave: RefObject<(() => void) | null> },
): ReactElement {
  const { view, drawing, state } = p;
  const show = view.presenting;
  const sheet = useRef<HTMLDivElement>(null);
  /** The pointer is in use: it shows, and once it has moved the bar does too. */
  const [awake, setAwake] = useState<"pointer" | "bar" | null>("pointer");
  /** Which end was gone past, until the next step. */
  const [end, setEnd] = useState<PresentStep | null>(null);
  /** What was picked. It is gone with the show, unless a board is made of it. */
  const [picks, setPicks] = useState<readonly Picked[]>([]);
  /** The picks stand together, over the last stop. */
  const [together, setTogether] = useState(false);
  /** What the small sign said last, and whether it is there. */
  const [sign, setSign] = useState({ picked: true, there: false });
  /** The key was pressed at this stop. */
  const [told, setTold] = useState(false);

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

  const { step: part, steps: parts } = state;
  const [atFirst, atLast] = [state.at === 1 && part === 0, state.at === state.of && part === parts];
  const here = pickOf(state);
  const picked = picks.some((one) => one.key === here.key);
  const signTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(signTimer.current), []);
  const choose = () => {
    if (together) return;
    setPicks(toggled(picks, here));
    setTold(true);
    setSign({ picked: !picked, there: true });
    clearTimeout(signTimer.current);
    signTimer.current = setTimeout(() => setSign((was) => ({ ...was, there: false })), SIGN_MS);
  };
  const gather = () => {
    setTogether(true);
    setEnd(null);
    wake("bar", PICKS_MS);
    sheet.current?.focus({ preventScroll: true });
  };
  /** Out of the show, by way of the picks if there are any and they have not been seen. */
  const leave = () => {
    if (picks.length > 0 && !together) gather();
    else show.end();
  };
  useLayoutEffect(() => {
    p.leave.current = leave;
  });
  const making = useRef(false);
  const make = async () => {
    if (making.current || picks.length === 0) return;
    making.current = true;
    const things = boardOf(view.engine.doc, picks, newNodeID);
    const name = picksName(p.name);
    // Opened, the other board takes the place of this one; else what went wrong is said there.
    if (!(await p.create({ things, name, said: boardOfPicks(picks.length) }, { ground: true })))
      show.end();
    making.current = false;
  };

  const step = (to: PresentStep) => {
    setTold(false);
    if (together) {
      if (to === "next" || to === "last") return wake("bar");
      setTogether(false);
      if (to === "back") return;
    } else if (to === "next" && atLast && picks.length > 0) return gather();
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
      if (together && e.key !== "a") return;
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
      leave();
      return;
    }
    if (pressed && (e.key === " " || e.key === "Enter")) return;
    const to = e.key === " " ? (e.shiftKey ? "back" : "next") : STEPS[e.key];
    // Also what means nothing here: Delete would go back a page.
    take(e);
    // Held down it would race through.
    if (e.repeat) return;
    if (to) step(to);
    else if (e.key.toLowerCase() === "p") choose();
    else if (together && e.key.toLowerCase() === "b") void make();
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
    if (!el || together) return;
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
  }, [show, together]);

  // What moves on the stop that is shown moves, without a sound, until the next one is there.
  const { things, there } = state;
  useEffect(() => {
    if (together) drawing.play(null);
    else if (there) drawing.play(new Set(things));
  }, [drawing, things, there, together]);
  useEffect(() => () => drawing.play(null), [drawing]);

  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const { doc } = view.engine;
  const names = things.slice(0, NAMES_MOST).flatMap((id) => {
    const n = doc.get(id);
    const item = n && doc.itemOf(n);
    return n && !n.arrow ? [[id, nameOf(n, item && drawing.name(item))] as const] : [];
  });
  const stop = showStop(
    state.title,
    state.at,
    state.of,
    part > 0 ? { at: part, of: parts } : undefined,
  );
  const mine = picked ? PICKED : told ? NOT_PICKED : null;
  const said = mine ? `${stop}, ${mine.toLowerCase()}` : stop;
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
          if (held.moved && !together) show.pan(e.clientX - x, e.clientY - y);
        }
        if (!Number.isNaN(x)) wake("bar");
      }}
      onClick={(e) => {
        const on = press.current;
        press.current = null;
        if (on?.moved || (e.target as Element).closest(".sq-board-show-bar, button")) return;
        step("next");
      }}
    >
      <p className="sq-visually-hidden" role="status">
        {together ? showPicks(picks.length) : end ? showEnd(said, end === "next") : said}
      </p>
      {together ? (
        <PicksTogether
          picks={picks}
          view={view}
          drawing={drawing}
          onOpen={(pick) => {
            setTogether(false);
            show.goTo(pick.id, pick.step);
            sheet.current?.focus({ preventScroll: true });
          }}
        />
      ) : (
        <ul className="sq-visually-hidden">
          {names.map(([id, name]) => (
            <li key={id}>{name}</li>
          ))}
        </ul>
      )}
      <Glass
        className="sq-board-show-sign"
        data-there={(sign.there && awake !== "bar" && !together) || undefined}
        aria-hidden="true"
      >
        {sign.picked ? <Icon icon={CircleCheck} size={14} /> : null}
        {sign.picked ? PICKED : NOT_PICKED}
      </Glass>
      <Glass className="sq-board-capsule sq-board-show-bar" role="group" aria-label="Presenting">
        {button("Previous", ["←"], ChevronLeft, () => step("back"), atFirst && !together)}
        <span className="sq-board-show-count" aria-hidden="true">
          {together ? picksCount(picks.length) : `${state.at} of ${state.of}`}
        </span>
        {button(
          "Next",
          ["→"],
          ChevronRight,
          () => step("next"),
          together || (atLast && picks.length === 0),
        )}
        <span className="sq-divider-v" aria-hidden="true" />
        {together ? (
          <Tooltip content="Make a Board" keys={["B"]}>
            <Button
              variant="quiet"
              icon={<Icon icon={LayoutTemplate} />}
              onClick={() => void make()}
            >
              Make a Board
            </Button>
          </Tooltip>
        ) : (
          <span className="sq-board-show-pick" data-on={picked || undefined}>
            {button(picked ? "Remove Pick" : "Pick", ["P"], CircleCheck, choose)}
          </span>
        )}
        {button("Stop Presenting", ["Esc"], X, leave)}
      </Glass>
    </div>
  );
}
