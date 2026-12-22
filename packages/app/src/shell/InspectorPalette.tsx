// The picture's colors in the Inspector's label, as one strip: each color as wide as its share of
// the picture, largest first. The color under the pointer, or with keyboard focus, gives its value
// under the strip; a click copies it and says so there for 1.5 s. The right-click menu (or the
// grid's keys for a menu, Shift+F10 and the menu key) has Copy and "Show Items of This Color".
// Shown once the picture has been read and has a palette; while it is being read, PaletteWaiting
// holds the strip's place (looks pass 2, fault 7).
import type { PaletteEntry, RGB24 } from "@squurl/api/types";
import { Menu, MenuContent, MenuItem, useToast } from "@squurl/ui";
import { type CSSProperties, type ReactElement, useEffect, useRef, useState } from "react";
import { copyText } from "./clipboard.ts";
import { paletteValue, stripShares } from "./paletteValue.ts";

/** How long "Copied #…" shows (board 3). */
const COPIED_MS = 1500;

type Anchor = Element | { getBoundingClientRect(): DOMRect };

/**
 * The strip while its picture is being read: one blank bar at its final height, so nothing below
 * moves when the colors arrive. Quiet: no motion, no words. A pending picture is at rest (no
 * `data-settling`): the reading is the core's work and may take a while.
 */
export function PaletteWaiting(): ReactElement {
  return (
    <section className="sq-inspector-palette" aria-label="Palette" aria-busy="true">
      <div className="sq-inspector-strip" data-waiting="" aria-hidden="true" />
    </section>
  );
}

export function InspectorPalette({
  itemId,
  palette,
  onShowColor,
}: {
  itemId: string;
  palette: readonly PaletteEntry[];
  /** "Show Items of This Color": absent, the row is left out. */
  onShowColor?: ((color: RGB24) => void) | undefined;
}): ReactElement {
  const toasts = useToast();
  const swatches = useRef<(HTMLButtonElement | null)[]>([]);
  // Which color says its value, and which says "Copied", by their places in the strip.
  const [named, setNamed] = useState<number | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  // The menu stays mounted while it closes, so it can give the focus back to its swatch.
  const [menu, setMenu] = useState<{ index: number; anchor: Anchor; open: boolean } | null>(null);
  const closeMenu = () => setMenu((m) => (m ? { ...m, open: false } : m));

  // Another item starts without a confirmation or a menu.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the item changes.
  useEffect(() => {
    setNamed(null);
    setCopied(null);
    setMenu(null);
  }, [itemId]);

  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = (index: number) => {
    const entry = palette[index];
    if (!entry) return;
    void copyText(paletteValue(entry.color), { saysItself: true }).then((ok) => {
      // A refused copy is said with the app's toast for a failed copy, once, wherever it went.
      if (ok) setCopied(index);
      else toasts.add({ title: "Could not copy" });
    });
  };

  const value = copied === null ? null : palette[copied];
  const shares = stripShares(palette);
  const said = copied ?? named;
  const saidEntry = said === null ? undefined : palette[said];
  const middle =
    shares.slice(0, said ?? 0).reduce((a, b) => a + b, 0) + (shares[said ?? 0] ?? 0) / 2;
  return (
    <section className="sq-inspector-palette" aria-label="Palette">
      <div className="sq-inspector-strip">
        {palette.map((entry, i) => (
          <button
            // biome-ignore lint/suspicious/noArrayIndexKey: a palette may repeat a color.
            key={i}
            ref={(el) => {
              swatches.current[i] = el;
            }}
            type="button"
            className="sq-unbutton"
            aria-label={paletteValue(entry.color)}
            data-open={menu?.open && menu.index === i ? "" : undefined}
            style={{ flexGrow: shares[i], background: paletteValue(entry.color) }}
            onPointerEnter={() => setNamed(i)}
            onPointerLeave={() => setNamed((n) => (n === i ? null : n))}
            onFocus={() => setNamed(i)}
            onBlur={() => setNamed((n) => (n === i ? null : n))}
            onClick={(e) => {
              // A double click copies once: its second click is not another copy.
              if (e.detail > 1) return;
              copy(i);
            }}
            onKeyDown={(e) => {
              // A held Return copies once: the keys it repeats are not more clicks.
              if (e.key === "Enter" && e.repeat) e.preventDefault();
              // The grid's keys for a card's menu open the color's, at the color.
              else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
                e.preventDefault();
                setMenu({ open: true, index: i, anchor: e.currentTarget });
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              const { clientX: x, clientY: y } = e;
              const button = e.currentTarget;
              // A menu key the system turns into this event opens it at the color.
              setMenu({
                open: true,
                index: i,
                anchor:
                  x === 0 && y === 0
                    ? button
                    : { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) },
              });
            }}
          />
        ))}
      </div>
      {/* In the space under the strip, so it moves nothing; the buttons carry the values. */}
      {saidEntry ? (
        <span
          className="sq-inspector-hex"
          data-copied={copied !== null || undefined}
          style={{ "--sq-strip-at": `${(middle * 100).toFixed(2)}%` } as CSSProperties}
          aria-hidden="true"
        >
          {copied !== null ? "Copied " : ""}
          {paletteValue(saidEntry.color)}
        </span>
      ) : null}
      {/* The confirmation for a screen reader. */}
      <span className="sq-visually-hidden" aria-live="polite">
        {value ? `Copied ${paletteValue(value.color)}` : ""}
      </span>
      <Menu
        open={menu?.open ?? false}
        onOpenChange={(open) => {
          if (!open) closeMenu();
        }}
      >
        {menu ? (
          <MenuContent
            anchor={menu.anchor}
            label={paletteValue(palette[menu.index]?.color ?? 0)}
            finalFocus={() => swatches.current[menu.index] ?? true}
          >
            <MenuItem
              onClick={() => {
                const index = menu.index;
                closeMenu();
                copy(index);
              }}
            >
              Copy
            </MenuItem>
            {onShowColor ? (
              <MenuItem
                onClick={() => {
                  const color = palette[menu.index]?.color;
                  closeMenu();
                  if (color !== undefined) onShowColor(color);
                }}
              >
                Show Items of This Color
              </MenuItem>
            ) : null}
          </MenuContent>
        ) : null}
      </Menu>
    </section>
  );
}
