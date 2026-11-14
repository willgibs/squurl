// The shell's palette: its commands, Cmd+K, and the palette itself. The palette's code is a
// separate chunk fetched just after the shell mounts (never on the first frame), so opening it
// later is instant and the page's first load does not carry it.
import {
  type ComponentType,
  type ReactElement,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import type { PaletteProps } from "./Palette.tsx";

export type { ShellCommandActions } from "./builtins.ts";
export { type PaletteCommand, paletteCommands, usePaletteCommands } from "./registry.ts";

export type ShellPaletteProps = Omit<PaletteProps, "open" | "onOpenChange">;

/** A consent prompt (the pairing panel) is on screen: the palette must not open over it. */
function alertOpen(): boolean {
  return document.querySelector("[role='alertdialog']") !== null;
}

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
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (e.key.toLowerCase() !== "k" || e.isComposing || e.repeat) return;
      if (alertOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(!openRef.current);
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  const onOpenChange = useCallback((next: boolean) => setOpen(next), []);
  return Palette ? <Palette {...props} open={open} onOpenChange={onOpenChange} /> : null;
}
