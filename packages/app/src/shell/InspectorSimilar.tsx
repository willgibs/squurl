// The Inspector's "Similar" section (round 14, R14-1 A, w2; recipes §6 `.similar`): the four
// pictures nearest to this one in the library, shown whole at 64 px on their own color, and
// "More like this" at the title's right. Left out when the item has no picture or the core
// answers no rows.
import type { Item, ItemID } from "@squurl/api/types";
import { hasPicture } from "@squurl/data";
import { type KeyboardEvent, type ReactElement, useEffect, useState } from "react";
import { itemLabel } from "./labels.ts";

/** What the section asks of the shell. */
export interface SimilarSource {
  /** The nearest four's records, nearest first. */
  load(id: ItemID): Promise<readonly Item[]>;
  srcOf(item: Item): string | undefined;
  /** Opens one of the four in the focused view. */
  onOpen(item: Item): void;
  /** The grid with a "Like" chip for this picture. */
  onMore(id: ItemID): void;
}

/** A held Return or Space acts once, as the built buttons do. */
const once = (e: KeyboardEvent<HTMLButtonElement>) => {
  if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
};

const hex = (c: number | null | undefined): string | undefined =>
  c === null || c === undefined ? undefined : `#${c.toString(16).padStart(6, "0")}`;

export function InspectorSimilar({
  item,
  source,
}: {
  item: Item;
  source: SimilarSource;
}): ReactElement | null {
  const [near, setNear] = useState<{ id: ItemID; items: readonly Item[] } | null>(null);
  // The pictures whose image has loaded or failed: until then the section is still settling.
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const finish = (src: string) => setDone((d) => (d.has(src) ? d : new Set(d).add(src)));
  const picture = hasPicture(item);
  // Asked again when the item is read (its analysis changes) or another item is shown.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the item and its analysis.
  useEffect(() => {
    if (!picture) return;
    let live = true;
    source.load(item.id).then(
      (items) => live && setNear({ id: item.id, items }),
      () => live && setNear({ id: item.id, items: [] }),
    );
    return () => {
      live = false;
    };
  }, [source, item.id, item.analysis, picture]);
  if (!picture) return null;
  // Until the core answers, a picture waits for the four (as a capture page waits for its modules).
  if (near?.id !== item.id) return <span data-settling="" hidden />;
  if (near.items.length === 0) return null;
  const srcs = near.items.map((n) => source.srcOf(n));
  const waiting = srcs.some((src) => src !== undefined && !done.has(src));
  return (
    <section className="sq-sheet-section sq-shell-similar" aria-labelledby="sq-inspector-similar">
      <h3>
        <span id="sq-inspector-similar">Similar</span>
        <button
          type="button"
          className="sq-unbutton sq-shell-link"
          onClick={(e) => e.detail <= 1 && source.onMore(item.id)}
          onKeyDown={once}
        >
          More like this
        </button>
      </h3>
      <div className="sq-shell-similar-grid">
        {near.items.map((n, i) => {
          const src = srcs[i];
          return (
            <button
              key={n.id}
              type="button"
              className="sq-unbutton"
              aria-label={itemLabel(n)}
              style={{ background: hex(n.color) }}
              onClick={(e) => e.detail <= 1 && source.onOpen(n)}
              onKeyDown={once}
            >
              {src ? (
                <img
                  className="sq-shell-thumb-img"
                  src={src}
                  alt=""
                  draggable={false}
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
