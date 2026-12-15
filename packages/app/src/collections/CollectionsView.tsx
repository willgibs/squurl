// The Collections mode (board "C1 · Collections"): a quiet index where the covers do the
// talking. A header with the count and the order, then a grid of covers, each with its name and
// count. Collections are made, renamed, recoloured, given a cover, reordered and deleted here;
// opening one shows its saves in the library grid.
import type { Collection, CollectionID, HexColor, Item } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { moveCollection, siblingIndex, siblingPlace } from "@squurl/data";
import {
  Button,
  Glass,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSubmenu,
  MenuTrigger,
  modalOpen,
  Popover,
  PopoverContent,
  SwatchButton,
  useRenameField,
} from "@squurl/ui";
import { Check, ChevronDown, Ellipsis } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactElement,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { plural } from "../shell/messages.ts";
import { LoadingState } from "../shell/States.tsx";
import { displayName, fullName, NAME_MAX } from "./names.ts";
import { COLLECTION_COLORS, colorName } from "./palette.ts";
import { type CollectionsController, useCovers } from "./useCollections.ts";

export type CollectionSort = "custom" | "updated" | "name";

const SORTS: { id: CollectionSort; label: string }[] = [
  // DERIVED: the board shows "Recently Updated"; dragging needs an order of the person's own.
  { id: "custom", label: "Your Order" },
  { id: "updated", label: "Recently Updated" },
  { id: "name", label: "Name" },
];

/** Pixels a press moves before it becomes a drag (the grid's slop). */
const DRAG_SLOP = 4;

const hex = (c: number | undefined): string | undefined =>
  c === undefined ? undefined : `#${c.toString(16).padStart(6, "0")}`;

export interface CollectionsViewProps {
  client: CoreClient;
  collections: readonly Collection[];
  status: "loading" | "ready" | "error";
  ctl: CollectionsController;
  imageOf(item: Item): string | undefined;
  onOpen(id: CollectionID): void;
  /** Start in this order (stories). */
  initialSort?: CollectionSort;
}

function sorted(list: readonly Collection[], sort: CollectionSort): readonly Collection[] {
  if (sort === "custom") return list;
  const out = [...list];
  if (sort === "name") out.sort((a, b) => a.name.localeCompare(b.name));
  else out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  return out;
}

/** Cards in the first row: the grid's column count as laid out. */
function columnsOf(grid: HTMLElement | null): number {
  const cards = grid ? [...grid.querySelectorAll<HTMLElement>(".sq-collection")] : [];
  const top = cards[0]?.offsetTop;
  return Math.max(1, cards.filter((c) => c.offsetTop === top).length);
}

interface MenuState {
  collection: Collection;
  /** A point (pointer) or the card (keyboard, the actions button). */
  anchor: Element | { getBoundingClientRect(): DOMRect };
}

