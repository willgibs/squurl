// One collection, or one kept search, as a shelf: its name, then its first pictures whole on one line that runs off
// the window's edge. Only the pictures in view have elements. A trackpad moves the shelf sideways
// and the page up and down; a mouse has the button at the shelf's edge, and the keys ← and →.
import type { Collection, Item, ItemID } from "@squurl/api/types";
import {
  type CollectionMark,
  isSearchShelf,
  type ShelfID,
  type Shelf as ShelfItems,
  type Shelved,
  tileOf,
} from "@squurl/data";
import { SPRING_RELAYOUT, springEasing } from "@squurl/tokens";
import { Glass, Icon, IconButton } from "@squurl/ui";
import { ChevronLeft, ChevronRight, Ellipsis, Search } from "lucide-react";
import {
  memo,
  type ReactElement,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cardFace } from "../grid/face.ts";
import { cssColor } from "../grid/rows.ts";
import { roomOn } from "../grid/tile.ts";
import { playsOf } from "../plays.ts";
import { whyEmpty } from "../searches/words.ts";
import { cardWordsOf } from "../shell/cardWords.tsx";
import type { MediaOf } from "../shell/media.ts";
import { collectionDot, plural } from "../shell/messages.ts";
import { pageTile, pageWidthAt, WORDS_MEDIUM } from "../shell/pageTile.tsx";
import { CARD_WIDTH } from "../shell/views.ts";
import { CutName } from "./CutName.tsx";
import { NameField } from "./NameField.tsx";
import { displayName, fullName } from "./names.ts";
import { colorName } from "./palette.ts";
import {
  type PicturePlace,
  picturesBetween,
  placePictures,
  type ShelfPlace,
  shelfPage,
} from "./shelfLayout.ts";
import type { Shelves } from "./shelves.ts";
import { stillMotion } from "./stillMotion.ts";

/** Pictures this far past the shelf's edges have elements, so a scroll finds them drawn. */
const NEAR = 300;

/** What a menu hangs from: the pointer's point, or the button or name it was asked for on. */
export type MenuAnchor = Element | { getBoundingClientRect(): DOMRect };
export const pointAt = (x: number, y: number): MenuAnchor => ({
  getBoundingClientRect: () => new DOMRect(x, y, 0, 0),
});

/** What every shelf is drawn with. */
export interface ShelfDrawing {
  shelves: Shelves;
  mediaOf: MediaOf;
}

export interface ShelfActions {
  /** Opens its page, at the item that was pressed. */
  onOpen(c: Shelved, item?: ItemID): void;
  onFocus(c: Shelved): void;
  onPointerDown(e: ReactPointerEvent<HTMLElement>, c: Shelved): void;
  onRenamed(c: Shelved, name: string | null, left: boolean): void;
  onMenu(c: Shelved, anchor: MenuAnchor): void;
}

export interface ShelfProps extends ShelfDrawing {
  c: Shelved;
  parent: Collection | undefined;
  /** What a kept search asks for, where its name does not say it. */
  about: string | undefined;
  /** Its place among all shelves, those without elements too. */
  index: number;
  count: number;
  place: ShelfPlace;
  /** The page's width, which every shelf runs across. */
  width: number;
  /** How wide the place for the first pictures is: that of one at the shelf's full height. */
  emptyWidth: number;
  items: ShelfItems | undefined;
  mark: CollectionMark | undefined;
  tabbable: boolean;
  renaming: boolean;
  draggable: boolean;
  /** Being moved by the pointer: how far from its place, in px. */
  lifted: number | null;
  actions: ShelfActions;
  /** Another version of the records: the pictures are drawn again. */
  version: number;
}

