// The hidden collections, which stand on top of the Hidden view over the items there: each a short
// shelf of its pictures that opens its page, as its shelf on the Collections page does. One that lies
// in a hidden collection is hidden with it, and is named there.
import type { Collection, KeptSearch } from "@squurl/api/types";
import { Icon, IconButton } from "@squurl/ui";
import { Ellipsis, Layers } from "lucide-react";
import {
  type ReactElement,
  type RefObject,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { PREFERENCES, usePreference } from "../preferences.ts";
import { onResize } from "../resize.ts";
import { useGridScroll } from "../shell/headScroll.ts";
import { isMenuKey } from "../shell/keys.ts";
import { plural } from "../shell/messages.ts";
import { collectionView } from "../shell/views.ts";
import { CollectionPicturesContext, nothing } from "./CollectionPicture.tsx";
import { HIDDEN_LINE, insideWords } from "./hiddenWords.ts";
import { displayName, fullName, shownItems } from "./names.ts";
import { type MenuAnchor, pointAt, ShelfPicture } from "./Shelf.tsx";
import { placePictures } from "./shelfLayout.ts";
import type { Shelves } from "./shelves.ts";

/** Between the head's foot and the first cards. */
const HEAD_GAP = 24;
/** One shelf: its size, the gap between its pictures, and the least of one that is worth showing. */
const TILE = { width: 264, height: 132, gap: 3, least: 44 };
const none = () => 0;

export interface HiddenHeadProps {
  /** Every collection, those in sight too: a hidden one may lie in one of them. */
  collections: readonly Collection[];
  hidden: readonly Collection[];
  searches: readonly KeptSearch[];
  shelves: Shelves | null;
  hiddenCount: number | undefined;
  area: RefObject<HTMLElement | null>;
  onRoom(px: number): void;
  onOpen(c: Collection): void;
  onMenu(c: Collection, anchor: MenuAnchor): void;
}

export function HiddenHead(p: HiddenHeadProps): ReactElement {
  const { hidden, shelves, onRoom } = p;
  const head = useRef<HTMLElement>(null);
  useGridScroll(head, p.area);
  useLayoutEffect(() => {
    const el = head.current;
    if (!el) return;
    return onResize([el], () => onRoom(el.offsetTop + el.offsetHeight + HEAD_GAP));
  }, [onRoom]);
  // Drawn again as pictures are read.
  useSyncExternalStore(
    shelves?.subscribe ?? nothing,
    shelves?.getSnapshot ?? none,
    shelves?.getSnapshot ?? none,
  );
  const tops = useMemo(() => {
    const out = new Set(hidden.map((c) => c.id));
    return hidden.filter((c) => !c.parentId || !out.has(c.parentId));
  }, [hidden]);
  const [order] = usePreference(PREFERENCES.order);
  const { collections, searches, hiddenCount } = p;
  useLayoutEffect(() => {
    if (!shelves) return;
    shelves.store.follow([...collections, ...hidden], order, hiddenCount, searches);
    shelves.store.want(tops.map((c) => c.id));
  }, [shelves, collections, hidden, order, hiddenCount, searches, tops]);
  // Out of sight, nothing is read.
  useLayoutEffect(() => () => shelves?.store.want([]), [shelves]);
  return (
    <header ref={head} className="sq-shell-head sq-hidden-head">
      <p className="sq-shell-view-line">{HIDDEN_LINE}</p>
      <ul className="sq-hidden-shelves" aria-label="Hidden collections">
        {tops.map((c) => (
          <HiddenShelf
            key={c.id}
            c={c}
            parent={collections.find((x) => x.id === c.parentId)}
            inside={hidden.filter((x) => x.parentId === c.id)}
            shelves={shelves}
            onOpen={p.onOpen}
            onMenu={p.onMenu}
          />
        ))}
      </ul>
    </header>
  );
}

function HiddenShelf({
  c,
  parent,
  inside,
  shelves,
  onOpen,
  onMenu,
}: Pick<HiddenHeadProps, "shelves" | "onOpen" | "onMenu"> & {
  c: Collection;
  parent: Collection | undefined;
  inside: readonly Collection[];
}): ReactElement {
  const { mediaOf } = useContext(CollectionPicturesContext);
  const items = shelves?.store.get(c.id);
  const laid = useMemo(() => {
    const all = items?.rows ?? [];
    const { pictures } = placePictures(all, TILE.height, 0);
    const out: { row: (typeof all)[number]; at: { x: number; w: number } }[] = [];
    let x = 0;
    for (const [i, row] of all.entries()) {
      const w = pictures[i]?.w;
      if (w === undefined || TILE.width - x < TILE.least) break;
      out.push({ row, at: { x, w } });
      x += w + TILE.gap;
    }
    // The last one fills what is left, cut or widened, so that no sliver of another stands there.
    const last = out.at(-1);
    if (last && (x > TILE.width || out.length < all.length)) last.at.w = TILE.width - last.at.x;
    return out;
  }, [items]);
  useLayoutEffect(() => shelves?.request(laid.map(({ row }) => row[0])));
  const name = fullName(c);
  const count = items?.total ?? shownItems(c);
  const facts = [plural(count, "item"), insideWords(inside)].filter(Boolean).join(", ");
  return (
    <li
      className="sq-hidden-shelf"
      data-id={c.id}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(c, pointAt(e.clientX, e.clientY));
      }}
    >
      <a
        href={`#${collectionView(c.id)}`}
        className="sq-hidden-shelf-link"
        aria-label={`${name}, ${facts}${parent ? `, in ${displayName(parent)}` : ""}`}
        draggable={false}
        onClick={(e) => {
          e.preventDefault();
          onOpen(c);
        }}
        onKeyDown={(e) => {
          if (!isMenuKey(e)) return;
          e.preventDefault();
          onMenu(c, e.currentTarget);
        }}
      >
        <span className="sq-hidden-shelf-pictures" style={{ height: TILE.height }}>
          {count === 0 ? <Icon icon={Layers} size={20} /> : null}
          {shelves
            ? laid.map(({ row, at }) => (
                <ShelfPicture
                  key={row[0]}
                  row={row}
                  at={at}
                  h={TILE.height}
                  shelves={shelves}
                  mediaOf={mediaOf}
                />
              ))
            : null}
        </span>
        <span className="sq-hidden-shelf-name">
          {parent ? (
            <span className="sq-hidden-shelf-parent">{`${displayName(parent)} / `}</span>
          ) : null}
          {name}
        </span>
        <span className="sq-hidden-shelf-facts">{facts}</span>
      </a>
      <IconButton
        className="sq-hidden-shelf-actions"
        label={`Actions for ${displayName(c)}`}
        size={24}
        tone="muted"
        aria-haspopup="menu"
        onClick={(e) => onMenu(c, e.currentTarget)}
      >
        <Icon icon={Ellipsis} size={14} />
      </IconButton>
    </li>
  );
}
