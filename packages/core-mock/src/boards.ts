// Boards' commands in the mock (packages/api/README.md, "Boards"). The layout is the contract's own
// (@squurl/api/board-layout); what a row change means for a board is in board-rows.ts.
import {
  BOARD_COORD_MAX,
  BOARD_MOVIE_SECONDS_MAX,
  BOARD_NODES_MAX,
  BOARD_PDF_PAGES_MAX,
  BOARD_PICTURE_MAX_SIDE,
  BOARD_WORDS_MAX,
} from "@squurl/api";
import {
  arriving,
  BOARD_GAP_DEFAULT,
  BOARD_TITLE_ROOM,
  boundsOf,
  carried,
  covers,
  hundredth,
  type LayoutBox,
  type LayoutPoint,
  type LayoutThing,
  lying,
  newItem,
  newPage,
  type Placed,
  placeAgain,
  placeNew,
  readingOrder,
  roomUnder,
  sizeOf,
} from "@squurl/api/board-layout";
import { captionLength, captionRoom, keptTake } from "@squurl/api/board-take";
import type { CommandName, ParamsOf, ResultOf } from "@squurl/api/commands";
import { isPage } from "@squurl/api/page-card";
import type {
  ActivityID,
  Board,
  BoardChangeResult,
  BoardCrop,
  BoardID,
  BoardNodePatch,
  BoardOp,
  BoardTake,
  ItemID,
  NodeID,
} from "@squurl/api/types";
import {
  type BoardNodeRow,
  type BoardRow,
  boardView,
  byPaint,
  changeOf,
  deleteBoardRows,
  itemsOf,
  nodesOf,
  nodeView,
  touch,
} from "./board-rows.ts";
import type { Context, MockLibrary } from "./library.ts";
import { sentence } from "./sentences.ts";
import { MockError, type RowOp, type Tx } from "./store.ts";

const invalid = (command: string, path: string, message: string): MockError =>
  new MockError("INVALID", `${command}: invalid request`, undefined, [{ path, message }]);
const KINDS = ["item", "text", "color", "arrow", "frame"] as const;

/** Whether a crop ends inside its picture: a millionth over is rounding. */
export const fitsPicture = (crop: BoardCrop): boolean =>
  crop.x + crop.w <= 1.000001 && crop.y + crop.h <= 1.000001;

/** Whether a frame shows a thing: it holds it, or the thing lies there and belongs to none. */
const showsIn = (f: BoardNodeRow) => (n: BoardNodeRow) => {
  const [x, y] = [n.x + n.w / 2, n.y + n.h / 2];
  const within = x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h;
  return !n.frame && (n.frameId ? n.frameId === f.id : within);
};
function onlyApp(client: Context["client"], message: string): void {
  if (client.kind !== "app") throw new MockError("SCOPE_DENIED", message, { reason: "app_only" });
}
/**
 * What plays among those of these that are in a movie, which with frames is only what lies on one, as long as its record says. An animated picture's says nothing, and it runs
 * for two seconds here; a video without a length is one that cannot be played.
 */
function playsOn(lib: MockLibrary, nodes: readonly BoardNodeRow[]): ResultOf<"boards.loops"> {
  const framed = nodes.filter((n) => nodes.some((f) => f.frame && showsIn(f)(n)));
  const seen = framed.length > 0 ? framed : nodes;
  const ids = [...new Set(seen.flatMap((n) => n.itemId ?? []))].sort();
  const moving = ids.flatMap((id) => {
    const item = lib.tables.item.get(id);
    return item?.kind === "video" || item?.kind === "gif" ? [item] : [];
  });
  return {
    loops: moving.flatMap((i) => {
      const seconds = i.duration ?? (i.kind === "gif" ? 2 : 0);
      return seconds > 0 ? [{ itemId: i.id, seconds }] : [];
    }),
    stands: moving.flatMap((i) => (i.kind === "gif" || i.duration ? [] : [i.id])),
  };
}

function board(lib: MockLibrary, id: BoardID): BoardRow {
  const row = lib.tables.board.get(id);
  if (!row) throw new MockError("NOT_FOUND", `board ${id} does not exist`, { id });
  return row;
}
function editable(lib: MockLibrary, id: BoardID): BoardRow {
  const row = board(lib, id);
  if (row.trashedAt !== undefined) {
    throw new MockError("CONFLICT", `board ${id} is in the Trash; restore it first`, {
      reason: "in_trash",
      id,
    });
  }
  return row;
}

/** A board's name as it is kept: trimmed, and never empty. */
function named(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new MockError("INVALID", "board name is empty");
  return trimmed;
}

// Shapes --------------------------------------------------------------------

function shapeOf(lib: MockLibrary, itemId: ItemID, crop: BoardCrop | undefined): LayoutThing {
  const row = lib.tables.item.get(itemId);
  if (!row) return newItem(0, 0);
  const { width, height } = lib.sizeOf(row);
  // A page's card is never cropped: it shows the page from its top, over its foot.
  if (!crop || isPage(row)) return arriving(row.kind, width, height);
  return newItem(width * crop.w, height * crop.h);
}

