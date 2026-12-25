// Rediscover's page, under the stage: the end where the day's saves lie together, and what it says
// while there is nothing to show. The stage covers it while the day goes on.
import { isPage } from "@squurl/api/page-card";
import type { Item, ItemID } from "@squurl/api/types";
import { countWord, type RediscoverEnd, tileOf } from "@squurl/data";
import { Button, Icon } from "@squurl/ui";
import { LayoutDashboard } from "lucide-react";
import {
  type CSSProperties,
  type ReactElement,
  type RefObject,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Origin } from "../boards/useBoards.ts";
import { pictureOnPage } from "../grid/layout.ts";
import type { MorphHost } from "../grid/morph.ts";
import { backFromLayer, TabRound } from "../grid/TabRound.tsx";
import { pictureOnTile, roomOn } from "../grid/tile.ts";
import { onResize } from "../resize.ts";
import { cardWordsOf } from "../shell/cardWords.tsx";
import { spokenLabel } from "../shell/labels.ts";
import type { MediaOf } from "../shell/media.ts";
import { errorText } from "../shell/messages.ts";
import { pageTile, pageWidthAt } from "../shell/pageTile.tsx";
import { LoadingState } from "../shell/States.tsx";
import { type Room, rowsOf, TALLEST } from "./rows.ts";
import type { RediscoverPlace } from "./useRediscover.ts";

/** Around the rows: the window's sides, the line of the buttons, and the words under them. */
const SIDE = 48;
const TOP = 82;
const WORDS = 214;
/** A save with no picture lies as a card of this shape. */
const CARD_RATIO = 0.8;
/**
 * Width over height of a save's tile. A page's foot is about as high on any tile, so a lower one is
 * narrower than this says: the tallest says how much room it can take.
 */
const shapeOf = (item: Item): number =>
  isPage(item) ? pageWidthAt(TALLEST, item.width, item.height) / TALLEST : item.width / item.height;

export interface RediscoverPageProps {
  place: RediscoverPlace;
  /** The save on the stage, which lies over the page; null while the stage is closed. */
  covered: ItemID | null;
  mediaOf: MediaOf;
  isMissing(id: ItemID): boolean;
  /** A new board of the saves that lie together at the end, which travel onto it from there. */
  onMakeBoard(ids: readonly ItemID[], from: Origin): void;
}

export function RediscoverPage(p: RediscoverPageProps): ReactElement {
  const { place, covered } = p;
  const { snap, tiles } = place;
  const page = useRef<HTMLDivElement>(null);
  const young = snap?.young ?? null;

  // Going back from the end, a save flies from its place in it: the end stays under the stage.
  const [ended, setEnded] = useState<RediscoverEnd | null>(null);
  const end = snap?.end ?? null;
  if (end && ended !== end) setEnded(end);
  const current = snap?.current?.id;
  const together = end ?? (ended?.items.some((i) => i.id === current) ? ended : null);

  // The focus comes in with the page, and again as the stage closes onto the end. A young library's
  // page stands beside the rail, which keeps what it has.
  const takes = !covered && young === null;
  useLayoutEffect(() => {
    if (takes) page.current?.focus({ preventScroll: true });
  }, [takes]);
  // One opened from the end, or that the person went on to, has it once its picture has landed.
  const opened = useRef<ItemID | null>(null);
  if (covered) opened.current = place.steps ? null : covered;
  useImperativeHandle(
    tiles,
    () =>
      hostOf(page, () => {
        const tile = page.current?.querySelector<HTMLElement>(`[data-id="${opened.current}"]`);
        if (document.activeElement === page.current) tile?.focus({ preventScroll: true });
      }),
    [],
  );

  const wait = snap?.error ? (
    <div className="sq-shell-state" role="alert">
      <h2 className="sq-shell-state-title">Rediscover could not be opened</h2>
      <p className="sq-shell-state-text">{errorText(snap.error)}</p>
    </div>
  ) : !snap?.current ? (
    <LoadingState />
  ) : null;

  return (
    <div
      ref={page}
      className="sq-rediscover"
      tabIndex={-1}
      inert={covered !== null}
      data-beside-rail={young !== null || undefined}
      {...(young !== null
        ? { role: "region", "aria-label": "Rediscover" }
        : {
            role: "dialog",
            "aria-modal": true,
            onKeyDown: backFromLayer,
            ...(end
              ? { "aria-labelledby": "sq-rediscover-end", "aria-describedby": "sq-rediscover-next" }
              : { "aria-label": "Rediscover" }),
          })}
    >
      <TabRound box={page} on={young === null}>
        {young !== null ? (
          <div className="sq-shell-state" role="status">
            <h2 className="sq-shell-state-title">Nothing to rediscover yet</h2>
            <p className="sq-shell-state-text">{young}</p>
          </div>
        ) : together ? (
          <End {...p} end={together} onMakeBoard={(ids) => p.onMakeBoard(ids, fromTiles(page))} />
        ) : (
          wait
        )}
        {covered ? null : (
          <div className="sq-rediscover-corner">
            <Button variant="glass" onClick={place.leave}>
              Done
            </Button>
          </div>
        )}
      </TabRound>
    </div>
  );
}

