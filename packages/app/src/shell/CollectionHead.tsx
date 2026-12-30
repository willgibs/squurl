// A collection's own page says where you are: its name at the head of the grid, how many items it
// shows and the collections inside it, then the line of an agent app that changed it. It scrolls
// away with the grid. The grid's top inset is its height, so a long name or many collections
// inside move the cards down and never run into them.
import type { Collection } from "@squurl/api/types";
import { Icon, IconButton } from "@squurl/ui";
import { Ellipsis } from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { CollectionPicture } from "../collections/CollectionPicture.tsx";
import { CutName } from "../collections/CutName.tsx";
import { displayName, fullName, shownItems } from "../collections/names.ts";
import { onResize } from "../resize.ts";
import { HeadName } from "./HeadName.tsx";
import { useGridScroll } from "./headScroll.ts";
import { plural } from "./messages.ts";
import { itemsShown } from "./partWords.ts";
import { HiddenSign, SavesHere } from "./SavesSigns.tsx";
import { collectionView } from "./views.ts";

/** Between the head's foot and the first cards. */
const HEAD_GAP = 22;
/** Collections inside it shown at once; the rest wait behind one button. */
const INSIDE_FIRST = 12;

export interface CollectionHeadProps {
  c: Collection;
  collections: readonly Collection[];
  /** The items the grid shows, once it knows. */
  total: number | null;
  /** Words, chips or kinds narrow the page: `total` is what was found. */
  narrowed: boolean;
  onOpen(c: Collection): void;
  /** The grid's area, whose scroller the head moves with. */
  area: RefObject<HTMLElement | null>;
  /** The grid's top inset the head needs, before paint. */
  onRoom(px: number): void;
  /** Opens its menu, the one of its row; absent where nothing can be done with it. */
  onMenu?: ((from: Element) => void) | undefined;
  /** New items go to it: ends that. */
  onSavesEnd?: (() => void) | undefined;
  /** It is out of sight: what brings it back, or the one it is hidden with; and the Hidden view. */
  hidden?: { onUnhide?: (() => void) | undefined; onUp(): void } | undefined;
  /** Said in place of how many items it shows. */
  facts?: string | undefined;
  /** The line of an agent app that changed the collection. */
  children?: ReactNode;
}

export function CollectionHead(p: CollectionHeadProps): ReactElement {
  const { c, onRoom } = p;
  const head = useRef<HTMLElement>(null);
  useGridScroll(head, p.area);
  useLayoutEffect(() => {
    const el = head.current;
    if (!el) return;
    return onResize([el], () => onRoom(el.offsetTop + el.offsetHeight + HEAD_GAP));
  }, [onRoom]);

  // The count last known stays while the grid asks again (each letter typed asks).
  const words = useRef<string | null>(null);
  const own = shownItems(c);
  if (p.total !== null) {
    words.current = p.narrowed ? itemsShown(own, p.total) : itemsShown(p.total);
  }
  const facts = p.facts ?? words.current ?? itemsShown(own);

  const parent = p.collections.find((x) => x.id === c.parentId);
  const inside = p.collections.filter((x) => x.parentId === c.id);
  const [all, setAll] = useState(false);
  const shown = all ? inside : inside.slice(0, INSIDE_FIRST);
  const { onMenu, onSavesEnd, hidden } = p;
  const up = parent
    ? { name: displayName(parent), href: collectionView(parent.id), go: () => p.onOpen(parent) }
    : hidden && { name: "Hidden", href: "hidden", go: hidden.onUp };
  const title = (
    <HeadName
      up={
        // Where a collection inside another is, as its shelf says it.
        up && {
          name: up.name,
          way: (words) => (
            <a
              href={`#${up.href}`}
              draggable={false}
              onClick={(e) => {
                e.preventDefault();
                up.go();
              }}
            >
              {words}
            </a>
          ),
        }
      }
    >
      {fullName(c)}
    </HeadName>
  );
  return (
    <header ref={head} className="sq-shell-head" data-shelf={c.id}>
      {onMenu ? (
        <div className="sq-search-title">
          {title}
          <IconButton
            size={24}
            className="sq-search-more"
            tone="muted"
            label={`Actions for ${displayName(c)}`}
            aria-haspopup="menu"
            onClick={(e) => onMenu(e.currentTarget)}
          >
            <Icon icon={Ellipsis} size={14} />
          </IconButton>
        </div>
      ) : (
        title
      )}
      <div className="sq-shell-head-facts">
        {/* An empty collection's page says so in its middle; "0 items" would say it twice. */}
        {own > 0 || p.narrowed ? <span>{facts}</span> : null}
        {hidden ? <HiddenSign with={parent} onUnhide={hidden.onUnhide} /> : null}
        {onSavesEnd ? <SavesHere onEnd={onSavesEnd} /> : null}
        {inside.length > 0 ? (
          <nav className="sq-shell-head-inside" aria-label={`Inside ${fullName(c)}`}>
            {shown.map((x) => {
              const id = collectionView(x.id);
              return (
                <a
                  key={x.id}
                  href={`#${id}`}
                  className="sq-shell-head-link"
                  aria-label={`${fullName(x)}, ${plural(shownItems(x), "item")}`}
                  // Saves dragged here are added to it, as on its row in the sidebar.
                  data-drop={id}
                  draggable={false}
                  onClick={(e) => {
                    e.preventDefault();
                    p.onOpen(x);
                  }}
                >
                  <span className="sq-shell-head-mark" aria-hidden="true">
                    <CollectionPicture id={x.id} />
                  </span>
                  <span className="sq-shell-head-link-name">
                    <CutName name={fullName(x)} />
                  </span>
                  <span className="sq-shell-head-count">
                    {shownItems(x).toLocaleString("en-US")}
                  </span>
                </a>
              );
            })}
            {shown.length < inside.length ? (
              <button
                type="button"
                className="sq-unbutton sq-shell-head-link sq-shell-head-more"
                onClick={() => {
                  setAll(true);
                  // The button goes: focus goes to the first collection it brought.
                  requestAnimationFrame(() =>
                    head.current
                      ?.querySelectorAll<HTMLElement>(".sq-shell-head-link")
                      [INSIDE_FIRST]?.focus(),
                  );
                }}
              >
                {`Show ${inside.length - shown.length} More`}
              </button>
            ) : null}
          </nav>
        ) : null}
      </div>
      {p.children ? <p className="sq-shell-view-line">{p.children}</p> : null}
    </header>
  );
}