/** What boards.arrange lays out: an item in its picture's shape, else the box's own. */
function thingOf(lib: MockLibrary, n: BoardNodeRow): LayoutThing {
  const row = n.itemId ? lib.tables.item.get(n.itemId) : undefined;
  if (row && isPage(row))
    return { ...newPage(row.width, row.height), area: n.w * n.h, ...captionOf(n) };
  const { width, height } = row ? lib.sizeOf(row) : { width: 0, height: 0 };
  const crop = n.item?.crop;
  const ratio =
    width > 0 && height > 0 ? (width * (crop?.w ?? 1)) / (height * (crop?.h ?? 1)) : n.w / n.h;
  return { ratio, area: n.w * n.h, ...captionOf(n) };
}

/** What a picture is for, as a row keeps it: nothing for null. */
const takeOf = (take: BoardTake | null | undefined): { take?: BoardTake } => {
  const kept = take && keptTake(take);
  return kept ? { take: kept } : {};
};
const captionOf = ({ itemId, take }: BoardNodeRow): { caption?: number } =>
  itemId && take ? { caption: captionLength(take) } : {};

/** The box of a thing with the caption under it. */
function reachOf(n: BoardNodeRow): LayoutBox {
  const box = boxOf(n);
  const room = captionRoom(captionOf(n).caption ?? 0, n.w);
  return room > 0 ? { ...box, h: hundredth(n.h + room) } : box;
}

function topOf(lib: MockLibrary, id: BoardID, frameId: NodeID | undefined): number {
  let top = 0;
  for (const n of lib.tables.board_node.values()) {
    if (n.boardId === id && n.frameId === frameId) top = Math.max(top, Math.floor(n.z));
  }
  return top;
}

const inFront = (top: number): number => Math.min(top + 1, BOARD_COORD_MAX);

/** A place or a size the core worked out must be one the contract can say. */
function onBoard(boxes: readonly LayoutBox[], op?: number): void {
  const past = (v: number) => Math.abs(v) > BOARD_COORD_MAX;
  if (!boxes.some((b) => past(b.x) || past(b.y) || past(b.w) || past(b.h))) return;
  throw new MockError("CONFLICT", "there is no room on the board there", {
    reason: "board_full",
    ...(op !== undefined ? { op } : {}),
    of: "place",
    limit: BOARD_COORD_MAX,
  });
}

// Operations ----------------------------------------------------------------

/** Everything about the ops that is wrong whatever is on the board. */
function shapeIssues(ops: readonly BoardOp[]): { path: string; message: string }[] {
  const issues: { path: string; message: string }[] = [];
  const cropFits = (crop: BoardCrop | null | undefined, path: string) => {
    if (crop && !fitsPicture(crop)) {
      issues.push({ path, message: "a crop ends inside the picture" });
    }
  };
  const takeSays = (take: BoardTake | null | undefined, path: string) => {
    if (take && !keptTake(take)) {
      issues.push({ path, message: "names neither a kind nor words; null takes it away" });
    }
  };
  ops.forEach((op, i) => {
    const at = `$.params.ops[${i}]`;
    if (op.op === "add") {
      const n = op.node;
      const kinds = KINDS.filter((k) => n[k] !== undefined);
      if (kinds.length !== 1) {
        issues.push({
          path: `${at}.node`,
          message: "needs exactly one of item, text, color, arrow and frame",
        });
        return;
      }
      for (const side of ["w", "h"] as const) {
        const v = n[side];
        if (v === undefined && !n.item) {
          issues.push({
            path: `${at}.node.${side}`,
            message: "only an item may leave out its size",
          });
        } else if (v !== undefined && v < 1 && !n.arrow) {
          issues.push({ path: `${at}.node.${side}`, message: "must be at least 1" });
        }
      }
      if (n.frame && n.frameId) {
        issues.push({ path: `${at}.node.frameId`, message: "a frame is never in a frame" });
      }
      cropFits(n.item?.crop, `${at}.node.item.crop`);
      cropFits(n.item?.lift?.from, `${at}.node.item.lift.from`);
      takeSays(n.item?.take, `${at}.node.item.take`);
    } else if (op.op === "set") {
      const named = Object.entries(op.set).filter(
        ([k, v]) =>
          !(KINDS as readonly string[]).includes(k) || Object.keys(v as object).length > 0,
      );
      if (named.length === 0) {
        issues.push({ path: `${at}.set`, message: "names nothing to change" });
      }
      cropFits(op.set.item?.crop, `${at}.set.item.crop`);
      cropFits(op.set.item?.lift?.from, `${at}.set.item.lift.from`);
      takeSays(op.set.item?.take, `${at}.set.item.take`);
    }
  });
  return issues;
}

