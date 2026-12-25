// The library beside an open board: the app's own search and grid in a panel. What is dragged out
// of it is the board's from the moment it leaves the panel: the engine shows the thing in its place
// under the pointer, and this only says where the pointer is.
import type {
  BoardItem,
  Collection,
  Item,
  ItemID,
  KeptSearch,
  NodeID,
  Tag,
} from "@squurl/api/types";
import type { BoardView } from "@squurl/canvas";
import type { CoreClient } from "@squurl/core-client";
import { askedBy, goneFrom, type LibraryStore } from "@squurl/data";
import { Glass, Icon, IconButton, Tooltip } from "@squurl/ui";
import { LayoutDashboard, X } from "lucide-react";
import {
  type ReactElement,
  type RefObject,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  DragStack,
  type DragStackHandle,
  followDrop,
  type GridHandle,
  type GridNote,
  type ItemDragSession,
  type ItemDragStart,
  MasonryGrid,
} from "../grid/index.ts";
import { usePart } from "../lazy.ts";
import { playsOf } from "../plays.ts";
import { cardWordsOf, noteHeightOf, PAGE_RULE, plainHeight } from "../shell/cardWords.tsx";
import { useEvent } from "../shell/hooks.ts";
import { spokenLabel } from "../shell/labels.ts";
import type { MediaOf } from "../shell/media.ts";
import { errorText, missingLabel } from "../shell/messages.ts";
import { smallPart } from "../shell/parts.ts";
import { SearchCapsule } from "../shell/SearchCapsule.tsx";
import { ErrorState, Message, NoResults, ViewLine } from "../shell/States.tsx";
import { useLibraryRows } from "../shell/useLibraryRows.ts";
import type { FileCheck } from "../shell/useMissingFiles.ts";
import { useOrderedQuery } from "../shell/useOrderedQuery.ts";
import {
  NO_SEARCH,
  type SearchClockOptions,
  useSearchConditions,
  viewSearch,
} from "../shell/useSearchConditions.tsx";
import { useSelection } from "../shell/useSelection.ts";
import { useToResults } from "../shell/useToResults.ts";
import { EMPTY_LIBRARY_TEXT, EMPTY_LIBRARY_TITLE } from "./openWords.ts";

/** What the panel reads: the library the shell shows. */
export interface BesideLibrary {
  client: CoreClient;
  store: LibraryStore | null;
  libraryId: string | undefined;
  /** False for the samples: their recent searches are never stored. */
  keepRecents: boolean;
  tags: readonly Tag[];
  collections: readonly Collection[];
  searches: readonly KeptSearch[];
  /** It holds a post. */
  posts: boolean;
  mediaOf: MediaOf;
  files: FileCheck;
  clock?: SearchClockOptions | undefined;
}

/** What the window's keys do with the panel. */
export interface BoardPanel {
  /** Opens it, and puts the keys in its search. */
  search(): void;
  /** Selects everything in it, if the keys are there: false when they are not. */
  selectAll(): boolean;
}

export interface BoardLibraryProps {
  library: BesideLibrary;
  view: BoardView;
  open: boolean;
  /** It has room of its own beside the board, else it lies over it. */
  beside: boolean;
  /** The items on the board now. */
  onBoard: ReadonlySet<ItemID>;
  /** How many more things the board can hold. */
  room: number;
  /** Asks for the records of items that are on their way to the board, which draws them. */
  onStart(ids: readonly ItemID[]): void;
  /** Puts items beside what is on the board. */
  onAdd(ids: readonly ItemID[]): void;
  /** More are dragged than fit. */
  onTooMany(): void;
  /** Something from the panel is over the board, or no more. */
  onCarrying(on: boolean): void;
  /** It is on the board, let go at a point of the window. */
  onLanded(nodes: Iterable<NodeID>, at: { clientX: number }): void;
  onClose(): void;
  panel: RefObject<BoardPanel | null>;
  onSearch(): void;
}

/** Kept searches the empty field lists, in their own order. */
const KEPT_MOST = 8;
const GRID = { gap: 8, padding: 16, paddingTop: 68 };
/** Under a line that says what the cards are, which may take two rows here. */
const LINED_GRID = { ...GRID, paddingTop: GRID.paddingTop + 44 };
const ON_BOARD: GridNote = {
  label: "On this board",
  content: <Icon icon={LayoutDashboard} size={14} />,
};

