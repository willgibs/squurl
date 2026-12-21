// The Inspector's Palette (round 10, board 3, order A): the picture's colors in the palette's
// order, largest share first, each a 40 px swatch over its hex. A click copies the value and says
// so under the swatch for 1.5 s; the right-click menu (or the grid's keys for a menu, Shift+F10
// and the menu key) has Copy and, where the window can search by color (round 14), "Show items
// of this color". Shown once the picture has been read and has a palette; while it is being read,
// PaletteWaiting holds the row's place (looks pass 2, fault 7).
import type { PaletteEntry, RGB24 } from "@squurl/api/types";
import { Menu, MenuContent, MenuItem, Tooltip, useToast } from "@squurl/ui";
import { type CSSProperties, type ReactElement, useEffect, useRef, useState } from "react";
import { copyText } from "./clipboard.ts";
import { paletteCaption, paletteValue } from "./paletteValue.ts";

/** How long "Copied #…" shows (board 3). */
const COPIED_MS = 1500;

type Anchor = Element | { getBoundingClientRect(): DOMRect };

/** The swatches a row of five draws while the picture is read: blank blocks, captions kept. */
const WAITING = [0, 1, 2, 3, 4];

/**
 * The Palette row while its picture is being read: five blank swatches at the row's final height
 * (a block and an empty caption line each), so nothing below moves when the colors arrive. Quiet:
 * no motion, no words. A pending picture is at rest (no `data-settling`): the reading is the core's
 * work and may take a while.
 */
export function PaletteWaiting(): ReactElement {
  return (
    <section className="sq-sheet-section" aria-busy="true" data-waiting="">
      <h3>Palette</h3>
      <div className="sq-shell-palette" aria-hidden="true">
        {WAITING.map((i) => (
          <span key={i} className="sq-swatch">
            <span className="sq-swatch-block sq-shell-waiting-block" />
            <span className="sq-swatch-hex">{"\u00a0"}</span>
          </span>
        ))}
      </div>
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
  const row = useRef<HTMLDivElement>(null);
  const swatches = useRef<(HTMLButtonElement | null)[]>([]);
  // Which swatch says "Copied", by its place in the row.
  const [copied, setCopied] = useState<number | null>(null);
  // The menu stays mounted while it closes, so it can give the focus back to its swatch.
  const [menu, setMenu] = useState<{ index: number; anchor: Anchor; open: boolean } | null>(null);
  const closeMenu = () => setMenu((m) => (m ? { ...m, open: false } : m));

  // Another item starts without a confirmation or a menu.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the item changes.
  useEffect(() => {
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

  /** Under the whole row, 6 px below it (the tooltip's own offset is 8 px), at this swatch. */
  const below = (index: number) => ({
    getBoundingClientRect: () => {
      const r = row.current?.getBoundingClientRect() ?? new DOMRect();
      const s = swatches.current[index]?.getBoundingClientRect() ?? r;
      return new DOMRect(s.x, r.y, s.width, r.height - 2);
    },
  });

  const value = copied === null ? null : palette[copied];
  return (
    <section className="sq-sheet-section">
      <h3>Palette</h3>
      <div
        ref={row}
        className="sq-shell-palette"
        style={{ "--sq-palette-columns": Math.max(5, palette.length) } as CSSProperties}
      >
        {palette.map((entry, i) => (
          <Tooltip
            // biome-ignore lint/suspicious/noArrayIndexKey: a palette may repeat a color.
            key={i}
            content={`Copied ${paletteValue(entry.color)}`}
            open={copied === i}
            anchor={below(i)}
          >
            <button
              ref={(el) => {
                swatches.current[i] = el;
              }}
              type="button"
              className="sq-unbutton sq-swatch sq-shell-palette-swatch"
              aria-label={paletteValue(entry.color)}
              data-open={menu?.open && menu.index === i ? "" : undefined}
              onClick={(e) => {
                // A double click copies once: its second click is not another copy.
                if (e.detail > 1) return;
                copy(i);
              }}
              onKeyDown={(e) => {
                // A held Return copies once: the keys it repeats are not more clicks.
                if (e.key === "Enter" && e.repeat) e.preventDefault();
                // The grid's keys for a card's menu open the swatch's, at the swatch.
                else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
                  e.preventDefault();
                  setMenu({ open: true, index: i, anchor: e.currentTarget });
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                const { clientX: x, clientY: y } = e;
                const button = e.currentTarget;
                // A menu key the system turns into this event opens it at the swatch.
                setMenu({
                  open: true,
                  index: i,
                  anchor:
                    x === 0 && y === 0
                      ? button
                      : { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) },
                });
              }}
            >
              <span
                className="sq-swatch-block"
                style={{ background: paletteValue(entry.color) }}
                aria-hidden="true"
              />
              <span className="sq-swatch-hex" aria-hidden="true">
                {paletteCaption(entry.color)}
              </span>
            </button>
          </Tooltip>
        ))}
      </div>
      {/* The confirmation for a screen reader; the tooltip shows it. */}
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