function applyOps(lib: MockLibrary, tx: Tx, id: BoardID, ops: readonly BoardOp[]): void {
  const command = "boards.applyOps";
  const get = (nodeId: NodeID) => {
    const n = tx.get("board_node", nodeId);
    return n?.boardId === id ? n : undefined;
  };
  const missing = (op: number, what: string, gone: string) =>
    new MockError("NOT_FOUND", `${what} ${gone} does not exist`, { op, id: gone });
  const frame = (op: number, path: string, frameId: NodeID) => {
    const f = get(frameId);
    if (!f) throw missing(op, "frame", frameId);
    if (!f.frame) throw invalid(command, path, `${frameId} is not a frame`);
  };
  let count = [...lib.tables.board_node.values()].filter((n) => n.boardId === id).length;
  ops.forEach((op, i) => {
    const at = `$.params.ops[${i}]`;
    if (op.op === "remove") {
      const removed = get(op.id);
      if (!removed) return;
      const children = [...lib.tables.board_node.values()]
        .filter((n) => n.frameId === op.id)
        .sort(byPaint);
      tx.delete("board_node", op.id);
      count--;
      if (removed.frame) {
        for (const held of children) {
          const { frameId: _f, ...rest } = held;
          tx.put("board_node", held.id, rest);
        }
      }
      return;
    }
    if (op.op === "add") {
      const n = op.node;
      const nodeId = n.id ?? lib.makeId<NodeID>("nod");
      if (tx.get("board_node", nodeId)) {
        throw new MockError("CONFLICT", `${nodeId} already exists`, {
          reason: "node_exists",
          op: i,
          id: nodeId,
        });
      }
      if (n.item && !lib.tables.item.has(n.item.itemId)) throw missing(i, "item", n.item.itemId);
      if (n.frameId) frame(i, `${at}.node.frameId`, n.frameId);
      if (count >= BOARD_NODES_MAX) {
        throw new MockError("CONFLICT", `a board holds at most ${BOARD_NODES_MAX} things`, {
          reason: "board_full",
          op: i,
          of: "things",
          limit: BOARD_NODES_MAX,
        });
      }
      let size = { w: n.w ?? 0, h: n.h ?? 0 };
      if (n.item && (n.w === undefined || n.h === undefined)) {
        const thing = shapeOf(lib, n.item.itemId, n.item.crop);
        if (n.w !== undefined) size = { w: n.w, h: Math.max(1, n.w / thing.ratio) };
        else if (n.h !== undefined) size = { w: Math.max(1, n.h * thing.ratio), h: n.h };
        else size = sizeOf(thing);
        onBoard([{ x: 0, y: 0, ...size }], i);
      }
      tx.put("board_node", nodeId, {
        id: nodeId,
        boardId: id,
        x: hundredth(n.x),
        y: hundredth(n.y),
        w: hundredth(size.w),
        h: hundredth(size.h),
        z: n.z ?? inFront(topOf(lib, id, n.frameId)),
        ...(n.frameId ? { frameId: n.frameId } : {}),
        ...(n.item
          ? {
              itemId: n.item.itemId,
              item: {
                ...(n.item.crop ? { crop: n.item.crop } : {}),
                ...(n.item.lift ? { lift: n.item.lift } : {}),
              },
              ...takeOf(n.item.take),
            }
          : {}),
        ...(n.text
          ? {
              text: {
                text: n.text.text,
                face: n.text.face ?? "sans",
                size: n.text.size ?? "m",
                bold: n.text.bold ?? false,
                align: n.text.align ?? "left",
                muted: n.text.muted ?? false,
                ...(n.text.color ? { color: n.text.color } : {}),
              },
            }
          : {}),
        ...(n.color ? { color: n.color } : {}),
        ...(n.arrow ? { arrow: { start: n.arrow.start, bend: n.arrow.bend ?? 0 } } : {}),
        ...(n.frame ? { frame: { title: n.frame.title ?? "" } } : {}),
        rev: 0,
      });
      count++;
      return;
    }
    const n = get(op.id);
    if (!n) throw missing(i, "thing", op.id);
    for (const [part, patch] of [
      ["expect", op.expect],
      ["set", op.set],
    ] as const) {
      for (const k of KINDS) {
        if (patch?.[k] !== undefined && n[k] === undefined) {
          throw invalid(command, `${at}.${part}.${k}`, `${op.id} has no ${k}`);
        }
      }
    }
    if (op.expect && !holds(n, op.expect)) {
      throw new MockError("CONFLICT", `${op.id} has changed since`, {
        reason: "changed_since",
        op: i,
        id: op.id,
      });
    }
    const next = { ...n } as BoardNodeRow;
    for (const side of ["w", "h"] as const) {
      const v = op.set[side];
      if (v !== undefined && v < 1 && !n.arrow) {
        throw invalid(command, `${at}.set.${side}`, "must be at least 1");
      }
    }
    for (const k of ["x", "y", "w", "h"] as const) {
      const v = op.set[k];
      if (v !== undefined) next[k] = hundredth(v);
    }
    if (op.set.z !== undefined) next.z = op.set.z;
    if (op.set.frameId !== undefined) {
      if (op.set.frameId === null) delete next.frameId;
      else {
        if (n.frame) throw invalid(command, `${at}.set.frameId`, "a frame is never in a frame");
        frame(i, `${at}.set.frameId`, op.set.frameId);
        next.frameId = op.set.frameId;
      }
    }
    const { take, ...picture } = op.set.item ?? {};
    if (take !== undefined) {
      delete next.take;
      Object.assign(next, takeOf(take));
    }
    for (const k of KINDS) {
      const patch = k === "item" ? op.set.item && picture : op.set[k];
      if (!patch) continue;
      const merged: Record<string, unknown> = { ...(n[k] as object) };
      for (const [f, v] of Object.entries(patch)) {
        if (v === null) delete merged[f];
        else if (v !== undefined) merged[f] = v;
      }
      (next as unknown as Record<string, unknown>)[k] = merged;
    }
    tx.put("board_node", op.id, next);
  });
}

