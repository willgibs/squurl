// The Inspector's "Similar" section (round 14, R14-1 A, w2; recipes §6 `.similar`): the four
// pictures nearest to this one in the library, shown whole at 64 px on their own color, and
// "More Like This" at the title's right. Left out when the item has no picture or the core
// answers no rows. Until the core has answered for the picture as it now stands (read or not),
// four blank tiles hold the section's final height, so nothing below moves when the four arrive
// (looks pass 2, fault 7).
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
  // The answer, for the item and the analysis it was asked under: once the picture has been read
  // the four are asked again, and the answer from before its reading is no longer the answer.
  const [near, setNear] = useState<{
    id: ItemID;
    analysis: Item["analysis"];
    items: readonly Item[];
  } | null>(null);
  // The pictures whose image has loaded or failed: until then the section is still settling.
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const finish = (src: string) => setDone((d) => (d.has(src) ? d : new Set(d).add(src)));
  const picture = hasPicture(item);
  // Asked again when the item is read (its analysis changes) or another item is shown.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the item and its analysis.
  useEffect(() => {
    if (!picture) return;
    let live = true;
    const { id, analysis } = item;
    source.load(id).then(
      (items) => live && setNear({ id, analysis, items }),
      () => live && setNear({ id, analysis, items: [] }),
    );
    return () => {
      live = false;
    };
  }, [source, item.id, item.analysis, picture]);
  if (!picture) return null;
  // A picture being read has no four yet: the tiles wait with it, at rest (the reading is the
  // core's work). A read picture waits for the core's answer, as the page does for its modules.
  if (item.analysis === "pending") return <SimilarWaiting />;
  if (near?.id !== item.id || near.analysis !== item.analysis) return <SimilarWaiting settling />;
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
          More Like This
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

/** The section while its four are worked out: the title and four blank tiles, nothing to press. */
function SimilarWaiting({ settling = false }: { settling?: boolean }): ReactElement {
  return (
    <section
      className="sq-sheet-section sq-shell-similar"
      aria-busy="true"
      data-waiting=""
      data-settling={settling ? "" : undefined}
    >
      <h3>
        <span>Similar</span>
        {/* Holds the title row's height; hidden, so it is neither seen, read nor reached. */}
        <span className="sq-shell-link sq-shell-waiting-link">More Like This</span>
      </h3>
      <div className="sq-shell-similar-grid" aria-hidden="true">
        <span className="sq-shell-waiting-block" />
        <span className="sq-shell-waiting-block" />
        <span className="sq-shell-waiting-block" />
        <span className="sq-shell-waiting-block" />
      </div>
    </section>
  );
}
