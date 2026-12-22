// An open board, over the whole window: the engine's view with the app's floating glass around it.
//
// It comes in from where its things were seen. A board opened from its cover grows out of it, the
// view traveling from the cover's to the whole; a board just made from a selection has its pictures
// fly from their cards. It leaves the way it came: back onto its cover where that is in sight, or
// it fades. Under Reduce Motion it fades both ways.
import type { ItemID, NodeID } from "@squurl/api/types";
import { BoardView, pictureViewport, type Size, type Viewport } from "@squurl/canvas";
import { BOARD_COVER_MOST } from "@squurl/data";
import { duration, prefersReducedMotion } from "@squurl/tokens";
import { Button } from "@squurl/ui";
import {
  type ReactElement,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { fullName } from "../collections/names.ts";
import { type BoardAct, BoardControls } from "./BoardControls.tsx";
import { BoardMenu, type MenuPoint } from "./BoardMenu.tsx";
import type { BoardDrawing } from "./draw.tsx";
import { BOARD_INSETS, COVER_INSETS } from "./insets.ts";
import type { BoardSession } from "./session.ts";
import type { OpenBoard } from "./useBoards.ts";
import { EMPTY_BOARD_TEXT, EMPTY_BOARD_TITLE } from "./words.ts";

export interface BoardPageProps {
  open: OpenBoard;
  drawing: BoardDrawing;
  /** An item stands on the stage over the board. */
  covered: boolean;
  onClose(): void;
  /** It has played its way out. */
  onLeft(): void;
  onRename(name: string): void;
  onNamed(): void;
  onTrash(): void;
  onRestoreItems(ids: readonly ItemID[]): void;
  /** Whether anything on the board is chosen: the bar for it is at the foot. */
  onChosen(some: boolean): void;
  /** Opens an item in the focused view, stepping through the others on the board. */
  onOpenItem(node: NodeID, view: BoardView): void;
  /** To the library, from an empty board. */
  onLibrary(): void;
  /** The view while the board is open, for the window's keys. */
  view: RefObject<BoardView | null>;
  /** Where the person was looking when it was open last; null to show everything. */
  lookAgain(size: Size): Viewport | null;
  /** Where they were looking as it closes; null for everything. */
  onLeftAt(at: Viewport | null, size: Size): void;
}

interface Cover {
  rect: DOMRect;
  el: HTMLElement;
}

/** The cover of a board, if it is in the window now. */
function coverOf(id: string): Cover | null {
  const el = document.querySelector<HTMLElement>(`[data-board-cover="${id}"]`);
  const rect = el?.getBoundingClientRect();
  if (!el || !rect || rect.width === 0) return null;
  if (rect.bottom < 0 || rect.top > window.innerHeight) return null;
  return { rect, el };
}

/** The view that shows a board exactly where its cover does. */
function onCover({ rect, el }: Cover, { engine }: BoardSession): Viewport {
  if (engine.doc.nodes.size > BOARD_COVER_MOST) {
    // Only the largest things are on it, and it is fitted to those: where it looks is read off it.
    const world = el.querySelector(".sq-board__world");
    const at = world && new DOMMatrixReadOnly(getComputedStyle(world).transform);
    if (at && at.a > 0) return { zoom: at.a, x: at.e + rect.left, y: at.f + rect.top };
  }
  const size = { w: rect.width, h: rect.height };
  const v = pictureViewport(engine.doc.nodes.values(), size, COVER_INSETS);
  return { zoom: v.zoom, x: v.x + rect.left, y: v.y + rect.top };
}

export function BoardPage(p: BoardPageProps): ReactElement {
  const { open, drawing, covered } = p;
  const { session, leaving } = open;
  const { engine } = session;
  const root = useRef<HTMLElement>(null);
  /** Puts the pictures that flew in back on their cards. */
  const backInGrid = useRef<() => void>(() => {});
  const host = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<BoardView | null>(null);
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  const latest = useRef(p);
  latest.current = p;

  const board = useSyncExternalStore(session.subscribe, () => session.board);
  const doc = useSyncExternalStore(
    (fn) => engine.subscribe(fn),
    () => engine.doc,
  );

  const { onChosen } = p;
  const chosen = useSyncExternalStore(
    (fn) => engine.subscribe(fn),
    () => engine.selection.size > 0,
  );
  useEffect(() => {
    onChosen(chosen && !leaving);
    return () => onChosen(false);
  }, [chosen, leaving, onChosen]);

  // The view and its way in, before the first frame is drawn.
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const { origin, session: s } = latest.current.open;
    const kept = latest.current.lookAgain({ w: el.clientWidth, h: el.clientHeight });
    const cover = origin || prefersReducedMotion() ? null : coverOf(s.id);
    const v = new BoardView(el, {
      engine: s.engine,
      label: fullName(s.board),
      draw: drawing.draw,
      small: drawing.small,
      name: drawing.name,
      insets: BOARD_INSETS,
      viewport: cover ? onCover(cover, s) : (kept ?? "fit"),
      tools: false,
      open: (id) => latest.current.onOpenItem(id, v),
      menu: (at) => setMenu({ x: at.clientX, y: at.clientY }),
    });
    setView(v);
    latest.current.view.current = v;
    if (cover) {
      if (kept) v.setViewport(kept, true);
      else v.fit(true);
    } else if (origin?.cards) {
      const nodes = [...s.engine.doc.nodes.values()];
      const ids = nodes.flatMap((n) => n.item?.itemId ?? []);
      const { at, leave } = origin.cards(ids);
      v.comeFrom(
        new Map(
          nodes.flatMap((n) => {
            const r = n.item?.itemId && at.get(n.item.itemId);
            return r ? [[n.id, { x: r.x, y: r.y, w: r.width, h: r.height }] as const] : [];
          }),
        ),
      );
      // They are on their way: their cards are empty for as long as the board shows.
      if (!prefersReducedMotion()) backInGrid.current = leave();
    }
    if (!latest.current.open.naming) v.root.focus({ preventScroll: true });
    return () => {
      latest.current.view.current = null;
      backInGrid.current();
      v.destroy();
      setView(null);
    };
  }, [drawing]);

  useEffect(() => view?.setLabel(fullName(board)), [view, board]);
  useEffect(() => {
    if (!view) return;
    // Records may have come between the view's first frame and now.
    view.refresh();
    return drawing.subscribe(() => view.refresh());
  }, [view, drawing]);

  // The way out. The page takes no more presses, and what is behind it is in use already.
  const { onLeft } = p;
  useEffect(() => {
    if (!leaving) return;
    backInGrid.current();
    const el = root.current;
    if (!el || !view) return onLeft();
    const size = { w: el.clientWidth, h: el.clientHeight };
    latest.current.onLeftAt(view.fitted ? null : view.viewport, size);
    latest.current.view.current = null;
    const cover = coverOf(session.id);
    const still = prefersReducedMotion();
    if (cover && !still) view.setViewport(onCover(cover, session), true);
    const ms = cover && !still ? duration.focusOpen : duration.crossfade;
    const ground = el.querySelector<HTMLElement>(".sq-board-ground");
    ground?.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: ms,
      easing: "ease-in",
      fill: "forwards",
    });
    if (!cover || still) {
      const fade = [{ opacity: 1 }, { opacity: 0 }];
      host.current?.animate(fade, { duration: ms, easing: "ease-out", fill: "forwards" });
    }
    const end = setTimeout(onLeft, ms + 20);
    return () => clearTimeout(end);
  }, [leaving, view, session, onLeft]);

  // Back from an item on the stage: the board is where it was, and has the keys again.
  const wasCovered = useRef(false);
  useEffect(() => {
    if (covered) {
      wasCovered.current = true;
      return;
    }
    if (!wasCovered.current || !view) return;
    wasCovered.current = false;
    const frame = requestAnimationFrame(() => {
      const a = document.activeElement;
      if (!a || a === document.body || a.closest(".sq-morph"))
        view.root.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [covered, view]);

  const act = useCallback<BoardAct>(
    (what) => {
      if (!view) return;
      const { selection, doc } = view.engine;
      const [first] = selection;
      switch (what) {
        case "open":
          if (first) latest.current.onOpenItem(first, view);
          return;
        case "restore":
          latest.current.onRestoreItems(
            [...selection].flatMap((id) => {
              const n = doc.get(id);
              const item = n && doc.itemOf(n);
              return item?.trashedAt ? [item.id] : [];
            }),
          );
          return;
        case "crop":
          view.startCrop();
          return;
        case "remove":
          view.remove();
          view.root.focus({ preventScroll: true });
          return;
        case "duplicate":
          view.duplicate();
          return;
        case "all":
          view.engine.select(doc.paint);
          view.root.focus({ preventScroll: true });
          return;
        case "fit":
          view.fit();
          return;
        default:
          view.order(what);
      }
    },
    [view],
  );

  // The board is the whole window, so a ring around it says something only to one who came to it
  // with Tab. Taking the focus back after a control or a menu shows none.
  const [tabbed, setTabbed] = useState(false);

  const empty = doc.nodes.size === 0;
  return (
    <section
      ref={root}
      className="sq-board-page"
      aria-label={`Board ${fullName(board)}`}
      data-leaving={leaving || undefined}
      data-tabbed={tabbed || undefined}
      onKeyDownCapture={(e) => setTabbed(e.key === "Tab")}
      onPointerDownCapture={() => setTabbed(false)}
      inert={leaving || covered}
    >
      <div className="sq-board-ground" />
      <div ref={host} className="sq-board-host" />
      <span className="sq-shell-drag sq-board-drag" data-drag-region="" aria-hidden="true" />
      {empty && !leaving ? (
        <div className="sq-shell-state sq-board-empty">
          <h2 className="sq-shell-state-title">{EMPTY_BOARD_TITLE}</h2>
          <p className="sq-shell-state-text">{EMPTY_BOARD_TEXT}</p>
          <Button variant="neutral" size="sm" onClick={p.onLibrary}>
            Go to Library
          </Button>
        </div>
      ) : null}
      {view ? (
        <BoardControls
          view={view}
          board={board}
          naming={open.naming}
          menuOpen={menu !== null}
          onBack={p.onClose}
          onRename={p.onRename}
          onNamed={() => {
            p.onNamed();
            view.root.focus({ preventScroll: true });
          }}
          onTrash={p.onTrash}
          act={act}
        />
      ) : null}
      {view && !leaving ? (
        <BoardMenu view={view} at={menu} onClose={() => setMenu(null)} act={act} />
      ) : null}
    </section>
  );
}