function ShelfImpl(p: ShelfProps): ReactElement {
  const { c, parent, actions, items, place } = p;
  const name = fullName(c);
  const search = isSearchShelf(c) ? c : null;
  const own = isSearchShelf(c) ? null : c;
  const kind = search ? "search" : "collection";
  const color = colorName(own?.color);
  // A search is counted once it has been asked. Of pictures like one there are always the nearest
  // few, and their number says nothing.
  const count = items ? items.total : own?.itemCount;
  const counted = search?.likeId ? undefined : count;
  const strip = useRef<StripHandle>(null);
  return (
    <li
      className="sq-collection"
      data-index={p.index}
      data-id={c.id}
      // A target for files dropped from outside the window (round 17, R17-2 a3).
      data-drop={own ? `collection:${c.id}` : undefined}
      data-dragging={p.lifted === null ? undefined : ""}
      aria-setsize={p.count}
      aria-posinset={p.index + 1}
      style={{ transform: `translateY(${place.y + (p.lifted ?? 0)}px)` }}
      onContextMenu={(e) => {
        e.preventDefault();
        actions.onMenu(c, pointAt(e.clientX, e.clientY));
      }}
    >
      <div className="sq-collection-head">
        {p.renaming ? (
          <NameField
            initial={name}
            label={`Rename ${displayName(c)}`}
            onDone={(next, left) => actions.onRenamed(c, next, left)}
          />
        ) : (
          <a
            href={`#${kind}:${c.id}`}
            className="sq-collection-link"
            data-collection={c.id}
            aria-label={`${name}${counted === undefined ? "" : `, ${plural(counted, "item")}`}${p.about ? `, ${p.about}` : ""}${parent ? `, in ${displayName(parent)}` : ""}${color ? `, ${color}` : ""}`}
            aria-roledescription={p.draggable ? `${kind}, can be moved` : kind}
            tabIndex={p.tabbable ? 0 : -1}
            draggable={false}
            onClick={(e) => {
              e.preventDefault();
              actions.onOpen(c);
            }}
            onFocus={() => actions.onFocus(c)}
            onPointerDown={(e) => actions.onPointerDown(e, c)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              strip.current?.page(e.key === "ArrowLeft" ? -1 : 1);
            }}
          >
            {own?.color ? (
              <span
                className="sq-collection-dot"
                style={{ backgroundColor: own.color }}
                aria-hidden="true"
              />
            ) : null}
            {search ? (
              <span className="sq-collection-lens" aria-hidden="true">
                <Icon icon={Search} size={14} />
              </span>
            ) : null}
            {parent ? <span className="sq-collection-parent">{displayName(parent)}</span> : null}
            {parent ? <span className="sq-collection-slash">/</span> : null}
            <span className="sq-collection-title">
              <CutName name={name} />
            </span>
            {p.mark ? (
              // An agent app changed it: the dot of its row in the sidebar.
              <span
                className="sq-shell-rail-dot"
                role="img"
                aria-label={collectionDot(p.mark.clientName, p.mark.working)}
                data-working={p.mark.working ? "" : undefined}
              />
            ) : null}
            {p.about ? <span className="sq-collection-about">{p.about}</span> : null}
            {counted === undefined ? null : (
              <span className="sq-collection-count">{counted.toLocaleString("en-US")}</span>
            )}
            <Icon icon={ChevronRight} size={14} />
          </a>
        )}
        <IconButton
          className="sq-collection-actions"
          label={`Actions for ${displayName(c)}`}
          size={28}
          tabIndex={p.tabbable ? 0 : -1}
          onClick={(e) => actions.onMenu(c, e.currentTarget)}
        >
          <Icon icon={Ellipsis} />
        </IconButton>
      </div>
      {count === 0 ? (
        <EmptyShelf h={place.h} w={p.emptyWidth}>
          {search ? whyEmpty(search) : "Drop pictures here"}
        </EmptyShelf>
      ) : items ? (
        <Strip
          ref={strip}
          id={c.id}
          h={place.h}
          width={p.width}
          items={items}
          shelves={p.shelves}
          mediaOf={p.mediaOf}
          onOpen={(item) => actions.onOpen(c, item)}
          onPointerDown={(e) => actions.onPointerDown(e, c)}
        />
      ) : null}
    </li>
  );
}
export const Shelf = memo(ShelfImpl);

