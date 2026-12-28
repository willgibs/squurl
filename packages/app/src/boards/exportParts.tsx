// What the panels for a board's picture, its PDF and its movie share (BoardPicturePanel.tsx).
import type {
  Board,
  BoardBackground,
  BoardMoviePace,
  BoardMovieShape,
  ItemID,
  NodeID,
} from "@squurl/api/types";
import { type BoardNode, type BoardView, wordHeights } from "@squurl/canvas";
import type { CoreClient } from "@squurl/core-client";
import { type ReactElement, type ReactNode, useMemo, useRef, useSyncExternalStore } from "react";
import type { BoardMovieWanted, BoardPDFWanted, BoardPictureOut } from "../host.ts";
import type { Toast } from "../shell/useUndoLog.ts";
import type { BoardDrawing } from "./draw.tsx";
import { includesHidden } from "./openWords.ts";
import { itemsAtRest } from "./still.ts";
import type { FileWork } from "./useBoardFile.ts";

/** The most room the small picture takes. */
export const ROOM = { w: 320, h: 240 };
/** Its place is never lower than this (boards.css). */
export const LEAST = 96;

/** What was chosen last on this board, kept while it is open. */
export interface PictureChoice {
  as: "picture" | "pdf" | "movie";
  frameId: NodeID | null;
  size: number;
  background: BoardBackground;
  shape: BoardMovieShape;
  pace: BoardMoviePace;
}

export interface BoardPicturePanelProps {
  view: BoardView;
  board: Board;
  drawing: BoardDrawing;
  isMissing(id: ItemID): boolean;
  out: BoardPictureOut;
  /** Null where no PDF can be made: then nothing says that one could. */
  pdf: FileWork<BoardPDFWanted> | null;
  /** The same of a movie. */
  movie: FileWork<BoardMovieWanted> | null;
  client: CoreClient;
  choice: PictureChoice;
  onChoice(choice: PictureChoice): void;
  onClose(): void;
  toast: Toast;
}

/** A panel of one format, which begins with the choice between them. */
export type Formatted = BoardPicturePanelProps & { format: ReactElement | null };

export const GROUNDS = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** The board as it is now, with another `version` after every change of it or of its files. */
export function useBoard({ view, drawing }: BoardPicturePanelProps) {
  const { engine } = view;
  const doc = useSyncExternalStore(
    (fn) => engine.subscribe(fn),
    () => engine.doc,
  );
  // Another number for every record or file that has come or gone.
  const files = useSyncExternalStore(drawing.subscribe, () => drawing.version);
  const nodes = useMemo(() => [...doc.nodes.values()], [doc.nodes]);
  const items = useMemo(() => itemsAtRest(doc.items.values()), [doc.items]);
  // Words are as tall as they are drawn, which their boxes on the board may not say yet.
  const tall = useMemo(() => wordHeights(document.body, nodes), [nodes]);
  const version = useVersion([nodes, items, files]);
  return { doc, nodes, items, tall, files, version };
}

export function Row(p: { label: string; children: ReactNode }): ReactElement {
  return (
    <div className="sq-board-export-row">
      <span aria-hidden="true">{p.label}</span>
      {p.children}
    </div>
  );
}

/** Says, when there are some, how many of the items on what is saved are hidden in the library. */
export function HiddenLine(p: {
  nodes: Iterable<BoardNode>;
  drawing: BoardDrawing;
}): ReactElement | null {
  // Another number for every record that has come or changed.
  useSyncExternalStore(p.drawing.subscribe, () => p.drawing.version);
  const ids = new Set([...p.nodes].flatMap((n) => n.item?.itemId ?? []));
  const count = [...ids].filter((id) => {
    const record = p.drawing.record(id);
    return record?.hiddenAt !== undefined || record?.outOfSight === true;
  }).length;
  return count > 0 ? <span>{includesHidden(count)}</span> : null;
}

let versions = 0;
/** Another word each time one of these is another, never one that a panel before it had. */
function useVersion(of: readonly unknown[]): string {
  const now = useRef<{ of: readonly unknown[]; n: number } | null>(null);
  if (!now.current || of.some((v, i) => v !== now.current?.of[i]))
    now.current = { of, n: ++versions };
  return String(now.current.n);
}