export function CollectionsView(p: CollectionsViewProps): ReactElement {
  const { ctl, onOpen } = p;
  const [sort, setSort] = useState<CollectionSort>(p.initialSort ?? "custom");
  const visible = useVisibleCards();
  const covers = useCovers(p.client, p.collections, visible.ids);
  const base = useMemo(() => sorted(p.collections, sort), [p.collections, sort]);

  // A drag in progress shows the new order before it is sent.
  const [drag, setDrag] = useState<{ id: CollectionID; to: number } | null>(null);
  const shown = useMemo(() => (drag ? moveCollection(base, drag.id, drag.to) : base), [base, drag]);

  const grid = useRef<HTMLUListElement>(null);
  // The card that holds the grid's one Tab stop (roving), and whether to move focus to it.
  const [activeId, setActiveId] = useState<CollectionID | null>(null);
  const focusWanted = useRef(false);
  const [renaming, setRenaming] = useState<CollectionID | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [colorFor, setColorFor] = useState<Collection | null>(null);
  const [sortOpen, setSortOpen] = useState(false);
  const suppressClick = useRef(false);

  const active = shown.some((c) => c.id === activeId) ? activeId : (shown[0]?.id ?? null);

  const linkOf = useCallback(
    (id: CollectionID | null) =>
      id ? (grid.current?.querySelector<HTMLElement>(`[data-collection="${id}"]`) ?? null) : null,
    [],
  );
  const focusCard = useCallback((id: CollectionID | null) => {
    setActiveId(id);
    focusWanted.current = true;
  }, []);
  useLayoutEffect(() => {
    if (!focusWanted.current) return;
    const el = linkOf(active);
    if (!el) return;
    focusWanted.current = false;
    el.focus({ preventScroll: true });
    el.scrollIntoView?.({ block: "nearest" });
  });

  // A collection made here: focus it once the list shows it.
  useEffect(() => {
    if (ctl.created && p.collections.some((c) => c.id === ctl.created)) {
      focusCard(ctl.created);
      ctl.clearCreated();
    }
  }, [ctl, p.collections, focusCard]);

  const indexOf = (id: CollectionID) => base.findIndex((c) => c.id === id);

  // Keyboard and menu moves step among the collections that share a parent, so a parent passes
  // over another's children (and takes its own along) instead of landing inside a family.
  const moveBy = (c: Collection, delta: number) => {
    if (sort !== "custom") return;
    const to = siblingIndex(base, c.id, delta);
    if (to === null) return;
    focusCard(c.id);
    void ctl.move(c, base, to);
  };

  const remove = (c: Collection) => {
    // Focus moves to the next card that survives (the collections inside `c` go with it).
    const i = shown.findIndex((x) => x.id === c.id);
    const survives = (x: Collection) => x.id !== c.id && x.parentId !== c.id;
    const next =
      shown.slice(i + 1).find(survives) ?? [...shown.slice(0, i)].reverse().find(survives) ?? null;
    if (next) focusCard(next.id);
    void ctl.remove(c, p.collections);
  };

  // ------------------------------------------------------------------ keyboard

  const onGridKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest("input")) return;
    const card = t.closest<HTMLElement>(".sq-collection");
    if (!card) return;
    const i = Number(card.dataset.index);
    const c = shown[i];
    if (!c) return;
    const cols = columnsOf(grid.current);
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -cols,
      ArrowDown: cols,
    };
    const step = steps[e.key];
    if (step !== undefined && e.altKey) {
      moveBy(c, step);
    } else if (step !== undefined && !e.metaKey && !e.ctrlKey) {
      const to = shown[Math.max(0, Math.min(shown.length - 1, i + step))];
      if (to) focusCard(to.id);
    } else if (e.key === "Home" || e.key === "End") {
      const to = e.key === "Home" ? shown[0] : shown[shown.length - 1];
      if (to) focusCard(to.id);
    } else if (e.key === "F2") {
      setRenaming(c.id);
    } else if ((e.key === "Backspace" || e.key === "Delete") && !e.metaKey) {
      remove(c);
    } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      setMenu({ collection: c, anchor: card });
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // ---------------------------------------------------------------- dragging

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>, c: Collection) => {
    if (e.button !== 0 || sort !== "custom" || renaming) return;
    const start = { x: e.clientX, y: e.clientY };
    let dragging = false;
    let to = indexOf(c.id);
    const target = (x: number, y: number): number | null => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>(".sq-collection");
      const over = el?.dataset.id as CollectionID | undefined;
      if (!el || !over || over === c.id) return null;
      const rest = base.filter((x) => x.id !== c.id);
      const r = el.getBoundingClientRect();
      const after = x > r.left + r.width / 2;
      return rest.findIndex((x) => x.id === over) + (after ? 1 : 0);
    };
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) <= DRAG_SLOP) return;
      dragging = true;
      const t = target(ev.clientX, ev.clientY);
      if (t !== null) to = t;
      setDrag({ id: c.id, to });
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (!dragging) return;
      suppressClick.current = true;
      setTimeout(() => {
        suppressClick.current = false;
      }, 0);
      setDrag(null);
      focusCard(c.id);
      // A consent panel that appeared mid-drag owns the window: the drop does nothing.
      if (ev.type === "pointerup" && !modalOpen()) void ctl.move(c, base, to);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  // ------------------------------------------------------------------ render

  const settled = p.status !== "loading" && covers !== null;
  const empty = p.status === "ready" && p.collections.length === 0 && !ctl.creating;

  if (p.status === "loading") return <LoadingState />;
  if (empty) {
    return (
      <div className="sq-shell-state" role="status">
        <h2 className="sq-shell-state-title">No collections yet</h2>
        <p className="sq-shell-state-text">
          Collections keep items together. An item can be in as many as you like.
        </p>
        <Button variant="neutral" size="sm" onClick={ctl.startCreate}>
          New Collection
        </Button>
      </div>
    );
  }

  return (
    <section
      ref={visible.root}
      className="sq-collections"
      aria-label="Collections"
      data-settling={settled ? undefined : ""}
    >
      <div className="sq-collections-head">
        <span className="sq-collections-total">{plural(p.collections.length, "collection")}</span>
        <Menu open={sortOpen} onOpenChange={setSortOpen}>
          <MenuTrigger
            render={
              <button type="button" className="sq-unbutton sq-collections-sort">
                {SORTS.find((s) => s.id === sort)?.label}
                <Icon icon={ChevronDown} size={10} />
              </button>
            }
          />
          <MenuContent align="end" label="Order">
            {SORTS.map((s) => (
              <MenuItem
                key={s.id}
                icon={
                  <span className="sq-menu-check" aria-hidden="true">
                    {s.id === sort ? <Icon icon={Check} size={14} /> : null}
                  </span>
                }
                onClick={() => setSort(s.id)}
              >
                {s.label}
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
      </div>

      {/* Keys from the cards' links bubble here: arrows move, F2 renames, Delete deletes. */}
      <ul ref={grid} aria-label="Collections" className="sq-collections-grid" onKeyDown={onGridKey}>
        {shown.map((c, i) => (
          <CollectionCard
            key={c.id}
            c={c}
            index={i}
            observe={visible.observe}
            items={covers?.get(c.id) ?? []}
            imageOf={p.imageOf}
            tabbable={c.id === active}
            dragging={drag?.id === c.id}
            renaming={renaming === c.id}
            draggable={sort === "custom"}
            onOpen={() => {
              if (!suppressClick.current) onOpen(c.id);
            }}
            onFocus={() => setActiveId(c.id)}
            onPointerDown={(e) => onPointerDown(e, c)}
            onRename={() => setRenaming(c.id)}
            onRenamed={(name, left) => {
              setRenaming(null);
              // Left by a click or Tab, focus stays where it went.
              if (!left) focusCard(c.id);
              // `c` is the collection as it is now: another client may have renamed it while
              // the field was open, and an untouched field never puts the old name back.
              if (name !== null) void ctl.rename(c, name);
            }}
            onMenu={(anchor) => setMenu({ collection: c, anchor })}
          />
        ))}
        {ctl.creating ? <NewCollectionCard ctl={ctl} onDone={() => focusCard(active)} /> : null}
      </ul>

      <Menu
        open={menu !== null}
        onOpenChange={(open) => {
          if (!open) setMenu(null);
        }}
      >
        {menu ? (
          <CollectionMenu
            state={menu}
            canMove={sort === "custom"}
            {...siblingPlace(base, menu.collection.id)}
            finalFocus={() => linkOf(menu.collection.id)}
            onOpen={() => onOpen(menu.collection.id)}
            onRename={() => setRenaming(menu.collection.id)}
            onColor={() => setColorFor(menu.collection)}
            onResetCover={() => void ctl.setCover(menu.collection, null)}
            onMove={(d) => moveBy(menu.collection, d)}
            all={p.collections}
            onNest={(parent) => void ctl.nest(menu.collection, parent)}
            onDelete={() => remove(menu.collection)}
          />
        ) : null}
      </Menu>

      <Popover
        open={colorFor !== null}
        onOpenChange={(open) => {
          if (!open) setColorFor(null);
        }}
      >
        {colorFor ? (
          <ColorPicker
            c={colorFor}
            anchor={linkOf(colorFor.id)}
            onPick={(h) => {
              const c = colorFor;
              setColorFor(null);
              focusCard(c.id);
              void ctl.setColor(c, h);
            }}
          />
        ) : null}
      </Popover>
    </section>
  );
}

// ------------------------------------------------------------------ card

interface CardProps {
  c: Collection;
  index: number;
  /** Reports the card to the visibility observer, so its cover loads only near the view. */
  observe(el: HTMLElement | null): (() => void) | undefined;
  items: readonly Item[];
  imageOf(item: Item): string | undefined;
  tabbable: boolean;
  dragging: boolean;
  renaming: boolean;
  draggable: boolean;
  onOpen(): void;
  onFocus(): void;
  onPointerDown(e: ReactPointerEvent<HTMLElement>): void;
  onRename(): void;
  /** The new name, or null when renaming was cancelled. */
  onRenamed(name: string | null, left: boolean): void;
  onMenu(anchor: MenuState["anchor"]): void;
}

function Cover({
  items,
  imageOf,
}: {
  items: readonly Item[];
  imageOf(item: Item): string | undefined;
}): ReactElement {
  return (
    <span className="sq-collection-cover" aria-hidden="true">
      {[0, 1, 2].map((i) => {
        const item = items[i];
        const src = item ? imageOf(item) : undefined;
        return (
          <span
            key={item?.id ?? `empty-${i}`}
            className="sq-collection-tile"
            data-filled={item ? "" : undefined}
            style={item?.color !== undefined ? { backgroundColor: hex(item.color) } : undefined}
          >
            {src ? <img src={src} alt="" draggable={false} decoding="async" /> : null}
          </span>
        );
      })}
    </span>
  );
}

function CollectionCard(p: CardProps): ReactElement {
  const { c } = p;
  const color = colorName(c.color);
  const name = fullName(c);
  const label = `${name}, ${plural(c.itemCount, "item")}${color ? `, ${color}` : ""}`;
  return (
    <li
      ref={p.observe}
      className="sq-collection"
      data-index={p.index}
      data-id={c.id}
      // A target for files dropped from outside the window (round 17, R17-2 a3).
      data-drop={`collection:${c.id}`}
      data-dragging={p.dragging ? "" : undefined}
    >
      <a
        href={`#collection:${c.id}`}
        className="sq-collection-link"
        data-collection={c.id}
        aria-label={label}
        aria-roledescription={p.draggable ? "collection, can be moved" : "collection"}
        tabIndex={p.tabbable ? 0 : -1}
        draggable={false}
        onClick={(e) => {
          e.preventDefault();
          p.onOpen();
        }}
        onFocus={p.onFocus}
        onPointerDown={p.onPointerDown}
        onContextMenu={(e) => {
          e.preventDefault();
          p.onMenu(virtualPoint(e.clientX, e.clientY));
        }}
      >
        <Cover items={p.items} imageOf={p.imageOf} />
      </a>
      <Glass material="chip" shape="none" className="sq-collection-actions">
        <IconButton
          label={`Actions for ${displayName(c)}`}
          size={28}
          tone="on-glass"
          tabIndex={p.tabbable ? 0 : -1}
          onClick={(e) => p.onMenu(e.currentTarget)}
        >
          <Icon icon={Ellipsis} />
        </IconButton>
      </Glass>
      {p.renaming ? (
        <NameField
          initial={name}
          label={`Rename ${displayName(c)}`}
          onDone={(next, left) => p.onRenamed(next, left)}
        />
      ) : (
        // biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; the card's link and F2 do the same from the keyboard.
        // biome-ignore lint/a11y/useKeyWithClickEvents: as above.
        <div
          className="sq-collection-meta"
          onClick={p.onOpen}
          onDoubleClick={(e) => {
            e.preventDefault();
            p.onRename();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            p.onMenu(virtualPoint(e.clientX, e.clientY));
          }}
        >
          <span className="sq-collection-name">
            {c.color ? (
              <span
                className="sq-collection-dot"
                style={{ backgroundColor: c.color }}
                aria-hidden="true"
              />
            ) : null}
            <span className="sq-collection-title">{name}</span>
          </span>
          <span className="sq-collection-count">{c.itemCount.toLocaleString()}</span>
        </div>
      )}
    </li>
  );
}

/** How far outside the scroller's view a card counts as near enough to load its cover. */
const NEAR = "400px 0px";

/**
 * Which cards are on screen or near it, for loading covers. Without IntersectionObserver every
 * card counts (null).
 */
function useVisibleCards(): {
  ids: ReadonlySet<CollectionID> | null;
  root(el: HTMLElement | null): void;
  observe(el: HTMLElement | null): (() => void) | undefined;
} {
  const canObserve = typeof IntersectionObserver !== "undefined";
  const [ids, setIds] = useState<ReadonlySet<CollectionID> | null>(() =>
    canObserve ? new Set() : null,
  );
  const io = useRef<IntersectionObserver | null>(null);
  const pending = useRef(new Set<HTMLElement>());
  const root = useCallback(
    (el: HTMLElement | null) => {
      io.current?.disconnect();
      io.current = null;
      if (!el || !canObserve) return;
      const observer = new IntersectionObserver(
        (entries) => {
          setIds((prev) => {
            const next = new Set(prev ?? []);
            let changed = false;
            for (const e of entries) {
              const id = (e.target as HTMLElement).dataset.id as CollectionID | undefined;
              if (!id) continue;
              if (e.isIntersecting && !next.has(id)) {
                next.add(id);
                changed = true;
              } else if (!e.isIntersecting && next.delete(id)) changed = true;
            }
            return changed ? next : prev;
          });
        },
        { root: el, rootMargin: NEAR },
      );
      io.current = observer;
      for (const card of pending.current) observer.observe(card);
    },
    [canObserve],
  );
  const observe = useCallback((el: HTMLElement | null) => {
    // React 19 calls a ref with null on detach only for refs without cleanup; return one.
    if (!el) return;
    pending.current.add(el);
    io.current?.observe(el);
    return () => {
      pending.current.delete(el);
      io.current?.unobserve(el);
    };
  }, []);
  return { ids, root, observe };
}

function virtualPoint(x: number, y: number): MenuState["anchor"] {
  return { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) };
}

/**
 * The name field for a new or renamed collection, by the one rename rule (`useRenameField`):
 * Return keeps, Escape cancels, leaving keeps; an empty or unchanged name keeps the old one.
 */
function NameField({
  initial,
  label,
  placeholder,
  onDone,
}: {
  initial: string;
  label: string;
  placeholder?: string;
  /** `left`: focus went elsewhere (a click, Tab), and stays there. */
  onDone(name: string | null, left: boolean): void;
}): ReactElement {
  // The text the field opened with: the name may change elsewhere while it is open.
  const [opened] = useState(initial);
  const kept = useRef<string | null>(null);
  const field = useRenameField({
    keep: (text) => {
      const name = text.trim() || null;
      // An untouched field changes nothing, so it never puts back a name changed meanwhile.
      kept.current = name !== null && name !== opened.trim() ? name : null;
      return null;
    },
    close: (how) => onDone(how === "canceled" ? null : kept.current, how === "left"),
  });
  return (
    <input
      className="sq-collection-field"
      aria-label={label}
      defaultValue={opened}
      placeholder={placeholder}
      maxLength={NAME_MAX}
      autoComplete="off"
      spellCheck={false}
      // biome-ignore lint/a11y/noAutofocus: the field appears because the person asked to name.
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={field.onKeyDown}
      onBlur={field.onBlur}
    />
  );
}

function NewCollectionCard({
  ctl,
  onDone,
}: {
  ctl: CollectionsController;
  onDone(): void;
}): ReactElement {
  return (
    <li className="sq-collection" data-new="">
      <span className="sq-collection-link" aria-hidden="true">
        <Cover items={[]} imageOf={() => undefined} />
      </span>
      <NameField
        initial=""
        label="New collection name"
        placeholder="Collection name"
        onDone={(name, left) => {
          if (name) void ctl.create(name);
          else {
            ctl.cancelCreate();
            if (!left) onDone();
          }
        }}
      />
    </li>
  );
}

// ------------------------------------------------------------------ menus

const tick = (on: boolean): ReactElement => (
  <span className="sq-menu-check" aria-hidden="true">
    {on ? <Icon icon={Check} size={14} /> : null}
  </span>
);

function CollectionMenu({
  state,
  canMove,
  index,
  count,
  finalFocus,
  onOpen,
  onRename,
  onColor,
  onResetCover,
  onMove,
  all,
  onNest,
  onDelete,
}: {
  state: MenuState;
  canMove: boolean;
  index: number;
  count: number;
  finalFocus(): HTMLElement | null;
  onOpen(): void;
  onRename(): void;
  onColor(): void;
  onResetCover(): void;
  onMove(delta: number): void;
  /** Every collection, for Move into. */
  all: readonly Collection[];
  onNest(parent: Collection | null): void;
  onDelete(): void;
}): ReactElement {
  // The collection as the list has it now (a move into another may have changed it).
  const c = all.find((x) => x.id === state.collection.id) ?? state.collection;
  // Move into: the collections at the top level (one level of nesting: a collection inside
  // another cannot take one), without this one, its own parent checked. Dimmed for a parent.
  const holdsOthers = all.some((x) => x.parentId === c.id);
  const into = all.filter((x) => x.id !== c.id && !x.parentId);
  // Rename and Colour move focus on themselves; everything else gives it back to the card.
  const keep = useRef(false);
  return (
    <MenuContent
      anchor={state.anchor}
      align="start"
      label={`Actions for ${displayName(c)}`}
      finalFocus={() => (keep.current ? false : finalFocus())}
    >
      <MenuItem onClick={onOpen}>Open</MenuItem>
      <MenuItem
        shortcut="F2"
        onClick={() => {
          keep.current = true;
          onRename();
        }}
      >
        Rename
      </MenuItem>
      <MenuItem
        onClick={() => {
          keep.current = true;
          onColor();
        }}
      >
        Color…
      </MenuItem>
      {c.coverItemId ? (
        <MenuItem onClick={onResetCover}>Show Newest Items as Cover</MenuItem>
      ) : null}
      {canMove ? (
        <>
          <MenuSeparator />
          <MenuItem shortcut="⌥←" disabled={index <= 0} onClick={() => onMove(-1)}>
            Move Earlier
          </MenuItem>
          <MenuItem shortcut="⌥→" disabled={index >= count - 1} onClick={() => onMove(1)}>
            Move Later
          </MenuItem>
        </>
      ) : (
        <MenuSeparator />
      )}
      <MenuSubmenu label="Move Into" disabled={holdsOthers}>
        <MenuItem
          icon={tick(!c.parentId)}
          checked={!c.parentId}
          checkbox
          disabled={!c.parentId}
          onClick={() => onNest(null)}
        >
          Top Level
        </MenuItem>
        {into.length > 0 ? <MenuSeparator /> : null}
        {into.map((x) => (
          <MenuItem
            key={x.id}
            icon={tick(x.id === c.parentId)}
            checked={x.id === c.parentId}
            checkbox
            label={displayName(x)}
            onClick={() => {
              if (x.id !== c.parentId) onNest(x);
            }}
          >
            {displayName(x)}
          </MenuItem>
        ))}
      </MenuSubmenu>
      <MenuSeparator />
      <MenuItem shortcut="⌫" onClick={onDelete}>
        Delete Collection
      </MenuItem>
    </MenuContent>
  );
}

function ColorPicker({
  c,
  anchor,
  onPick,
}: {
  c: Collection;
  anchor: Element | null;
  onPick(hex: HexColor | null): void;
}): ReactElement {
  return (
    <PopoverContent
      title={`Color of ${displayName(c)}`}
      anchor={anchor}
      align="start"
      className="sq-collections-colors"
      finalFocus={false}
    >
      <div className="sq-collections-swatches">
        {COLLECTION_COLORS.map((k) => (
          <SwatchButton
            key={k.hex}
            color={k.hex}
            name={k.name}
            pressed={c.color === k.hex}
            onPressedChange={() => onPick(k.hex)}
          />
        ))}
      </div>
      <Button variant="neutral" size="sm" disabled={!c.color} onClick={() => onPick(null)}>
        No Color
      </Button>
    </PopoverContent>
  );
}
