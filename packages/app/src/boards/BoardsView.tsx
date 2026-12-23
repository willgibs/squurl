// The Boards page: every board by its cover, which is the board itself, small. A press opens it,
// and it grows out of its cover. Boards are made, renamed and moved to the Trash here.
import type { Board, BoardID, BoardItem, ItemID } from "@squurl/api/types";
import {
  Button,
  Glass,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
} from "@squurl/ui";
import { Ellipsis } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactElement,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { NameField } from "../collections/NameField.tsx";
import { displayName, fullName } from "../collections/names.ts";
import { errorText } from "../shell/messages.ts";
import { ErrorState, LoadingState } from "../shell/States.tsx";
import type { BoardSort } from "../shell/views.ts";
import { BoardCover } from "./BoardCover.tsx";
import { editedWhen, NO_BOARDS_TEXT, NO_BOARDS_TITLE, thingsOn } from "./openWords.ts";
import type { Boards } from "./useBoards.ts";

export interface BoardsViewProps {
  boards: Boards;
  sort: BoardSort;
  onOpen(id: BoardID): void;
  onRetry(): void;
  /** Stories pin it. */
  now?: () => Date;
}

type Anchor = Element | { getBoundingClientRect(): DOMRect };

export function sortedBoards(boards: readonly Board[], sort: BoardSort): readonly Board[] {
  if (sort === "edited") return boards;
  return [...boards].sort(
    (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || (a.id < b.id ? -1 : 1),
  );
}

/** Cards in the first row, as laid out. */
function columnsOf(list: HTMLElement | null): number {
  const cards = [...(list?.querySelectorAll<HTMLElement>(".sq-board-card") ?? [])];
  const top = cards[0]?.offsetTop;
  return Math.max(1, cards.filter((c) => c.offsetTop === top).length);
}

export function BoardsView(p: BoardsViewProps): ReactElement {
  const { list } = p.boards;
  if (list.status === "loading") return <LoadingState />;
  if (list.status === "error")
    return <ErrorState message={errorText(list.error)} onRetry={p.onRetry} />;
  if (list.boards.length === 0) {
    return (
      <div className="sq-shell-state sq-boards-none" role="status">
        <h2 className="sq-shell-state-title">{NO_BOARDS_TITLE}</h2>
        <p className="sq-shell-state-text">{NO_BOARDS_TEXT}</p>
        <Button variant="neutral" size="sm" onClick={() => p.boards.create()}>
          New Board
        </Button>
      </div>
    );
  }
  return <Covers {...p} />;
}

function Covers(p: BoardsViewProps): ReactElement {
  const { boards, onOpen } = p;
  const { list, drawing, records } = boards;
  const shown = useMemo(() => sortedBoards(list.boards, p.sort), [list.boards, p.sort]);
  const root = useRef<HTMLUListElement>(null);
  // The card that holds the page's one Tab stop (roving), and whether to move focus to it.
  const [activeId, setActiveId] = useState<BoardID | null>(null);
  const focusWanted = useRef(false);
  const [renaming, setRenaming] = useState<BoardID | null>(null);
  const [menu, setMenu] = useState<{ board: Board; anchor: Anchor } | null>(null);
  const active = shown.some((b) => b.id === activeId) ? activeId : (shown[0]?.id ?? null);
  const away = boards.open?.session.id ?? null;
  const now = (p.now ?? (() => new Date()))();

  const linkOf = useCallback(
    (id: BoardID | null) =>
      id ? (root.current?.querySelector<HTMLElement>(`[data-board="${id}"]`) ?? null) : null,
    [],
  );
  const focusCard = useCallback((id: BoardID | null) => {
    setActiveId(id);
    focusWanted.current = true;
  }, []);
  useLayoutEffect(() => {
    if (!focusWanted.current) return;
    const el = linkOf(active);
    if (!el) return;
    focusWanted.current = false;
    el.focus({ preventScroll: true });
    el.closest("li")?.scrollIntoView?.({ block: "nearest" });
  });
  // Back from a board: its card has the focus, wherever the list has it now.
  const was = useRef(away);
  useLayoutEffect(() => {
    if (was.current && !away) {
      const a = document.activeElement;
      if (!a || a === document.body || a.closest(".sq-board-page")) {
        setActiveId(was.current);
        linkOf(was.current)?.focus({ preventScroll: true });
      }
    }
    was.current = away;
  }, [away, linkOf]);

  const trash = (b: Board) => {
    const i = shown.findIndex((x) => x.id === b.id);
    const next = shown[i + 1] ?? shown[i - 1];
    if (next) focusCard(next.id);
    boards.trash(b);
  };

  const onKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest("input") || e.defaultPrevented) return;
    const card = t.closest<HTMLElement>(".sq-board-card");
    const i = shown.findIndex((b) => b.id === card?.dataset.id);
    const b = shown[i];
    if (!card || !b) return;
    const across = columnsOf(root.current);
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -across, ArrowDown: across }[e.key];
    if (step !== undefined && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const next = shown[Math.max(0, Math.min(shown.length - 1, i + step))];
      if (next) focusCard(next.id);
    } else if (e.key === "Home" || e.key === "End") {
      const next = e.key === "Home" ? shown[0] : shown.at(-1);
      if (next) focusCard(next.id);
    } else if (e.key === "F2") setRenaming(b.id);
    else if (e.key === "Backspace" || e.key === "Delete") trash(b);
    else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))
      setMenu({ board: b, anchor: linkOf(b.id) ?? card });
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // A row that moves the focus itself keeps the menu from giving it to the card.
  const keep = useRef(false);
  const want = useCallback((ids: readonly ItemID[]) => void records?.want(ids), [records]);
  return (
    <section className="sq-boards" aria-label="Boards">
      <ul ref={root} className="sq-boards-list" aria-label="Boards" onKeyDown={onKey}>
        {shown.map((b) => (
          <BoardCard
            key={b.id}
            board={b}
            items={list.items}
            drawing={drawing}
            want={want}
            when={editedWhen(b.updatedAt, now)}
            tabbable={b.id === active}
            away={b.id === away}
            renaming={renaming === b.id}
            onOpen={() => onOpen(b.id)}
            onFocus={() => setActiveId(b.id)}
            onRename={() => setRenaming(b.id)}
            onRenamed={(name, left) => {
              setRenaming(null);
              if (!left) focusCard(b.id);
              if (name !== null) boards.rename(b, name);
            }}
            onMenu={(anchor) => setMenu({ board: b, anchor })}
          />
        ))}
      </ul>
      <Menu open={menu !== null} onOpenChange={(open) => !open && setMenu(null)}>
        {menu ? (
          <MenuContent
            anchor={menu.anchor}
            align="start"
            label={`Actions for ${displayName(menu.board)}`}
            finalFocus={() => {
              const kept = keep.current;
              keep.current = false;
              return kept ? false : linkOf(menu.board.id);
            }}
          >
            <MenuItem
              onClick={() => {
                keep.current = true;
                onOpen(menu.board.id);
              }}
            >
              Open
            </MenuItem>
            <MenuItem
              shortcut="F2"
              onClick={() => {
                keep.current = true;
                setRenaming(menu.board.id);
              }}
            >
              Rename
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              shortcut="⌫"
              onClick={() => {
                keep.current = true;
                trash(menu.board);
              }}
            >
              Move to Trash
            </MenuItem>
          </MenuContent>
        ) : null}
      </Menu>
    </section>
  );
}

