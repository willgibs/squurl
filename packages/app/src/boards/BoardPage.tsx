// An open board, over the whole window: the engine's view with the app's floating glass around it.
//
// It comes in from where its things were seen. A board opened from its cover grows out of it, the
// view traveling from the cover's to the whole; a board just made from a selection has its pictures
// fly from their cards. It leaves the way it came: back onto its cover where that is in sight, or
// it fades. Under Reduce Motion it fades both ways.
import type { BoardID, BoardItem, BoardLayout, BoardNode, ItemID, NodeID } from "@squurl/api/types";
import { BoardView, pictureViewport, type Size, sameBox, type Viewport } from "@squurl/canvas";
import { BOARD_COVER_MOST } from "@squurl/data";
import { duration, prefersReducedMotion } from "@squurl/tokens";
import { Button } from "@squurl/ui";
import {
  type CSSProperties,
  type ReactElement,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { fullName } from "../collections/names.ts";
import type { BoardMovieOut, BoardPDFOut, BoardPictureOut, HostServices } from "../host.ts";
import { keepInSight } from "../inSight.ts";
import { LIFT_FAILED, LIFT_LATER, LIFT_NOTHING } from "../lifted/words.ts";
import { focusIsFree } from "../shell/focus.ts";
import { BOARD_THINGS_MOST, refusalText } from "../shell/messages.ts";
import type { BoardIntake } from "../shell/useIntake.tsx";
import type { Toast } from "../shell/useUndoLog.ts";
import { movesWindow } from "../shell/windowPress.ts";
import { type BoardAct, BoardControls } from "./BoardControls.tsx";
import { type BesideLibrary, BoardLibrary, type BoardPanel } from "./BoardLibrary.tsx";
import { BoardMenu, type MenuPoint } from "./BoardMenu.tsx";
import { BoardShow } from "./BoardShow.tsx";
import { sightsOn, tidyGroups } from "./chosen.ts";
import { hexOf } from "./colors.ts";
import type { BoardDrawing } from "./draw.tsx";
import {
  BOARD_INSETS,
  besidePanel,
  COVER_INSETS,
  PANEL_BESIDE_FROM,
  PANEL_GAP,
  panelWidth,
} from "./insets.ts";
import { EMPTY_BOARD_TEXT, EMPTY_BOARD_TITLE, textTooLong, tooManyFor } from "./openWords.ts";
import type { BoardSession } from "./session.ts";
import { playUnderPointer } from "./underPointer.ts";
import { useBoardIntake } from "./useBoardIntake.ts";
import type { Boards, OpenBoard } from "./useBoards.ts";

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
  /** Whether the board's bar is at the foot: as long as the board is open. */
  onBar(stands: boolean): void;
  /** Opens an item in the focused view, stepping through the others on the board. */
  onOpenItem(node: NodeID, view: BoardView): void;
  /** The library that opens beside the board, and how the window's keys reach it. */
  library: BesideLibrary;
  panel: RefObject<BoardPanel | null>;
  /** Lays out groups of things on the board, each where it stands, as one change to undo. */
  onTidy(groups: readonly NodeID[][], layout: BoardLayout): Promise<readonly BoardNode[]>;
  /** Puts items beside what is on the board; answers with their places on it. */
  onAdd(ids: readonly ItemID[]): Promise<readonly NodeID[]>;
  /** Where the window's intake hands what comes from outside. */
  intake: RefObject<BoardIntake | null>;
  /** The capsule of the apps at work; `back` is where the focus goes when it has left. */
  agents?(back: () => HTMLElement | null): ReactElement;
  /** How a picture of the board leaves the app; absent where it cannot. */
  picture?: BoardPictureOut | undefined;
  /** And a PDF of it. */
  pdf?: BoardPDFOut | undefined;
  movie?: BoardMovieOut | undefined;
  /** Fades the window's own buttons out while the board is presented; absent where there are none. */
  hideWindowButtons?: HostServices["hideWindowButtons"];
  /** Hears of the board being presented, and of the end of it. */
  presentingBoard?: HostServices["presentingBoard"];
  toast: Toast;
  /** Makes another board and opens it. */
  create: Boards["create"];
  /** The view while the board is open, for the window's keys. */
  view: RefObject<BoardView | null>;
  /** Tidies up what is chosen, or the board, for the window's keys. */
  tidyKey: RefObject<(() => void) | null>;
  /** Where the person was looking when it was open last; null to show everything. */
  lookAgain(size: Size): Viewport | null;
  /** What it was opened for: an item on it, to be chosen and in view. Absent where none can be. */
  lookFor?: RefObject<{ board: BoardID; item: ItemID } | null>;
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

/** Chooses an item where it stands first on the board, and has it in view. */
export function showItem(
  view: BoardView,
  session: BoardSession,
  item: ItemID,
  animate: boolean,
): void {
  const node = session.items().find((on) => on.id === item)?.node;
  if (!node) return;
  session.engine.select([node]);
  view.showThing(node, animate);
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
  /** Which of the controls' own menus is open. */
  const [barMenu, setBarMenu] = useState<string | null>(null);
  const latest = useRef(p);
  latest.current = p;

  const board = useSyncExternalStore(session.subscribe, () => session.board);
  const doc = useSyncExternalStore(
    (fn) => engine.subscribe(fn),
    () => engine.doc,
  );

  // An empty board opens with the library beside it: there is nothing else to do with it.
  const [library, setLibrary] = useState(() => engine.doc.nodes.size === 0);
  const [carrying, setCarrying] = useState(false);
  const windowWidth = useWindowWidth();
  const beside = windowWidth >= PANEL_BESIDE_FROM;
  const panel = panelWidth(windowWidth);
  const insets = useMemo(() => (library ? besidePanel(panel) : BOARD_INSETS), [library, panel]);
  const firstInsets = useRef(insets);
  useEffect(() => view?.setInsets(insets), [view, insets]);
  const onBoard = useMemo(
    () => new Set([...doc.nodes.values()].flatMap((n) => n.item?.itemId ?? [])),
    [doc],
  );
  const free = BOARD_THINGS_MOST - doc.nodes.size;
  const closeLibrary = () => {
    setLibrary(false);
    view?.root.focus({ preventScroll: true });
  };
  const addBeside = async (ids: readonly ItemID[]) => {
    if (ids.length > left) {
      p.toast(tooManyFor(left));
      return;
    }
    const nodes = await p.onAdd(ids);
    const first = nodes[0];
    if (!first || !view) return;
    await until(engine, () => engine.doc.get(first) !== undefined);
    // Chosen and in sight, while the keys stay where they are for the next one.
    engine.select(nodes);
    view.reveal(nodes);
  };
  /** What was let go over the panel's place would be under it once the panel is back. */
  const landed = (nodes: Iterable<NodeID>, at: { clientX: number } | null) => {
    if (library && at && at.clientX > windowWidth - panel - PANEL_GAP) view?.reveal(nodes);
  };
  const { keeping } = useBoardIntake({
    intake: p.intake,
    on: !leaving && !covered,
    view,
    session,
    client: p.library.client,
    room: free,
    toast: p.toast,
    onCarrying: setCarrying,
    onLanded: landed,
  });
  const left = free - keeping;

  const { onBar } = p;
  useEffect(() => {
    onBar(!leaving);
    return () => onBar(false);
  }, [leaving, onBar]);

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
      draw: drawing.drawOpen,
      small: drawing.small,
      whole: drawing.whole,
      lifted: drawing.lifted,
      lift: (id) => void latestLift.current(id, v),
      notLifted: () => latest.current.toast(LIFT_FAILED),
      name: drawing.name,
      help:
        "Control T tidies up what is chosen, or everything. " +
        "W says what a chosen picture is for, and X lifts the thing out of it. ",
      insets: firstInsets.current,
      viewport: cover ? onCover(cover, s) : (kept ?? "fit"),
      open: (id) => latest.current.onOpenItem(id, v),
      take: () => setBarMenu("take"),
      menu: (at) => setMenu({ x: at.clientX, y: at.clientY }),
      tooLong: (length, room) => latest.current.toast(textTooLong(length, room)),
    });
    setView(v);
    latest.current.view.current = v;
    const { lookFor } = latest.current;
    const wanted = lookFor?.current;
    if (lookFor && wanted?.board === s.id) {
      lookFor.current = null;
      showItem(v, s, wanted.item, cover !== null);
    } else if (cover) {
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
    const still = movesWindow(v.root, (at) => v.isBare(at));
    return () => {
      still();
      latest.current.view.current = null;
      backInGrid.current();
      v.destroy();
      setView(null);
    };
  }, [drawing]);

  useEffect(() => view?.setLabel(fullName(board)), [view, board]);
  useEffect(
    () => (view && !leaving && !covered ? playUnderPointer(view, drawing) : undefined),
    [view, drawing, leaving, covered],
  );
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
      if (focusIsFree(".sq-morph")) view.root.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [covered, view]);

  /** Looks for the things in a picture, and has them lifted out of it; or puts one back. */
  const lift = async (id: NodeID, on: BoardView) => {
    const n = on.engine.doc.get(id);
    const itemId = n?.item?.itemId;
    if (!itemId || !(n && drawing.canLift(on.engine.doc.itemOf(n) as BoardItem))) return;
    if (n.item?.lift) return on.putBack(id);
    const { client } = p.library;
    const crop = on.seenPart(id);
    try {
      const { state, subjects } = await client.call("items.subjects", {
        id: itemId,
        ...(crop && { crop }),
      });
      // The board may have gone on meanwhile.
      if (latest.current.view.current !== on || on.engine.doc.get(id) !== n) return;
      if (subjects.length > 0) on.startLift(id, subjects);
      else p.toast(state === "pending" ? LIFT_LATER : LIFT_NOTHING);
    } catch (error) {
      p.toast(`${LIFT_FAILED}: ${refusalText(error)}`);
    }
  };
  const latestLift = useRef(lift);
  latestLift.current = lift;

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
        case "inSight":
          void keepInSight(sightsOn(doc, selection));
          return;
        case "crop":
          view.startCrop();
          return;
        case "lift":
          if (first) void latestLift.current(first, view);
          return;
        case "colors": {
          const item = first && doc.get(first)?.item?.itemId;
          const palette = item ? session.records.get(item)?.palette : undefined;
          if (first && palette)
            view.addColors(
              palette.map((c) => hexOf(c.color)),
              first,
            );
          return;
        }
        case "rename":
          if (first) view.edit(first);
          return;
        case "frame":
          view.frameSelection();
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
        case "present":
          view.present();
          return;
        default:
          view.order(what);
      }
    },
    [view, session],
  );
  const tidy = useCallback(
    async (layout: BoardLayout) => {
      if (!view) return;
      const groups = tidyGroups(view.engine.doc, chosenOrAll(view));
      const moved = await latest.current.onTidy(groups, layout);
      const last = moved.at(-1);
      if (!last) return;
      // Seen where they stand now: they may take more room than the heap did.
      await until(view.engine, () => sameBox(view.engine.doc.get(last.id) ?? last, last));
      view.reveal(moved.map((n) => n.id));
    },
    [view],
  );

  const { tidyKey } = p;
  useEffect(() => {
    if (leaving || covered) return;
    tidyKey.current = () => tidy("rows");
    return () => {
      tidyKey.current = null;
    };
  }, [tidyKey, tidy, leaving, covered]);

  // The board is the whole window, so a ring around it says something only to one who came to it
  // with Tab. Taking the focus back after a control or a menu shows none.
  const [tabbed, setTabbed] = useState(false);

  const empty = doc.nodes.size === 0 && keeping === 0 && !carrying;
  return (
    <section
      ref={root}
      className="sq-board-page"
      aria-label={`Board ${fullName(board)}`}
      data-leaving={leaving || undefined}
      data-ground={p.open.origin?.ground || undefined}
      data-tabbed={tabbed || undefined}
      data-library={(library && !leaving) || undefined}
      data-beside={beside || undefined}
      style={{ "--sq-board-panel": `${panel}px` } as CSSProperties}
      data-carrying={carrying || undefined}
      // Where what is dragged out of the panel can go; the board itself says where on it.
      data-drop="open-board"
      onKeyDownCapture={(e) => setTabbed(e.key === "Tab")}
      onPointerDownCapture={() => setTabbed(false)}
      inert={leaving || covered}
    >
      <div className="sq-board-ground" />
      <span className="sq-shell-drag sq-board-drag" data-drag-region="" aria-hidden="true" />
      {empty && !leaving ? (
        <div className="sq-shell-state sq-board-empty">
          <h2 className="sq-shell-state-title">{EMPTY_BOARD_TITLE}</h2>
          <p className="sq-shell-state-text">{EMPTY_BOARD_TEXT}</p>
          {library ? null : (
            <Button variant="neutral" size="sm" onClick={() => p.panel.current?.search()}>
              Open Library
            </Button>
          )}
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
          onTidy={tidy}
          records={session.records}
          open={barMenu}
          onOpen={setBarMenu}
          library={library}
          onLibrary={() => p.panel.current?.search()}
          agents={p.agents?.(() => view.root) ?? null}
          picture={p.picture}
          pdf={p.pdf}
          movie={p.movie}
          client={p.library.client}
          drawing={drawing}
          isMissing={p.library.files.isMissing}
          toast={p.toast}
        />
      ) : null}
      {/* After the controls, so that Shift Tab goes from the first thing to the bar; drawn under them. */}
      <div ref={host} className="sq-board-host" />
      {view ? (
        <BoardLibrary
          library={p.library}
          view={view}
          open={library && !leaving}
          beside={beside}
          onBoard={onBoard}
          room={left}
          onStart={(ids) => void session.records.want(ids)}
          onAdd={(ids) => void addBeside(ids)}
          onTooMany={() => p.toast(tooManyFor(left))}
          onLanded={landed}
          onCarrying={setCarrying}
          onClose={closeLibrary}
          panel={p.panel}
          onSearch={() => setLibrary(true)}
        />
      ) : null}
      {view && !leaving ? (
        <BoardMenu
          view={view}
          records={session.records}
          at={menu}
          onClose={() => setMenu(null)}
          act={act}
          canLift={drawing.canLift}
          onTidy={tidy}
          onOpen={setBarMenu}
        />
      ) : null}
      {view ? (
        <BoardShow
          view={view}
          drawing={drawing}
          name={fullName(board)}
          create={p.create}
          ready={!leaving && !covered}
          hideWindowButtons={p.hideWindowButtons}
          presentingBoard={p.presentingBoard}
        />
      ) : null}
    </section>
  );
}

/** What is chosen, or nothing named for the whole board. */
const chosenOrAll = ({ engine }: BoardView): ReadonlySet<NodeID> | undefined =>
  engine.selection.size > 0 ? engine.selection : undefined;

/** The window's own width, kept as it changes. */
function useWindowWidth(): number {
  return useSyncExternalStore(
    (fn) => {
      window.addEventListener("resize", fn);
      return () => window.removeEventListener("resize", fn);
    },
    () => window.innerWidth,
  );
}

/** Once `there` holds for the board, or after a second. */
function until(engine: BoardSession["engine"], there: () => boolean): Promise<void> {
  if (there()) return Promise.resolve();
  return new Promise((done) => {
    const end = () => {
      clearTimeout(late);
      off();
      done();
    };
    const late = setTimeout(end, 1000);
    const off = engine.subscribe(() => there() && end());
  });
}