/** Where the end's saves lie: a board of them comes from there, and the page goes as it shows. */
function fromTiles(page: RefObject<HTMLElement | null>): Origin {
  return {
    ground: true,
    cards() {
      const tiles = page.current?.querySelectorAll<HTMLElement>(".sq-rediscover-tile") ?? [];
      return {
        at: new Map(
          [...tiles].map((el) => [el.dataset.id as ItemID, el.getBoundingClientRect()] as const),
        ),
        leave: () => () => {},
      };
    },
  };
}

/** The day's saves together, each of which opens, and what comes tomorrow. */
function End(
  p: Omit<RediscoverPageProps, "onMakeBoard"> & {
    end: RediscoverEnd;
    onMakeBoard(ids: readonly ItemID[]): void;
  },
): ReactElement {
  const { end, place, mediaOf } = p;
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Room>({ w: 1104, h: 484 });
  useLayoutEffect(() => {
    const el = box.current?.parentElement;
    if (!el) return;
    const measure = () =>
      setRoom({ w: el.clientWidth - 2 * SIDE, h: el.clientHeight - TOP - WORDS });
    return onResize([el], measure);
  }, []);

  const pictures = end.items.map((item) => (p.isMissing(item.id) ? null : mediaOf(item, "card")));
  const rows = rowsOf(
    end.items.map((item, i) => (pictures[i] ? shapeOf(item) : CARD_RATIO)),
    room,
  );
  return (
    <div ref={box} className="sq-rediscover-end">
      {end.items.length > 0 ? (
        <div className="sq-rediscover-rows">
          {rows.map((row) => (
            <div key={row[0]?.index} className="sq-rediscover-row">
              {row.map(({ index, w: room, h }) => {
                const item = end.items[index] as Item;
                const src = pictures[index];
                const page = pageTile(src ? item : undefined, h);
                const tile = src ? tileOf(item.color) : undefined;
                const w = page.page
                  ? Math.min(room, pageWidthAt(h, item.width, item.height))
                  : room;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="sq-unbutton sq-rediscover-tile sq-page-tile"
                    data-id={item.id}
                    data-words={src ? undefined : ""}
                    {...page.at}
                    aria-label={spokenLabel(item)}
                    style={
                      {
                        ...page.style,
                        width: w,
                        height: h,
                        backgroundColor: page.page ? undefined : tile,
                        "--sq-tile": index,
                      } as CSSProperties
                    }
                    onClick={() => place.openFromEnd(item.id)}
                  >
                    {src ? (
                      <img
                        src={src}
                        alt=""
                        draggable={false}
                        style={page.page ? { backgroundColor: tile } : roomOn(item.color)}
                      />
                    ) : (
                      // As its card in the grid.
                      <span className="sq-grid-words">
                        {cardWordsOf(item, "small", p.isMissing(item.id))?.render(w, h, false)}
                      </span>
                    )}
                    {page.foot}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      ) : null}
      <h2 id="sq-rediscover-end" className="sq-shell-state-title">
        {end.title}
      </h2>
      <p id="sq-rediscover-next" className="sq-rediscover-next">
        {end.line}
      </p>
      <div className="sq-rediscover-onward">
        {end.items.length > 1 ? (
          <Button
            variant="neutral"
            size="sm"
            icon={<Icon icon={LayoutDashboard} size={14} />}
            // The second click of a double click would make another.
            onClick={(e) => e.detail <= 1 && p.onMakeBoard(end.items.map((i) => i.id))}
          >
            Make a Board
          </Button>
        ) : null}
        {end.another > 0 ? (
          <Button variant="neutral" size="sm" onClick={place.another}>
            Another {countWord(end.another)}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** The end's saves as the stage's flights know the grid's cards. */
function hostOf(page: RefObject<HTMLElement | null>, landed: () => void): MorphHost<ItemID> {
  const all = () => page.current?.querySelectorAll<HTMLElement>(".sq-rediscover-tile") ?? [];
  const tile = (id: ItemID) => [...all()].find((el) => el.dataset.id === id) ?? null;
  return {
    sourceRect(id) {
      const el = tile(id);
      const r = el?.getBoundingClientRect();
      if (!r) return null;
      const card = { x: r.x, y: r.y, w: r.width, h: r.height };
      const img = el?.querySelector("img");
      if (img && el?.dataset.page !== undefined)
        return pictureOnPage(
          card,
          r.height - img.clientHeight,
          img.naturalWidth,
          img.naturalHeight,
        );
      return img?.style.scale ? pictureOnTile(card) : card;
    },
    naturalSize: () => null,
    reveal: (id) => tile(id)?.scrollIntoView({ block: "nearest" }),
    pin: () => () => {},
    setHidden(id) {
      for (const el of all()) el.toggleAttribute("data-away", el.dataset.id === id);
      if (id === null) landed();
    },
  };
}
