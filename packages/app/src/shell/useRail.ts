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

/**
 * The rail, hidden or shown by its toggle, ⌃⌘S or the palette, and remembered. While the app runs
 * from a `temporary` place the rail shows whatever is remembered (its note says how to move the
 * app); the toggle still hides it for the session, and nothing is stored. The same while it is
 * `needed`: saves are being sorted onto it. While no library is open (`closed`) its views take no
 * click and no focus; the CSS draws them so. While the start stands in its place (`away`) there is
 * none to hide or show.
 */
export function useRail(
  shell: RefObject<HTMLElement | null>,
  { temporary, needed, closed, away }: Record<"temporary" | "needed" | "closed" | "away", boolean>,
): { hidden: boolean; onToggle(): void } {
  const [stored, store] = usePreference(PREFERENCES.railHidden);
  const [session, setSession] = useState<boolean | null>(null);
  // Hidden while it was needed, it is hidden for that only.
  const [neededWas, setNeededWas] = useState(needed);
  if (neededWas !== needed) {
    setNeededWas(needed);
    if (!temporary) setSession(null);
  }
  const shows = temporary || needed;
  const hidden = session ?? (shows ? false : stored);
  const toggle = useCallback(() => {
    if (shows) setSession(!hidden);
    else store(!hidden);
  }, [shows, hidden, store]);
  // A toggle that was clicked is gone once the rail turns: the other one takes the focus.
  const onToggle = useCallback(() => {
    toggle();
    requestAnimationFrame(() => {
      if (!focusIsFree()) return;
      const other = shell.current?.querySelector<HTMLElement>(
        hidden ? ".sq-shell-rail-hide" : ".sq-shell-rail-show",
      );
      other?.focus({ preventScroll: true });
    });
  }, [shell, toggle, hidden]);
  // Turned by a key or the palette, the same where the toggle had the focus. A row that had it went
  // with the rail, and the page takes it (focusKept.ts).
  const turn = useCallback(() => {
    if (document.activeElement?.closest(".sq-shell-rail-hide, .sq-shell-rail-show")) onToggle();
    else toggle();
  }, [toggle, onToggle]);

  usePaletteCommands([
    {
      id: "rail.toggle",
      label: hidden ? "Show Sidebar" : "Hide Sidebar",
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
    if (nav) nav.inert = closed;
  }, [shell, closed]);
  return { hidden, onToggle };
}
