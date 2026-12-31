// One of the pictures that are compared: the card's own first, which is there at once, and the full one
// over it as soon as it can be drawn. A GIF runs; a video shows its frame, and plays when it is told to.
import { isPage } from "@squurl/api/page-card";
import type { Item, ItemID } from "@squurl/api/types";
import { tileOf } from "@squurl/data";
import { memo, type ReactElement, useCallback, useState } from "react";
import { roomOn } from "../grid/tile.ts";
import { isSvg } from "../shell/details.ts";
import type { MediaOf } from "../shell/media.ts";
import type { CardSize } from "../shell/views.ts";

/** What an SVG's preview is wide, and the widths it is asked for beyond that. */
const SVG_FROM = 1536;
const SVG_MOST = 8192;
const SVG_STEPS = [3072, 6144, SVG_MOST];

export const ComparedPicture = memo(function ComparedPicture(p: {
  item: Item;
  mediaOf: MediaOf;
  size: CardSize;
  /** Something else shows it now. */
  away: boolean;
  /** Points of the screen for each of its own, at Fit and as it is zoomed. */
  fit: number;
  scale: number;
  /** An SVG drawn so many pixels wide; absent where nothing draws it. */
  svg?: ((item: Item, width: number) => string | undefined) | undefined;
  /** How many pixels of the screen it is wide. */
  pixels: number;
  playing: boolean;
  seat(id: ItemID, pane: HTMLElement | null): void;
  onVideo(id: ItemID, el: HTMLVideoElement | null): void;
}): ReactElement {
  const { item, mediaOf, seat } = p;
  const card = mediaOf(item, "card", p.size);
  // An SVG has no size of its own: it is drawn anew as it is seen larger, and stays that fine.
  const [fine, setFine] = useState(0);
  const step = SVG_STEPS.find((w) => w >= p.pixels) ?? SVG_MOST;
  const wants = p.svg && isSvg(item) && p.pixels > SVG_FROM ? step : 0;
  if (wants > fine) setFine(wants);
  const full = (fine > 0 && p.svg?.(item, fine)) || mediaOf(item, "focus");
  const plays = item.kind === "video" ? mediaOf(item, "play") : undefined;
  /** The address of the full picture that is drawn; it stays until a finer one is. */
  const [drawn, setDrawn] = useState<string>();
  // Mounted with the first press, and kept: paused, it stands on the frame it came to.
  const [played, setPlayed] = useState(false);
  if (p.playing && !played) setPlayed(true);
  const [broken, setBroken] = useState(false);
  // A logo stands on a tile with some room around it, as on its card.
  const tile = tileOf(item.color);
  const room = roomOn(item.color);
  const { id } = item;
  const seated = useCallback((el: HTMLDivElement | null) => seat(id, el), [seat, id]);
  const { onVideo } = p;
  const screen = useCallback((el: HTMLVideoElement | null) => onVideo(id, el), [onVideo, id]);
  return (
    <div
      ref={seated}
      className="sq-compare-pane"
      data-away={p.away || undefined}
      aria-hidden="true"
    >
      <div
        className="sq-compare-picture"
        data-line={isPage(item) || (p.fit >= 1 && !tile) ? "" : undefined}
        data-small={p.fit >= 1 && !tile ? "" : undefined}
        data-pixels={p.scale >= 2 - 1e-6 && !isSvg(item) && !plays ? "" : undefined}
        style={{ background: tile }}
      >
        {drawn !== full && (drawn ?? card) ? (
          <img src={drawn ?? card} alt="" draggable={false} decoding="sync" style={room} />
        ) : null}
        {full ? (
          <img
            key={full}
            src={full}
            alt=""
            draggable={false}
            data-late={drawn === full ? undefined : ""}
            style={room}
            onLoad={(e) => {
              const done = () => setDrawn(full);
              e.currentTarget.decode().then(done, done);
            }}
          />
        ) : null}
        {plays && played && !broken ? (
          <video
            ref={screen}
            src={plays}
            muted
            playsInline
            loop
            preload="auto"
            onError={() => setBroken(true)}
          />
        ) : null}
      </div>
    </div>
  );
});
