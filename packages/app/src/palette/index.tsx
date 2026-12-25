// The shell's palette: its commands, Cmd+K, and the palette itself. The palette's code is a
// separate chunk fetched just after the shell's first screen (shell/parts.ts), so opening it
// later is instant and the page's first load does not carry it.
import { closeMenus, modalOpen } from "@squurl/ui";
import { Command } from "lucide-react";
import {
  type ReactElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePart } from "../lazy.ts";
import { palettePart } from "../shell/parts.ts";
import { type Early, NOTHING_YET, typedEarly, typeIn } from "./early.ts";
import type { PaletteProps } from "./Palette.tsx";
import { usePaletteCommands } from "./registry.ts";

export { type PaletteCommand, paletteCommands, usePaletteCommands } from "./registry.ts";
export type { ShellCommandActions } from "./shellCommands.ts";

export type ShellPaletteProps = Omit<PaletteProps, "open" | "onOpenChange">;

export function ShellPalette(props: ShellPaletteProps): ReactElement | null {
  const [open, setOpen] = useState(false);
  const Palette = usePart(palettePart, open);

  // Cmd+K, before anything else sees it, from anywhere: a text field, the focused view, the
  // palette itself. Never while a consent prompt is up, and never mid-composition.
  const openRef = useRef(open);
  openRef.current = open;
  /** What was typed since the palette was asked for; null once its field has it, or it is not wanted. */
  const early = useRef<Early | null>(null);
  const ask = useCallback(() => {
    early.current = NOTHING_YET;
    setOpen(true);
  }, []);
  const takeBack = useCallback(() => {
    early.current = null;
    setOpen(false);
  }, []);
  useEffect(() => {
    // Code that does not come must not keep the keys.
    if (open) palettePart.load().catch(takeBack);
  }, [open, takeBack]);
  // After the palette's own effect, which gives its field the focus.
  useLayoutEffect(() => {
    // Its code can come while a menu still closes for it: then what was typed waits on.
    if (!open || !Palette) return;
    const typed = early.current;
    early.current = null;
    if (typed) typeIn(document.activeElement, typed);
  }, [open, Palette]);
  // View › Command Palette… (never listed in the palette itself: it is open there).
  usePaletteCommands([
    {
      id: "palette.open",
      label: "Command Palette",
      shortcut: ["⌘", "K"],
      icon: Command,
      available: () => !openRef.current,
      run: ask,
      order: 120,
    },
  ]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (early.current !== null && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.isComposing) return;
        early.current = typedEarly(early.current, e.key);
        if (early.current === null) takeBack();
        return;
      }
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (e.key.toLowerCase() !== "k" || e.isComposing) return;
      if (modalOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      // A held Cmd+K toggles once: its repeats are taken too, or View › Command Palette… would.
      if (e.repeat) return;
      // A menu (Base UI, modal) holds focus while open: it closes first and the palette opens once
      // it has let go, so focus goes back to its trigger when the palette closes.
      if (openRef.current) takeBack();
      else {
        early.current = NOTHING_YET;
        closeMenus(() => {
          // Escape can have taken it back meanwhile.
          if (early.current === null) return;
          if (modalOpen()) early.current = null;
          else setOpen(true);
        });
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [takeBack]);

  const onOpenChange = useCallback((next: boolean) => setOpen(next), []);
  return Palette ? <Palette {...props} open={open} onOpenChange={onOpenChange} /> : null;
}