function BoardCard(p: {
  board: Board;
  items: ReadonlyMap<ItemID, BoardItem>;
  drawing: Boards["drawing"];
  want(ids: readonly ItemID[]): void;
  when: string;
  tabbable: boolean;
  /** It is open, or on its way back: its cover is empty until then. */
  away: boolean;
  renaming: boolean;
  onOpen(): void;
  onFocus(): void;
  onRename(): void;
  onRenamed(name: string | null, left: boolean): void;
  onMenu(anchor: Anchor): void;
}): ReactElement {
  const { board: b } = p;
  const name = fullName(b);
  const menuAt = (e: { clientX: number; clientY: number; preventDefault(): void }) => {
    e.preventDefault();
    const { clientX: x, clientY: y } = e;
    p.onMenu({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) });
  };
  return (
    <li className="sq-board-card" data-id={b.id} data-away={p.away || undefined}>
      <a
        href={`#board:${b.id}`}
        className="sq-board-link"
        data-board={b.id}
        aria-label={`${name}, ${thingsOn(b)}, edited ${p.when}`}
        tabIndex={p.tabbable ? 0 : -1}
        draggable={false}
        onClick={(e) => {
          e.preventDefault();
          p.onOpen();
        }}
        onFocus={p.onFocus}
        onContextMenu={menuAt}
      >
        <BoardCover board={b} items={p.items} drawing={p.drawing} want={p.want} />
      </a>
      <Glass material="chip" shape="none" className="sq-board-card-actions">
        <IconButton
          label={`Actions for ${displayName(b)}`}
          size={28}
          tone="on-glass"
          tabIndex={p.tabbable ? 0 : -1}
          onClick={(e) => p.onMenu(e.currentTarget)}
        >
          <Icon icon={Ellipsis} />
        </IconButton>
      </Glass>
      {p.renaming ? (
        <NameField initial={name} label={`Rename ${displayName(b)}`} onDone={p.onRenamed} />
      ) : (
        // biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; the card's link and F2 do the same from the keyboard.
        // biome-ignore lint/a11y/useKeyWithClickEvents: as above.
        <div
          className="sq-board-card-meta"
          onClick={p.onOpen}
          onDoubleClick={p.onRename}
          onContextMenu={menuAt}
        >
          <span className="sq-board-card-name">{name}</span>
          <span className="sq-board-card-when">{p.when}</span>
        </div>
      )}
    </li>
  );
}