export function BoardLibrary(p: BoardLibraryProps): ReactElement {
  const { library, view, open, onBoard } = p;
  const { client, store, mediaOf, files } = library;
  const root = useRef<HTMLDivElement>(null);
  const grid = useRef<GridHandle<ItemID, Item> | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const focusSearch = useCallback(() => input.current?.focus(), []);
  const search = useSearchConditions({
    initial: NO_SEARCH,
    libraryId: library.libraryId,
    keepRecents: library.keepRecents,
    tags: library.tags,
    collections: library.collections,
    posts: library.posts,
    view: "all",
    onView: () => {},
    focusSearch,
    clock: library.clock,
  });
  const { query, searched, like, begin } = useOrderedQuery(search, "all", true);
  // One that asks for something deleted, or for what only a newer Squurl knows, finds nothing, and
  // here it has no page to say why.
  const keptOnes = useMemo(
    () => library.searches.filter((s) => !s.newer && goneFrom(s).size === 0).slice(0, KEPT_MOST),
    [library.searches],
  );
  const rows = useLibraryRows({ client, store, grid, query, searched, like, files: files.files });
  const toResults = useToResults({ search, rows, grid, field: input });
  const selection = useSelection(grid, client);

  const { onSearch } = p;
  const wanted = useRef(false);
  useImperativeHandle(
    p.panel,
    () => ({
      search() {
        wanted.current = true;
        onSearch();
        focusSearch();
      },
      selectAll() {
        const ctl = grid.current?.controller;
        if (!ctl || !root.current?.contains(document.activeElement)) return false;
        ctl.selectAll();
        return true;
      },
    }),
    [onSearch, focusSearch],
  );
  // It cannot take the focus while it is closed: this is the first moment it can.
  useLayoutEffect(() => {
    if (!open || !wanted.current) return;
    wanted.current = false;
    focusSearch();
  }, [open, focusSearch]);

  // ------------------------------------------------------------- the cards

  const imageOf = useCallback((r: Item) => mediaOf(r, "card", "small"), [mediaOf]);
  const plays = useCallback((r: Item) => playsOf(r, mediaOf), [mediaOf]);
  const { missing } = files;
  const isMissing = useCallback((id: ItemID) => missing.has(id), [missing]);
  const labelOf = useCallback(
    (r: Item, id: ItemID) => (missing.has(id) ? missingLabel(spokenLabel(r)) : spokenLabel(r)),
    [missing],
  );
  const wordsOf = useCallback((r: Item) => cardWordsOf(r, "small", missing.has(r.id)), [missing]);
  const noteOf = useCallback((id: ItemID) => (onBoard.has(id) ? ON_BOARD : null), [onBoard]);

  // -------------------------------------------------- from the panel to the board

  const stack = useRef<DragStackHandle>(null);
  const { room, onTooMany, onCarrying } = p;
  const start = useEvent(
    (info: ItemDragStart<ItemID>, e: PointerEvent): ItemDragSession | undefined => {
      const ctl = grid.current?.controller;
      if (!ctl) return undefined;
      const at = selection
        .idsIn(info.selection)
        .map((id) => ctl.rows.indexOf(id))
        .filter((i) => i >= 0)
        .sort((a, b) => a - b);
      const fits = at.length <= room;
      if (!fits) onTooMany();
      const things = at.flatMap((i): BoardItem[] => {
        const row = ctl.rows.rows[i];
        if (!row) return [];
        const [id, width, height, color] = row;
        const kind = ctl.records?.get(id)?.kind ?? "image";
        return [{ id, kind, width, height, ...(typeof color === "number" ? { color } : {}) }];
      });
      p.onStart(things.map((t) => t.id));
      const from = root.current?.getBoundingClientRect();
      stack.current?.start({
        pictures: info.pictures,
        count: things.length,
        grab: info.grab,
        x: e.clientX,
        y: e.clientY,
        labelFrom: () => 0,
      });
      let out = false;
      let last = e.clientX;
      let over = false;
      const lay = (x: number, y: number) => {
        last = x;
        const inWindow = x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight;
        // Beside the board, the panel is where a card can be put back. Over the board it is gone
        // once a card has left it, and what it covered can be reached.
        const inPanel = !!from && x >= from.left;
        out = !inPanel || (out && !p.beside);
        const now = fits && out && inWindow;
        if (now) {
          const grip = things.length === 1 ? info.grab : undefined;
          view.carry(things, { clientX: x, clientY: y }, grip);
        } else if (over) view.cancelCarry();
        if (now !== over) {
          over = now;
          onCarrying(now);
        }
        stack.current?.move(x, y, null, now);
      };
      const end = () => {
        stack.current?.end();
        if (over) onCarrying(false);
        over = false;
      };
      // No `out`: the board is where these go, so the page keeps the drag past the window's edge.
      return followDrop(document, {
        move: (x, y) => lay(x, y),
        drop() {
          if (over) {
            view.dropCarried();
            selection.clear();
          }
          const landed = over;
          end();
          if (landed) p.onLanded(view.engine.selection, { clientX: last });
        },
        cancel() {
          view.cancelCarry();
          end();
        },
      });
    },
  );
  const add = useEvent((id: ItemID) => {
    const chosen = selection.ids();
    p.onAdd(chosen.includes(id) ? chosen : [id]);
  });

  // The grid is made once the panel has been open, and kept: it comes back where it was.
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  const { status, error, closest } = rows;
  const closestLine = usePart(smallPart, closest !== null)?.closestLine;
  const here = search.chips.length > 0 || search.kinds.length > 0;
  const nearLine = closest && closestLine ? closestLine(closest, here) : null;
  const nothing = status.state !== "loading" && status.total === 0 && !error;
  const { text } = search;
  useEffect(() => {
    if (!open) view.cancelCarry();
  }, [open, view]);
  const words = useMemo(
    () => ({ plain: plainHeight("small", text !== ""), note: noteHeightOf("small", text !== "") }),
    [text],
  );

  return (
    <>
      <Glass
        ref={root}
        className="sq-board-library"
        role="complementary"
        aria-label="Library"
        data-open={open || undefined}
        data-several={selection.count > 1 || undefined}
        data-board-keep=""
        inert={!open}
        // Return adds. Space shows or opens a thing elsewhere, so here it does nothing at all.
        onKeyDownCapture={(e) => {
          const at = (e.target as Element).closest("button, .sq-board-library-grid");
          if (e.key !== " " || !at || at.tagName === "BUTTON") return;
          e.preventDefault();
          e.stopPropagation();
        }}
        onKeyDown={(e) => {
          // Taken by the search or the grid first: a list closed, a selection let go.
          if (e.key !== "Escape" || e.defaultPrevented) return;
          e.preventDefault();
          e.stopPropagation();
          view.root.focus({ preventScroll: true });
        }}
      >
        <div className="sq-board-library-head">
          <SearchCapsule
            {...search.props}
            onResults={toResults}
            keptOnes={keptOnes}
            onOpenKept={(s) => {
              const asks = askedBy(s);
              search.set(viewSearch(asks), true);
              begin(asks.conditions, asks.sort);
            }}
            search={search.words}
            onSearch={search.setWords}
            searchRef={input}
            kinds={search.kinds}
            onKinds={search.setKinds}
            onClearKinds={() => search.setKinds([])}
            tag={null}
            onClearTag={() => {}}
          />
          <Tooltip content="Close Library">
            <IconButton label="Close Library" tone="on-glass" onClick={p.onClose}>
              <Icon icon={X} />
            </IconButton>
          </Tooltip>
        </div>
        {nearLine ? <ViewLine text={<span role="status">{nearLine}</span>} area={root} /> : null}
        {seen ? (
          <MasonryGrid<ItemID, Item>
            ref={grid}
            className="sq-board-library-grid"
            source={rows.source}
            columns={p.beside ? 3 : 2}
            options={nearLine ? LINED_GRID : GRID}
            imageOf={imageOf}
            labelOf={labelOf}
            wordsOf={wordsOf}
            onImageFailed={(id) => {
              const rec = grid.current?.controller.records?.get(id);
              if (rec) files.files()?.failed([rec]);
            }}
            missingOf={missing.size > 0 ? isMissing : undefined}
            plainHeight={words.plain}
            textHeight={words.note}
            pageRule={PAGE_RULE.small}
            noteOf={noteOf}
            playsOf={plays}
            aria-label="Library"
            onProgress={rows.onProgress}
            onError={rows.onError}
            onSelectionChange={selection.onChange}
            onOpen={add}
            onItemDragStart={start}
          />
        ) : null}
        {error ? (
          <ErrorState message={errorText(error)} onRetry={rows.retry} />
        ) : nothing && (text || search.chips.length > 0 || search.kinds.length > 0) ? (
          <NoResults
            text={text}
            onClear={() => {
              // The button goes with what it cleared, and the keys to the search.
              search.set(NO_SEARCH);
              focusSearch();
            }}
          />
        ) : nothing ? (
          <Message title={EMPTY_LIBRARY_TITLE} role="status">
            {EMPTY_LIBRARY_TEXT}
          </Message>
        ) : null}
      </Glass>
      <DragStack ref={stack} />
    </>
  );
}