function holds(n: BoardNodeRow, expect: BoardNodePatch): boolean {
  const same = (now: unknown, want: unknown) =>
    want === null ? now === undefined : JSON.stringify(now) === JSON.stringify(want);
  return Object.entries(expect).every(([k, want]) => {
    const now = (n as unknown as Record<string, unknown>)[k];
    if ((KINDS as readonly string[]).includes(k)) {
      return Object.entries(want as object).every(([f, v]) =>
        f === "take"
          ? same(n.take, v && keptTake(v as BoardTake))
          : same((now as Record<string, unknown>)[f], v),
      );
    }
    if (typeof want === "number" && k !== "z") return now === hundredth(want);
    return same(now, want);
  });
}

// Layout --------------------------------------------------------------------

function split(lib: MockLibrary, ids: readonly ItemID[]) {
  const found: ItemID[] = [];
  const missing: ItemID[] = [];
  for (const id of new Set(ids)) (lib.tables.item.has(id) ? found : missing).push(id);
  return { found, missing };
}

/** New places for items, in front of what is there. */
function newPlaces(
  lib: MockLibrary,
  id: BoardID,
  ids: readonly ItemID[],
  placed: Placed,
  frameId: NodeID | undefined,
): BoardNodeRow[] {
  let z = topOf(lib, id, frameId);
  return ids.map((itemId, i) => {
    z = inFront(z);
    return {
      id: lib.makeId<NodeID>("nod"),
      boardId: id,
      ...(placed.boxes[i] as LayoutBox),
      z,
      ...(frameId ? { frameId } : {}),
      itemId,
      item: {},
      rev: 0,
    };
  });
}

/** Everywhere a layout puts something, and how high its frame would have to be. */
const reached = ({ boxes, frameHeight }: Placed): LayoutBox[] => [
  ...boxes,
  { x: 0, y: 0, w: 0, h: frameHeight ?? 0 },
];

/**
 * A frame as high as what is laid out in it needs, and what makes room for it below. `changed` are
 * the things in the frame as the same command leaves them, new ones too. An arrow that comes to lie
 * under one of what the frame holds goes in front of it all.
 */
function growFrame(
  all: readonly BoardNodeRow[],
  frame: BoardNodeRow | undefined,
  height: number | undefined,
  gap: number,
  changed: readonly BoardNodeRow[],
): BoardNodeRow[] {
  if (!frame || height === undefined || height === frame.h) return [];
  const others = all.filter((n) => !n.frameId && !n.arrow && n.id !== frame.id);
  const places = new Map(others.map((n, i) => [n.id, i]));
  const held = others.map((): BoardNodeRow[] => []);
  for (const n of all) {
    if (n.frameId && !n.arrow) held[places.get(n.frameId) ?? -1]?.push(n);
  }
  const arrows = all.filter((n) => n.arrow);
  const { by, ends } = roomUnder(
    boxOf(frame),
    height,
    others.map((n, i) => {
      const { x, y, w } = n;
      const title = { x, y: y - BOARD_TITLE_ROOM, w, h: BOARD_TITLE_ROOM };
      const out = (held[i] as BoardNodeRow[]).map(reachOf).filter((own) => !isInside(own, n));
      return [reachOf(n), ...(n.frame?.title ? [title] : []), ...out];
    }),
    arrows.map((n) => ({
      ends: endsOf(n),
      held: n.frameId === frame.id ? -1 : n.frameId && places.get(n.frameId),
    })),
    gap,
  );
  const moved = others.flatMap((n, i) => {
    const far = by[i] as number;
    const whole = far > 0 ? [n, ...(held[i] as BoardNodeRow[])] : [];
    return whole.map((m) => ({ ...m, y: hundredth(m.y + far) }));
  });
  const inside = new Map(all.filter((n) => n.frameId === frame.id).map((n) => [n.id, n]));
  for (const n of changed) inside.set(n.id, n);
  let top = [...inside.values()].reduce((most, { z }) => Math.max(most, Math.floor(z)), 0);
  const drawn = arrows.flatMap((n, i) => {
    const [from, to] = ends[i] as [number, number];
    const [was, wasTo] = endsOf(n).map(({ y }) => hundredth(y));
    if (from === was && to === wasTo) return [];
    const now = inside.get(n.id) ?? n;
    const { start } = n.arrow as NonNullable<BoardNodeRow["arrow"]>;
    const side = start.endsWith("left") ? "left" : "right";
    const isTop = from === to ? start.startsWith("top") : from < to;
    const arrow = {
      ...now,
      y: Math.min(from, to),
      h: hundredth(Math.abs(to - from)),
      arrow: { ...n.arrow, start: `${isTop ? "top" : "bottom"}_${side}` },
    } as BoardNodeRow;
    const isUnder = (o: BoardNodeRow) =>
      !o.arrow && byPaint(arrow, o) < 0 && covers(boxOf(arrow), [boxOf(o)]);
    if (n.frameId !== frame.id || ![...inside.values()].some(isUnder)) return [arrow];
    top = inFront(top);
    return [{ ...arrow, z: top }];
  });
  return [{ ...frame, h: height }, ...moved, ...drawn];
}

