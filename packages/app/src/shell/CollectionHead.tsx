// A collection's own page says where you are: its name at the head of the grid, how many items it
// shows and the collections inside it, then the line of an agent app that changed it. It scrolls
// away with the grid. The grid's top inset is its height, so a long name or many collections
// inside move the cards down and never run into them.
import type { Collection } from "@squurl/api/types";
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { CollectionPicture } from "../collections/CollectionPicture.tsx";
import { displayName, fullName } from "../collections/names.ts";
import { useGridScroll } from "./headScroll.ts";
import { itemsShown, plural } from "./messages.ts";
import { collectionView } from "./views.ts";

/** Between the head's foot and the first cards. */
const HEAD_GAP = 22;
/** The grid's top inset before the head is measured: a name of one line over one row of facts. */
export const HEAD_ROOM = 156;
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
    const measure = () => onRoom(el.offsetTop + el.offsetHeight + HEAD_GAP);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [onRoom]);

  // The count last known stays while the grid asks again (each letter typed asks).
  const words = useRef<string | null>(null);
  if (p.total !== null) {
    words.current = p.narrowed ? itemsShown(c.itemCount, p.total) : itemsShown(p.total);
  }
  const facts = words.current ?? itemsShown(c.itemCount);

  const parent = p.collections.find((x) => x.id === c.parentId);
  const inside = p.collections.filter((x) => x.parentId === c.id);
  const [all, setAll] = useState(false);
  const shown = all ? inside : inside.slice(0, INSIDE_FIRST);
  return (
    <header ref={head} className="sq-shell-head" data-collection={c.id}>
      <h1 className="sq-shell-head-name">
        {parent ? (
          // The way up, and where a collection inside another is, as its shelf says it.
          <span className="sq-shell-head-parent">
            <a
              href={`#${collectionView(parent.id)}`}
              draggable={false}
              onClick={(e) => {
                e.preventDefault();
                p.onOpen(parent);
              }}
            >
              {displayName(parent)}
            </a>
            {" / "}
          </span>
        ) : null}
        {fullName(c)}
      </h1>
      <div className="sq-shell-head-facts">
        {/* An empty collection's page says so in its middle; "0 items" would say it twice. */}
        {c.itemCount > 0 || p.narrowed ? <span>{facts}</span> : null}
        {inside.length > 0 ? (
          <nav className="sq-shell-head-inside" aria-label={`Inside ${fullName(c)}`}>
            {shown.map((x) => {
              const id = collectionView(x.id);
              return (
                <a
                  key={x.id}
                  href={`#${id}`}
                  className="sq-shell-head-link"
                  aria-label={`${fullName(x)}, ${plural(x.itemCount, "item")}`}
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
                  <span className="sq-shell-head-link-name">{fullName(x)}</span>
                  <span className="sq-shell-head-count">{x.itemCount.toLocaleString()}</span>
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