/**
 * Where a collection's first pictures go: one low row at rest, and a whole shelf high while
 * something is dragged over the page. It opens and closes as the shelves below it glide.
 */
function EmptyShelf({
  h,
  w,
  children,
}: {
  h: number;
  w: number;
  children: ReactNode;
}): ReactElement {
  const el = useRef<HTMLDivElement>(null);
  const was = useRef(h);
  useLayoutEffect(() => {
    const from = was.current;
    was.current = h;
    if (from === h || stillMotion()) return;
    const { duration, easing } = springEasing(SPRING_RELAYOUT);
    el.current?.animate([{ height: `${from}px` }, { height: `${h}px` }], { duration, easing });
  }, [h]);
  return (
    <div ref={el} className="sq-shelf-empty" style={{ height: h, width: w }}>
      {children}
    </div>
  );
}

// ------------------------------------------------------------------ pictures

export interface StripHandle {
  /** Moves one page on (1) or back (-1). */
  page(dir: 1 | -1): void;
}

interface StripProps extends ShelfDrawing {
  id: ShelfID;
  h: number;
  width: number;
  items: ShelfItems;
  onOpen(item?: ItemID): void;
  onPointerDown(e: ReactPointerEvent<HTMLElement>): void;
  ref: RefObject<StripHandle | null>;
}

function Strip(p: StripProps): ReactElement {
  const { items, h, width, shelves, id } = p;
  const el = useRef<HTMLDivElement>(null);
  const more = items.total - items.rows.length;
  const laid = useMemo(() => placePictures(items.rows, h, more, pageWidthAt), [items, h, more]);
  // Scrolled as it was left; the browser holds it to what there is.
  const most = Math.max(0, laid.width - width);
  const [left, setLeft] = useState(() => Math.min(most, shelves.place.lefts.get(id) ?? 0));
  const [from, to] = picturesBetween(laid.pictures, left - NEAR, left + width + NEAR);

  // biome-ignore lint/correctness/useExhaustiveDependencies: where it was left, once.
  useLayoutEffect(() => {
    if (el.current && left > 0) el.current.scrollLeft = left;
  }, []);
  // The pictures in view are drawn again only when others come into it, or an edge is reached.
  const onScroll = useCallback(() => {
    const at = el.current?.scrollLeft ?? 0;
    shelves.place.lefts.set(id, at);
    setLeft((was) => {
      const a = picturesBetween(laid.pictures, was - NEAR, was + width + NEAR);
      const b = picturesBetween(laid.pictures, at - NEAR, at + width + NEAR);
      const edge = (x: number) => (x <= 1 ? 0 : x >= most - 1 ? 2 : 1);
      return a[0] === b[0] && a[1] === b[1] && edge(was) === edge(at) ? was : at;
    });
  }, [shelves, id, laid, width, most]);

  const page = useCallback(
    (dir: 1 | -1) => {
      const node = el.current;
      if (!node) return;
      const all = laid.more ? [...laid.pictures, laid.more] : laid.pictures;
      node.scrollTo({
        left: shelfPage(all, laid.width, node.scrollLeft, width, dir),
        behavior: stillMotion() ? "instant" : "smooth",
      });
    },
    [laid, width],
  );
  useLayoutEffect(() => {
    p.ref.current = { page };
    return () => {
      p.ref.current = null;
    };
  }, [p.ref, page]);

  const rows = items.rows.slice(from, to);
  useLayoutEffect(() => shelves.request(rows.map((r) => r[0])));

  const edge = (dir: 1 | -1) => (
    <Glass material="chip" shape="none" className="sq-shelf-edge" data-dir={dir}>
      <IconButton
        label={dir === 1 ? "Show More Pictures" : "Show Earlier Pictures"}
        size={28}
        tone="on-glass"
        // The keyboard has ← and → on the shelf's name.
        tabIndex={-1}
        onClick={() => page(dir)}
      >
        <Icon icon={dir === 1 ? ChevronRight : ChevronLeft} />
      </IconButton>
    </Glass>
  );
  return (
    <div className="sq-shelf" style={{ height: h }} aria-hidden="true">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; the shelf's name opens the collection from the keyboard. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above. */}
      <div
        ref={el}
        className="sq-shelf-strip"
        onScroll={onScroll}
        onPointerDown={p.onPointerDown}
        onClick={(e) => {
          // The room past the last picture is the page's, not the shelf's.
          const at = (e.target as HTMLElement).closest<HTMLElement>(
            ".sq-shelf-picture, .sq-shelf-more",
          );
          if (at) p.onOpen(at.dataset.item as ItemID | undefined);
        }}
      >
        <div className="sq-shelf-line" style={{ width: laid.width, height: h }}>
          {rows.map((row, i) => (
            <Picture
              key={row[0]}
              id={row[0]}
              color={cssColor(row[3])}
              at={laid.pictures[from + i] as PicturePlace}
              h={h}
              record={shelves.record(row[0])}
              shelves={shelves}
              mediaOf={p.mediaOf}
            />
          ))}
          {laid.more && laid.more.x < left + width + NEAR ? (
            <div
              className="sq-shelf-more"
              style={{ transform: `translateX(${laid.more.x}px)`, width: laid.more.w }}
            >
              {`${more.toLocaleString("en-US")} more`}
            </div>
          ) : null}
        </div>
      </div>
      {left > 1 ? edge(-1) : null}
      {left < most - 1 ? edge(1) : null}
    </div>
  );
}

