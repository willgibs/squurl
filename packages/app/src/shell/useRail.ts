import { modalOpen } from "@squurl/ui";
import { PanelLeft } from "lucide-react";
import {
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
} from "react";
import { usePaletteCommands } from "../palette/registry.ts";
import { PREFERENCES, usePreference } from "../preferences.ts";
import { focusIsFree } from "./focus.ts";
import { smallPart } from "./parts.ts";
import { type Over, useNarrow, useRailOver } from "./railOver.ts";
import type { Glides } from "./railSlide.ts";

export interface RailPlace {
  /** The page has the window's whole width. */
  hidden: boolean;
  /** The rail is there all the same, over the page (railOver.ts). */
  over: Over;
  /** It can be seen, beside the page or over it. */
  shown: boolean;
  onToggle(byKey: boolean): void;
}

/**
 * The rail, hidden or shown by its toggle, ⌃⌘S or the palette, and remembered. While the app runs
 * from a `temporary` place the rail shows whatever is remembered (its note says how to move the
 * app); the toggle still hides it for the session, and nothing is stored. The same while it is
 * `needed`: saves are being sorted onto it. While no library is open (`closed`) its views take no
 * click and no focus; the CSS draws them so. While the start stands in its place (`away`) there is
 * none to hide or show.
 *
 * In a narrow window it folds by itself and slides over the page when it is asked for, and what is
 * remembered stays as it was. It does not fold while the samples show (`samples`), whose note in it
 * is the way back.
 */
export function useRail(
  shell: RefObject<HTMLElement | null>,
  grid: RefObject<{ controller: Glides } | null>,
  {
    temporary,
    needed,
    closed,
    away,
    samples,
    dragging,
    visits,
  }: Record<"temporary" | "needed" | "closed" | "away" | "samples" | "dragging", boolean> & {
    visits: number;
  },
): RailPlace {
  const [stored, store] = usePreference(PREFERENCES.railHidden);
  const [session, setSession] = useState<boolean | null>(null);
  // Hidden while it was needed, it is hidden for that only.
  const [neededWas, setNeededWas] = useState(needed);
  if (neededWas !== needed) {
    setNeededWas(needed);
    if (!temporary) setSession(null);
  }
  const shows = temporary || needed;
  const besides = session ?? (shows ? false : stored);
  const folds = useNarrow(shell) && !shows && !samples && !away;
  const { over, ask } = useRailOver(shell, { folds, beside: !besides, dragging, visits });
  const hidden = folds || besides;
  const isOver = over === "in" || over === "stays";
  const shown = !hidden || isOver;
  const toggle = useCallback(() => {
    if (folds) {
      ask(!isOver);
      return;
    }
    const turn = () => (shows ? setSession(!besides) : store(!besides));
    const slide = smallPart.ready()?.slideRail;
    if (slide && shell.current) slide(shell.current, grid.current?.controller, turn);
    else turn();
  }, [shell, grid, folds, isOver, ask, shows, besides, store]);
  // A toggle that was pressed is gone once the rail turns: the other one takes the focus. It is
  // ringed and says its hint only for one who came by the keys.
  const onToggle = useCallback(
    (byKey: boolean) => {
      toggle();
      // Over the page the keys go to its rows (railOver.ts).
      if (folds && !shown) return;
      requestAnimationFrame(() => {
        if (!focusIsFree()) return;
        const other = shell.current?.querySelector<HTMLElement>(
          shown ? ".sq-shell-rail-show" : ".sq-shell-rail-hide",
        );
        other?.focus({ preventScroll: true, ...(byKey ? {} : { focusVisible: false }) });
      });
    },
    [shell, toggle, folds, shown],
  );
  // Turned by a key or the palette, the same where the toggle had the focus. A row that had it went
  // with the rail, and the page takes it (focusKept.ts).
  const turn = useCallback(() => {
    if (document.activeElement?.closest(".sq-shell-rail-hide, .sq-shell-rail-show")) onToggle(true);
    else toggle();
  }, [toggle, onToggle]);

  usePaletteCommands([
    {
      id: "rail.toggle",
      label: shown ? "Hide Sidebar" : "Show Sidebar",
      keywords: ["rail"],
      shortcut: ["⌃", "⌘", "S"],
      icon: PanelLeft,
      available: () => !away,
      run: turn,
      order: 45,
    },
  ]);
  // ⌃⌘S from anywhere in the window but under a dialog; taken, so View › Hide Sidebar does not
  // run too (WebKit offers the key to the page first).
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || !e.ctrlKey || !e.metaKey || e.shiftKey || e.altKey) return;
    if (e.code !== "KeyS" && e.key.toLowerCase() !== "s") return;
    if (modalOpen()) return;
    e.preventDefault();
    if (!e.repeat && !away) turn();
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  useLayoutEffect(() => {
    const nav = shell.current?.querySelector<HTMLElement>(":scope > .sq-shell-rail > .sq-rail-nav");
    if (nav) nav.inert = closed || over === "out";
  });
  return { hidden, over, shown, onToggle };
}
