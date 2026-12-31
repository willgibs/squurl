// More Like This in the Inspector's label: the pictures nearest to this one in the library, whole,
// in one line under their heading, which opens the grid of all of them. Left out when the item has
// no picture, while it has not been read, and when the core answers no rows. It is the last thing
// but the text and the facts, so the line that comes with the answer moves nothing above it; its
// own height is held meanwhile.
import type { Item, ItemID } from "@squurl/api/types";
import { hasPicture } from "@squurl/data";
import { Icon, once, onlyFirstPress } from "@squurl/ui";
import { ChevronRight } from "lucide-react";
import { type ReactElement, useEffect, useState } from "react";
import { roomOn } from "../grid/tile.ts";
import { LABEL } from "./inspectorPlace.ts";
import { spokenLabel } from "./labels.ts";
import { similarRow } from "./similarRow.ts";
import type { Rect } from "./zoom.ts";

/** What the section asks of the shell. */
export interface SimilarSource {
  /** The nearest records, nearest first: `ROW_ASKS` of them. */
  load(id: ItemID): Promise<readonly Item[]>;
  srcOf(item: Item): string | undefined;
  /** Opens one of them in the focused view. */
  onOpen(item: Item): void;
  /** Option and a press: it and the picture that is open, looked at together. `at`: where it is seen. */
  onCompare?: ((item: Item, at: Rect) => void) | undefined;
  /** The grid with a "Like" chip for this picture. */
  onMore(id: ItemID): void;
}

const hex = (c: number | null | undefined): string | undefined =>
  c === null || c === undefined ? undefined : `#${c.toString(16).padStart(6, "0")}`;

/** Option is held, which turns a press into another command, as it does in the Mac's menus. */
function useOption(on: boolean): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!on) return;
    const hear = (e: KeyboardEvent) => setHeld(e.altKey);
    const letGo = () => setHeld(false);
    window.addEventListener("keydown", hear, true);
    window.addEventListener("keyup", hear, true);
    window.addEventListener("blur", letGo);
    return () => {
      window.removeEventListener("keydown", hear, true);
      window.removeEventListener("keyup", hear, true);
      window.removeEventListener("blur", letGo);
      setHeld(false);
    };
  }, [on]);
  return on && held;
}

export function InspectorSimilar({
  item,
  source,
}: {
  item: Item;
  source: SimilarSource;
}): ReactElement | null {
  // The answer, for the item and the analysis it was asked under: once the picture has been read
  // it is asked again, and the answer from before its reading is no longer the answer.
  const [near, setNear] = useState<{
    id: ItemID;
    analysis: Item["analysis"];
    items: readonly Item[];
  } | null>(null);
  // The pictures whose image has loaded or failed: until then the section is still settling.
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const compares = useOption(source.onCompare !== undefined);
  const finish = (src: string) => setDone((d) => (d.has(src) ? d : new Set(d).add(src)));
  const read = hasPicture(item) && item.analysis !== "pending";
  // Asked again when the item is read (its analysis changes) or another item is shown. Of one that is
  // still to be read as well, though nothing shows then: by that question the core knows which
  // picture a person has open, and reads it next.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the item and its analysis.
  useEffect(() => {
    if (!hasPicture(item)) return;
    let live = true;
    const { id, analysis } = item;
    source.load(id).then(
      (items) => live && setNear({ id, analysis, items }),
      () => live && setNear({ id, analysis, items: [] }),
    );
    return () => {
      live = false;
    };
  }, [source, item.id, item.analysis, read]);
  if (!read) return null;
  const answered = near?.id === item.id && near.analysis === item.analysis;
  if (answered && near.items.length === 0) return null;
  // Between two pictures the heading stays where it is; with nothing said yet, or after a picture
  // that had none, it waits for the answer unseen.
  const unseen = !answered && !near?.items.length;
  const row = answered ? similarRow(near.items, LABEL) : null;
  const shown = answered && row ? near.items.slice(0, row.widths.length) : [];
  const srcs = shown.map((n) => source.srcOf(n));
  const waiting = !answered || srcs.some((src) => src !== undefined && !done.has(src));
  return (
    <section
      className="sq-shell-similar"
      aria-labelledby="sq-inspector-similar"
      aria-busy={!answered || undefined}
      data-unseen={unseen || undefined}
    >
      <h3>
        <button
          type="button"
          id="sq-inspector-similar"
          className="sq-unbutton sq-reach"
          onClick={once(() => source.onMore(item.id))}
          onKeyDown={onlyFirstPress}
        >
          {compares ? "Compare With" : "More Like This"}
          <Icon icon={ChevronRight} size={14} />
        </button>
      </h3>
      <div className="sq-shell-similar-row" style={row ? { height: row.height } : undefined}>
        {shown.map((n, i) => {
          const src = srcs[i];
          return (
            <button
              key={n.id}
              type="button"
              className="sq-unbutton sq-inspector-near"
              aria-label={spokenLabel(n)}
              style={{ width: row?.widths[i], background: hex(n.color) }}
              onClick={(e) => {
                if (e.detail > 1) return;
                const { x, y, width: w, height: h } = e.currentTarget.getBoundingClientRect();
                if (e.altKey && source.onCompare) source.onCompare(n, { x, y, w, h });
                else source.onOpen(n);
              }}
              onKeyDown={onlyFirstPress}
            >
              {src ? (
                <img
                  src={src}
                  alt=""
                  draggable={false}
                  style={roomOn(n.color)}
                  onLoad={() => finish(src)}
                  onError={() => finish(src)}
                />
              ) : null}
            </button>
          );
        })}
      </div>
      {waiting ? <span data-settling="" hidden /> : null}
    </section>
  );
}
