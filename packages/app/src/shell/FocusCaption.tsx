// The line under a picture while the Inspector is hidden: its name and where it came from, the
// least a label can say. It is one of the stage's controls, so it recedes with them and comes back
// with every step: at rest only the picture stays.
import type { Item } from "@squurl/api/types";
import type { ReactElement } from "react";
import { linkAddress } from "./address.ts";
import { AddressLink } from "./InspectorSource.tsx";
import { cleanName, itemName } from "./labels.ts";
import { sourceWords } from "./source.ts";
import type { Rect } from "./zoom.ts";

/** Under a picture narrower than this the line is this wide, centered on it. */
const LEAST = 360;
/** Its distance under the picture; with its own 20 px it stands inside the stage's foot. */
const GAP = 14;

export function FocusCaption(p: {
  item: Item;
  /** What to do, said in its place while a detail is being made. */
  hint?: string | null | undefined;
  /** Where the picture is drawn, and the stage's width. */
  at: Rect;
  stageWidth: number;
  /** The view's side margin. */
  margin: number;
}): ReactElement | null {
  const name = cleanName(itemName(p.item));
  const source = sourceWords(p.item);
  const link = linkAddress(p.item);
  if (!name && !source && !p.hint) return null;
  const width = Math.min(Math.max(p.at.w, LEAST), p.stageWidth - 2 * p.margin);
  const left = Math.max(p.margin, p.at.x + (p.at.w - width) / 2);
  return (
    <p
      className="sq-focus-caption"
      data-centered={p.at.w < width || undefined}
      style={{ left, width, top: p.at.y + p.at.h + GAP }}
    >
      {p.hint ? (
        <>
          <b>{p.hint}</b>
          <span>Esc to cancel</span>
        </>
      ) : null}
      {name && !p.hint ? <b>{name}</b> : null}
      {p.hint ? null : source && link ? (
        <AddressLink
          url={link}
          tip={cleanName(link, 512)}
          parts={[source]}
          className="sq-shell-link sq-focus-caption-source sq-reach"
          wide
          above
        />
      ) : source ? (
        <span className="sq-focus-caption-source">{source}</span>
      ) : null}
    </p>
  );
}