/** Where an arrow starts, and where its head is. */
function endsOf({ x, y, w, h, arrow }: BoardNodeRow): [LayoutPoint, LayoutPoint] {
  const isLeft = arrow?.start.endsWith("left");
  const isTop = arrow?.start.startsWith("top");
  return [
    { x: isLeft ? x : x + w, y: isTop ? y : y + h },
    { x: isLeft ? x + w : x, y: isTop ? y + h : y },
  ];
}

const isInside = (a: LayoutBox, b: LayoutBox): boolean =>
  a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

function full(count: number): void {
  if (count > BOARD_NODES_MAX) {
    throw new MockError("CONFLICT", `a board holds at most ${BOARD_NODES_MAX} things`, {
      reason: "board_full",
      of: "things",
      limit: BOARD_NODES_MAX,
    });
  }
}

const wordsOf = (n: BoardNodeRow | undefined): number => (n?.text ? [...n.text.text].length : 0);

/**
 * Refuses a change that leaves more on a board than it holds. A board can have more already, from
 * another version: a change that adds nothing to it is never refused.
 */
export function checkRoom(lib: MockLibrary, ops: readonly RowOp[]): void {
  const grown = new Map<BoardID, { things: number; words: number }>();
  for (const op of ops) {
    if (op.entity !== "board_node") continue;
    const [before, after] = [op.before, op.after] as (BoardNodeRow | undefined)[];
    const id = (after ?? before)?.boardId;
    if (!id) continue;
    const by = grown.get(id) ?? { things: 0, words: 0 };
    by.things += (after ? 1 : 0) - (before ? 1 : 0);
    by.words += wordsOf(after) - wordsOf(before);
    grown.set(id, by);
  }
  for (const [id, by] of grown) {
    if (by.things <= 0 && by.words <= 0) continue;
    const things = [...lib.tables.board_node.values()].filter((n) => n.boardId === id);
    if (by.things > 0) full(things.length);
    if (by.words <= 0) continue;
    const total = things.reduce((sum, n) => sum + wordsOf(n), 0);
    if (total <= BOARD_WORDS_MAX) continue;
    throw new MockError(
      "CONFLICT",
      `the texts of a board hold at most ${BOARD_WORDS_MAX} characters together`,
      { reason: "board_full", of: "words", limit: BOARD_WORDS_MAX },
    );
  }
}

const boxOf = ({ x, y, w, h }: LayoutBox): LayoutBox => ({ x, y, w, h });

// Commands ------------------------------------------------------------------

/** What stands around things that are laid out, on the board itself or in the frame they are in. */
interface Around {
  /** Not to be covered: everything that is not laid out, a frame's title too. */
  stays: LayoutBox[];
  /** Words in front of the things that only touch them: not to be covered either. */
  beside: LayoutBox[];
  /** What lies in front of the things and stays there: words with the thing they go with. */
  over: { node: BoardNodeRow; on?: number }[];
}

/** `things` in the order they are laid out in. */
function around(all: readonly BoardNodeRow[], things: readonly BoardNodeRow[]): Around {
  const out: Around = { stays: [], beside: [], over: [] };
  const laid = new Map(things.map((n, at) => [n.id, at]));
  const beside = all.filter((n) => n.frameId === things[0]?.frameId);
  const painted = beside.filter((n) => n.item || n.color).sort(byPaint);
  // An arrow out of the frame is in nobody's way: its other end goes with what is outside.
  const frame = all.find((n) => n.id === things[0]?.frameId);
  const isOut = (n: BoardNodeRow) => n.arrow && frame && !isInside(n, frame);
  for (const node of beside) {
    if (laid.has(node.id)) continue;
    const box = boxOf(node);
    const under =
      node.text || node.arrow
        ? painted.filter((n) => byPaint(n, node) < 0 && covers(box, [boxOf(n)]))
        : [];
    const mine = under.filter((n) => laid.has(n.id));
    if (isOut(node) || (mine.length > 0 && node.arrow)) out.over.push({ node });
    else if (mine.length > 0 && node.text) {
      // What they are the caption of may be one that stays: then they stay as it does.
      const how = lying(box, under.map(boxOf));
      const on = typeof how === "number" ? laid.get((under[how] as BoardNodeRow).id) : undefined;
      if (on !== undefined) out.over.push({ node, on });
      else if (typeof how !== "number" && lying(box, mine.map(boxOf)) === "across") {
        out.over.push({ node });
      } else out.beside.push(box);
    } else {
      const title = node.frame?.title ? BOARD_TITLE_ROOM : 0;
      const reach = reachOf(node);
      out.stays.push({ ...reach, y: reach.y - title, h: reach.h + title });
    }
  }
  return out;
}

type BoardCommand = Extract<CommandName, `boards.${string}`>;