/** One picture of a collection, where another place than its shelf shows a few of them. */
export function ShelfPicture({
  row,
  at,
  h,
  shelves,
  mediaOf,
}: ShelfDrawing & { row: ShelfItems["rows"][number]; at: PicturePlace; h: number }): ReactElement {
  return (
    <Picture
      id={row[0]}
      color={cssColor(row[3])}
      at={at}
      h={h}
      record={shelves.record(row[0])}
      shelves={shelves}
      mediaOf={mediaOf}
    />
  );
}

interface PictureProps extends ShelfDrawing {
  id: ItemID;
  color: string;
  at: PicturePlace;
  h: number;
  record: Item | undefined;
}

const Picture = memo(function Picture(p: PictureProps): ReactElement {
  const { record, at, h, shelves } = p;
  const [failed, setFailed] = useState<string | undefined>();
  // An item without a picture shows its own words, as its card in the grid does.
  const words = record ? cardWordsOf(record, h < WORDS_MEDIUM ? "small" : "medium") : null;
  // A picture is as sharp as it is wide here, whatever the size chosen for the grid's cards.
  const drawnAt = at.w > CARD_WIDTH.medium ? "large" : "medium";
  const picture = record ? p.mediaOf(record, "card", drawnAt) : undefined;
  const face = cardFace(words, picture, failed, true);
  const src = face.src;
  const page = pageTile(face.words ? undefined : record, h);
  return (
    <div
      className="sq-shelf-picture sq-page-tile"
      data-item={p.id}
      data-words={face.words ? "" : undefined}
      data-plays={src && record ? playsOf(record, p.mediaOf) : undefined}
      {...page.at}
      style={{
        ...page.style,
        transform: `translateX(${at.x}px)`,
        width: at.w,
        backgroundColor: (!face.words && !page.page && p.color) || undefined,
      }}
    >
      {src ? (
        <img
          src={src}
          alt=""
          decoding="async"
          draggable={false}
          style={page.page ? { backgroundColor: tileOf(record?.color) } : roomOn(p.color)}
          data-loaded={shelves.wasDrawn(src) ? "" : undefined}
          onLoad={(e) => {
            shelves.markDrawn(src);
            e.currentTarget.dataset.loaded = "";
          }}
          onError={() => setFailed(src)}
        />
      ) : null}
      {page.foot}
      {face.words ? <div className="sq-shelf-words">{words?.render(at.w, h, false)}</div> : null}
    </div>
  );
});
