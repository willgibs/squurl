// The Inspector's Palette (round 10, board 3, order A): the picture's colors in the palette's
// order, largest share first, each a 40 px swatch over its hex. A click copies the value and says
// so under the swatch for 1.5 s; the right-click menu has Copy. "Show items of this color" waits
// for a color search. Shown only once the picture has been read and has a palette.
import type { Item, PaletteEntry } from "@squurl/api/types";
import { Menu, MenuContent, MenuItem, Tooltip } from "@squurl/ui";
import { type CSSProperties, type ReactElement, useEffect, useRef, useState } from "react";
import { copyText } from "./clipboard.ts";
import { paletteCaption, paletteValue } from "./paletteValue.ts";

/** How long "Copied #…" shows (board 3). */
const COPIED_MS = 1500;

type Anchor = Element | { getBoundingClientRect(): DOMRect };

/** The palette to show, or none while the picture is unread, failed or has no colors. */
export function shownPalette(item: Item): readonly PaletteEntry[] | null {
  return item.analysis === "done" && item.palette?.length ? item.palette : null;
}

export function InspectorPalette({
  itemId,
  palette,
}: {
  itemId: string;
  palette: readonly PaletteEntry[];
}): ReactElement {
  const row = useRef<HTMLDivElement>(null);
  const swatches = useRef<(HTMLButtonElement | null)[]>([]);
  // Which swatch says "Copied", by its place in the row.
  const [copied, setCopied] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ index: number; anchor: Anchor } | null>(null);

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
    void copyText(paletteValue(entry.color)).then((ok) => {
      // A refused copy says nothing: board 3 draws only the confirmation.
      if (ok) setCopied(index);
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
              data-open={menu?.index === i ? "" : undefined}
              onClick={(e) => {
                // A double click copies once: its second click is not another copy.
                if (e.detail > 1) return;
                copy(i);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                const { clientX: x, clientY: y } = e;
                const button = e.currentTarget;
                // A menu key the system turns into this event opens it at the swatch. (No Shift+F10 of
                // our own: in the focused view the arrow keys step items, so a menu opened from the
                // keyboard could not be moved through; Return already copies.)
                setMenu({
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
        open={menu !== null}
        onOpenChange={(open) => {
          if (!open) setMenu(null);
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
                setMenu(null);
                copy(index);
              }}
            >
              Copy
            </MenuItem>
          </MenuContent>
        ) : null}
      </Menu>
    </section>
  );
}