function changed(
  ctx: Context,
  id: BoardID,
  say: (name: string) => string,
  body: (tx: Tx) => void,
): BoardChangeResult {
  const row = editable(ctx.lib, id);
  let ops: readonly RowOp[] = [];
  const { activityId } = ctx.write(say(row.name), (tx) => {
    body(tx);
    tx.dropUnchanged("board_node");
    checkRoom(ctx.lib, tx.ops);
    if (tx.ops.length > 0) touch(tx, id);
    ops = tx.ops;
  });
  const { rev: _rev, board: b, ...rest } = changeOf(ctx.lib, activityId ? ops : [], id);
  return { ...rest, board: b as Board, activityId };
}

function setTrashed(ctx: Context, ids: readonly BoardID[], trashed: boolean) {
  const lib = ctx.lib;
  const unique = [...new Set(ids)];
  const missing = unique.filter((id) => !lib.tables.board.has(id));
  const rows = unique.flatMap((id) => lib.tables.board.get(id) ?? []);
  const change = rows.filter((r) => (r.trashedAt !== undefined) !== trashed);
  const { activityId } = ctx.write(
    trashed ? sentence.trashedBoards(change) : sentence.restoredBoards(change),
    (tx) => {
      for (const { trashedAt: _a, trashedBy: _b, ...row } of change) {
        tx.put("board", row.id, {
          ...row,
          ...(trashed
            ? {
                trashedAt: tx.now,
                trashedBy: {
                  clientId: ctx.client.id,
                  clientName: ctx.client.name,
                  clientKind: ctx.client.kind,
                },
              }
            : {}),
        });
      }
    },
  );
  return {
    changed: change.length,
    unchanged: rows.filter((r) => !change.includes(r)).map((r) => r.id),
    missing,
    activityId,
  };
}

