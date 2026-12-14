// The shell's palette: its commands, Cmd+K, and the palette itself. The palette's code is a
// separate chunk fetched just after the shell mounts (never on the first frame), so opening it
// later is instant and the page's first load does not carry it.
import { modalOpen } from "@squurl/ui";
import { Command } from "lucide-react";
import {
  type ComponentType,
  type ReactElement,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { PaletteProps } from "./Palette.tsx";
import { usePaletteCommands } from "./registry.ts";

export type { ShellCommandActions } from "./builtins.ts";
export { type PaletteCommand, paletteCommands, usePaletteCommands } from "./registry.ts";

export type ShellPaletteProps = Omit<PaletteProps, "open" | "onOpenChange">;

let loading: Promise<ComponentType<PaletteProps>> | null = null;
const loadPalette = () => {
  loading ??= import("./Palette.tsx").then((m) => m.Palette);
  return loading;
};

export function ShellPalette(props: ShellPaletteProps): ReactElement | null {
  const [Palette, setPalette] = useState<ComponentType<PaletteProps> | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    loadPalette().then(
      (P) => live && setPalette(() => P),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  // Cmd+K, before anything else sees it, from anywhere: a text field, the focused view, the
  // palette itself. Never while a consent prompt is up, and never mid-composition.
  const openRef = useRef(open);
  openRef.current = open;
  // View › Command Palette… (never listed in the palette itself: it is open there).
  usePaletteCommands([
    {
      id: "palette.open",
      label: "Command palette",
      shortcut: ["⌘", "K"],
      icon: Command,
      available: () => !openRef.current,
      run: () => setOpen(true),
      order: 120,
    },
  ]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (e.key.toLowerCase() !== "k" || e.isComposing) return;
      if (modalOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      // A held Cmd+K toggles once: its repeats are taken too, or View › Command Palette… would.
      if (e.repeat) return;
      // A menu (Base UI, modal) holds focus while open: it is dismissed as Escape would, and the
      // palette opens once it has let go, so focus goes back to its trigger when the palette closes.
      const menu = document.querySelector("[role='menu']");
      if (menu && !openRef.current) {
        menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        // The menu hands focus back to its trigger as it unmounts, after its exit: wait for that
        // (a second at most), or it would take focus from the palette's field.
        const started = performance.now();
        const whenGone = () => {
          if (document.querySelector("[role='menu']") && performance.now() - started < 1000) {
            requestAnimationFrame(whenGone);
          } else if (!modalOpen()) requestAnimationFrame(() => setOpen(true));
        };
        requestAnimationFrame(whenGone);
        return;
      }
      setOpen(!openRef.current);
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  const onOpenChange = useCallback((next: boolean) => setOpen(next), []);
  return Palette ? <Palette {...props} open={open} onOpenChange={onOpenChange} /> : null;
}