export const boardHandlers: {
  [K in BoardCommand]: (ctx: Context, params: ParamsOf<K>) => ResultOf<K>;
} = {
  "boards.list": ({ lib, client }, p) => {
    const app = client.kind === "app";
    const wanted = p.itemIds && new Set<string>(p.itemIds);
    const holding =
      wanted &&
      new Set(
        [...lib.tables.board_node.values()]
          .filter((n) => n.itemId && wanted.has(n.itemId))
          .map((n) => n.boardId),
      );
    const boards = [...lib.tables.board.values()]
      .filter((b) => (b.trashedAt !== undefined) === (p.trashed ?? false))
      .filter((b) => !holding || holding.has(b.id))
      .sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1))
      .map((b) => boardView(lib, b, app));
    return {
      boards,
      items: itemsOf(
        lib,
        boards.flatMap((b) => b.preview ?? []),
      ),
    };
  },

  "boards.get": ({ lib }, p) => {
    const row = board(lib, p.id);
    const nodes = nodesOf(lib, p.id).map(nodeView);
    return { board: boardView(lib, row), nodes, items: itemsOf(lib, nodes) };
  },

  "boards.create": (ctx, p) => {
    const lib = ctx.lib;
    if (p.itemIds && p.collectionId) {
      throw invalid("boards.create", "$.params.collectionId", "not together with itemIds");
    }
    const collection = p.collectionId && lib.tables.collection.get(p.collectionId);
    if (p.collectionId && !collection) {
      throw new MockError("NOT_FOUND", `collection ${p.collectionId} does not exist`, {
        id: p.collectionId,
      });
    }
    const inCollection = collection
      ? lib.tables.collection_item
          .forOwner(collection.id)
          .flatMap(([, m]) => lib.tables.item.get(m.itemId) ?? [])
          .filter((i) => i.trashedAt === undefined && i.hiddenAt === undefined)
          .sort((a, b) => b.addedAt - a.addedAt || (a.id < b.id ? 1 : -1))
          .map((i) => i.id)
      : [];
    const { found, missing } = split(lib, p.itemIds ?? inCollection);
    full(found.length);
    const id = lib.makeId<BoardID>("brd");
    const name = p.name === undefined ? (collection?.name ?? "Untitled") : named(p.name);
    const placed = placeNew(
      p.layout ?? "rows",
      found.map((i) => shapeOf(lib, i, undefined)),
      BOARD_GAP_DEFAULT,
      {},
    );
    onBoard(placed.boxes);
    const { activityId } = ctx.write(sentence.createdBoard(name, found.length), (tx) => {
      tx.put("board", id, {
        id,
        name,
        createdAt: tx.now,
        updatedAt: tx.now,
        stamp: 0,
        rev: 0,
      });
      for (const n of newPlaces(lib, id, found, placed, undefined)) tx.put("board_node", n.id, n);
      if (found.length > 0) touch(tx, id);
    });
    const nodes = nodesOf(lib, id).map(nodeView);
    return {
      board: boardView(lib, board(lib, id)),
      nodes,
      items: itemsOf(lib, nodes),
      missing,
      activityId: activityId as ActivityID,
    };
  },

  "boards.update": (ctx, p) => {
    const row = editable(ctx.lib, p.id);
    const name = p.name === undefined ? row.name : named(p.name);
    const { activityId } = ctx.write(sentence.renamedBoard(row.name, name), (tx) => {
      if (name === row.name) return;
      tx.put("board", p.id, { ...row, name, updatedAt: tx.now });
    });
    return { board: boardView(ctx.lib, board(ctx.lib, p.id)), activityId };
  },

  "boards.trash": (ctx, p) => setTrashed(ctx, p.ids, true),
  "boards.restore": (ctx, p) => setTrashed(ctx, p.ids, false),

  "boards.deleteForever": (ctx, p) => {
    const lib = ctx.lib;
    const ids = [...new Set(p.ids)];
    const missing = ids.filter((id) => !lib.tables.board.has(id));
    const rows = ids.flatMap((id) => lib.tables.board.get(id) ?? []);
    const doomed = rows.filter((r) => r.trashedAt !== undefined);
    const { activityId } = ctx.write(
      sentence.deletedBoards("boards.deleteForever", doomed.length),
      (tx) => {
        for (const r of doomed) deleteBoardRows(lib, tx, r.id);
      },
    );
    if (activityId) lib.sealBoards(activityId, doomed.length);
    return {
      deleted: doomed.length,
      notInTrash: rows.filter((r) => r.trashedAt === undefined).map((r) => r.id),
      missing,
      activityId,
    };
  },

  "boards.applyOps": (ctx, p) => {
    const issues = shapeIssues(p.ops);
    if (issues.length > 0) {
      throw new MockError("INVALID", "boards.applyOps: invalid request", undefined, issues);
    }
    const { rev } = editable(ctx.lib, p.id);
    if (p.expectedRev !== undefined && p.expectedRev !== rev) {
      throw new MockError("CONFLICT", `the record is at revision ${rev}`, {
        reason: "stale_rev",
        rev,
      });
    }
    return changed(ctx, p.id, sentence.editedBoard, (tx) => applyOps(ctx.lib, tx, p.id, p.ops));
  },

  "boards.addItems": (ctx, p) => {
    const lib = ctx.lib;
    const row = editable(lib, p.id);
    const nodes = nodesOf(lib, row.id);
    const frame = p.frameId && nodes.find((n) => n.id === p.frameId);
    if (p.frameId && !frame) {
      throw new MockError("NOT_FOUND", `frame ${p.frameId} does not exist`, { id: p.frameId });
    }
    if (frame && !frame.frame) {
      throw invalid("boards.addItems", "$.params.frameId", `${frame.id} is not a frame`);
    }
    const { found, missing } = split(lib, p.itemIds);
    full(nodes.length + found.length);
    const gap = p.gap ?? BOARD_GAP_DEFAULT;
    const placed = placeNew(
      p.layout ?? "rows",
      found.map((i) => shapeOf(lib, i, undefined)),
      gap,
      {
        at: p.at && { x: hundredth(p.at.x), y: hundredth(p.at.y) },
        bounds: boundsOf(nodes.map(reachOf)),
        frame: frame ? boxOf(frame) : undefined,
        held: boundsOf(nodes.filter((n) => n.frameId && n.frameId === p.frameId).map(reachOf)),
      },
    );
    const added = newPlaces(lib, p.id, found, placed, p.frameId);
    const room = added.length > 0 ? growFrame(nodes, frame, placed.frameHeight, gap, added) : [];
    onBoard([...reached(placed), ...room]);
    const change = changed(
      ctx,
      p.id,
      (name) => sentence.addedToBoard(found.length, name),
      (tx) => {
        for (const n of [...added, ...room]) tx.put("board_node", n.id, n);
      },
    );
    return { ...change, missing };
  },

  "boards.arrange": (ctx, p) => {
    const lib = ctx.lib;
    editable(lib, p.id);
    const all = nodesOf(lib, p.id);
    const picked = p.nodeIds
      ? [...new Set(p.nodeIds)].map((id) => {
          const n = all.find((x) => x.id === id);
          if (!n) throw new MockError("NOT_FOUND", `thing ${id} does not exist`, { id });
          return n;
        })
      : all.filter((n) => !n.frameId);
    if (new Set(picked.map((n) => n.frameId)).size > 1) {
      throw invalid(
        "boards.arrange",
        "$.params.nodeIds",
        "all on the board itself, or in one frame",
      );
    }
    const loose = picked.filter((n) => n.item || n.color);
    const read = (some: BoardNodeRow[], layout: typeof p.layout) =>
      p.order === "given"
        ? some
        : readingOrder(layout, some.map(boxOf)).map((i) => some[i] as BoardNodeRow);
    const pictures = loose.filter((n) => n.item);
    const mixed = pictures.length > 0 && pictures.length < loose.length;
    const rows = read(mixed ? pictures : loose, p.layout);
    const colors = mixed
      ? read(
          loose.filter((n) => !n.item),
          "rows",
        )
      : [];
    const things = [...rows, ...colors];
    const { stays, beside, over } = around(all, things);
    const frameId = rows[0]?.frameId;
    const frame = frameId && all.find((n) => n.id === frameId);
    const gap = p.gap ?? BOARD_GAP_DEFAULT;
    const placed = placeAgain(
      p.layout,
      rows.map((n) => thingOf(lib, n)),
      rows.map(boxOf),
      gap,
      frame ? boxOf(frame) : undefined,
      stays,
      colors.map(boxOf),
      beside,
    );
    const boxes = [...placed.boxes, ...(placed.strip ?? [])];
    // The words on a thing go with it, and nothing comes to lie in front of what was in front.
    let top = topOf(lib, p.id, frameId);
    const inFrontOf = over.map(({ node, on }): BoardNodeRow => {
      const box =
        on === undefined
          ? boxOf(node)
          : carried(
              boxOf(node),
              boxOf(things[on] as BoardNodeRow),
              boxes[on] as LayoutBox,
              node.text?.align,
            );
      const under = things.some(
        (n, i) => byPaint(node, n) < 0 && covers(box, [boxes[i] as LayoutBox]),
      );
      if (under) top = inFront(top);
      return { ...node, ...box, ...(under ? { z: top } : {}) };
    });
    const laid = [
      ...things.map((n, i): BoardNodeRow => ({ ...n, ...(boxes[i] as LayoutBox) })),
      ...inFrontOf,
    ];
    const room = rows.length > 0 ? growFrame(all, frame, placed.frameHeight, gap, laid) : [];
    onBoard(reached({ ...placed, boxes: [...laid, ...room] }));
    return changed(ctx, p.id, sentence.arrangedBoard, (tx) => {
      // An arrow in front of the things can stretch too: then it is that one.
      const again = new Set(room.map(({ id }) => id));
      const others = laid.filter((n) => !again.has(n.id));
      for (const n of [...others, ...room]) tx.put("board_node", n.id, n);
    });
  },

  "boards.picture": ({ lib, client }, p) => {
    const nodes = nodesOf(lib, board(lib, p.id).id);
    const frame = p.frameId && nodes.find((n) => n.id === p.frameId);
    if (p.frameId && !frame) {
      throw new MockError("NOT_FOUND", `frame ${p.frameId} does not exist`, { id: p.frameId });
    }
    if (frame && !frame.frame) {
      throw invalid("boards.picture", "$.params.frameId", `${frame.id} is not a frame`);
    }
    const bounds = frame ? boxOf(frame) : boundsOf(nodes);
    if (!bounds) {
      throw new MockError("CONFLICT", "nothing on this board to draw", { reason: "board_empty" });
    }
    // A frame alone is a page: no room around it.
    const room = frame ? 0 : 128;
    const side = Math.max(bounds.w, bounds.h) + room;
    const scale = Math.min(p.scale ?? 1, (p.maxSide ?? BOARD_PICTURE_MAX_SIDE) / side);
    return {
      width: Math.max(1, Math.round((bounds.w + room) * scale)),
      height: Math.max(1, Math.round((bounds.h + room) * scale)),
      scale,
      bytes: 1,
      ...(client.kind === "agent" || client.kind === "cli"
        ? { path: `${lib.root}/tmp/pictures/${p.id}.png` }
        : {}),
    };
  },

  "boards.pdf": ({ lib, client }, p) => {
    onlyApp(client, "only the app makes a PDF of a board");
    const nodes = nodesOf(lib, board(lib, p.id).id);
    if (nodes.length === 0) {
      throw new MockError("CONFLICT", "nothing on this board to draw", { reason: "board_empty" });
    }
    const frames = nodes.filter((f) => f.frame && nodes.some(showsIn(f)));
    const shown =
      frames.length === 0 ? nodes : nodes.filter((n) => frames.some((f) => showsIn(f)(n)));
    // How long a list the interface makes of them is not known here: one page stands for it.
    const credited =
      p.credits === true &&
      shown.some((n) => {
        const item = n.itemId ? lib.tables.item.get(n.itemId) : undefined;
        return Boolean(item?.author || item?.sourceUrl || item?.url);
      });
    const pages = Math.max(1, frames.length) + (credited ? 1 : 0);
    if (pages > BOARD_PDF_PAGES_MAX) {
      throw new MockError("CONFLICT", `a PDF has ${BOARD_PDF_PAGES_MAX} pages at most`, {
        reason: "board_too_large",
        pages,
        most: BOARD_PDF_PAGES_MAX,
      });
    }
    return { pages, bytes: 1 };
  },

  "boards.movie": ({ lib, client }, p) => {
    onlyApp(client, "only the app makes a movie of a board");
    const nodes = nodesOf(lib, board(lib, p.id).id);
    if (!nodes.some((n) => !n.frame)) {
      throw new MockError("CONFLICT", "nothing on this board to show", { reason: "board_empty" });
    }
    // How long a stop stays is the interface's to say: here each frame counts for a few seconds.
    const each = p.pace === "quick" ? 2 : 4;
    const seconds =
      Math.max(1, nodes.filter((f) => f.frame && nodes.some(showsIn(f))).length) * each;
    if (seconds > BOARD_MOVIE_SECONDS_MAX) {
      throw new MockError("CONFLICT", `a movie is ${BOARD_MOVIE_SECONDS_MAX} seconds at most`, {
        reason: "board_too_large",
        seconds,
        most: BOARD_MOVIE_SECONDS_MAX,
      });
    }
    const [width, height] = { wide: [1920, 1080], square: [1080, 1080], tall: [1080, 1920] }[
      p.shape ?? "wide"
    ] as [number, number];
    return { width, height, seconds, bytes: 1, stands: playsOn(lib, nodes).stands };
  },
  "boards.loops": ({ lib, client }, p) => {
    onlyApp(client, "only the app makes a movie of a board");
    return playsOn(lib, nodesOf(lib, board(lib, p.id).id));
  },
};
