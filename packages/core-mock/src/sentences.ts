// The activity record's sentences and what a change touched (packages/api/README.md, "Activity").
// The Swift core writes the same ones (native/Sources/SquurlStore/ActivityRecord.swift); a
// conformance scenario walks the table on every core.
import { TRASH_DAYS_BEFORE_DELETION } from "@squurl/api";
import type { ActivityTouched } from "@squurl/api/types";
import type { RowOp } from "./store.ts";

/** A collection or tag name keeps at most this many characters, "…" included. */
const NAME_MAX = 60;
/** The contract's limit on `summary`, in UTF-16 code units (the unit of its `max(500)`). */
const SUMMARY_MAX = 500;
/** `touched` lists at most this many ids each. */
const TOUCHED_IDS_MAX = 20;

/** User-perceived characters: a joined emoji, a flag or a letter with its accent is one. */
const characters = new Intl.Segmenter("en", { granularity: "grapheme" });

/** Cuts text to `max` user-perceived characters, the last one "…", when it is longer. */
export function cut(text: string, max: number): string {
  const chars = Array.from(characters.segment(text), (s) => s.segment);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`;
}

/** Cuts text to at most `max` UTF-16 code units, "…" included, never inside a character. */
export function cutUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  let kept = "";
  for (const { segment } of characters.segment(text)) {
    if (kept.length + segment.length + 1 > max) break;
    kept += segment;
  }
  return `${kept}…`;
}

/** The longest run of whole characters within `max` UTF-16 code units, with no "…" added. */
export function prefixUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  let kept = "";
  for (const { segment } of characters.segment(text)) {
    if (kept.length + segment.length > max) break;
    kept += segment;
  }
  return kept;
}

const name = (text: string): string => cut(text, NAME_MAX);
const items = (n: number): string => `${n} item${n === 1 ? "" : "s"}`;

/** One sentence per command; names are as they are at that moment. */
export const sentence = {
  added: (n: number, collection?: string): string =>
    collection === undefined ? `Added ${items(n)}` : `Added ${items(n)} to ${name(collection)}`,
  /** Where new saves go from now on; the Inbox without a collection. */
  savesTo: (collection?: string): string =>
    `New items go to ${collection === undefined ? "the Inbox" : name(collection)}`,
  /** A save that goes elsewhere. */
  moved: (n: number, collection?: string): string =>
    `Moved ${items(n)} to ${collection === undefined ? "the Inbox" : name(collection)}`,
  /** A part of a move: the new items, and those that were there and are in a collection now. */
  broughtIn: (n: number): string => `Brought in ${items(n)}`,
  /** An add that also, or only, gave pictures to links that were there. */
  addedPictures: (n: number, pictures: number, collection?: string): string => {
    const given = pictures === 1 ? "a picture to 1 link" : `pictures to ${pictures} links`;
    return n === 0 ? `Added ${given}` : `${sentence.added(n, collection)}, and ${given}`;
  },
  removedPicture: (): string => "Removed the picture from 1 link",
  edited: (n = 1): string => `Edited ${items(n)}`,
  detail: (change: "add" | "update" | "remove"): string =>
    ({
      add: "Added a detail to 1 item",
      update: "Edited a detail of 1 item",
      remove: "Removed a detail from 1 item",
    })[change],
  described: (written: number, removed: number): string => {
    const pictures = (n: number) => `${n} picture${n === 1 ? "" : "s"}`;
    if (written === 0) return `Removed the description of ${pictures(removed)}`;
    const said = `Described ${pictures(written)}`;
    return removed === 0 ? said : `${said}, and removed the description of ${removed}`;
  },
  removedDescriptions: (n: number): string => `Removed ${n} description${n === 1 ? "" : "s"}`,
  itemState: (command: string, n: number): string => {
    switch (command) {
      case "items.trash":
        return `Moved ${items(n)} to Trash`;
      case "items.restore":
        return `Restored ${items(n)}`;
      case "items.hide":
        return `Hid ${items(n)}`;
      default:
        return `Unhid ${items(n)}`;
    }
  },
  createdCollection: (collection: string): string => `Created collection ${name(collection)}`,
  editedCollection: (collection: string): string => `Edited collection ${name(collection)}`,
  deletedCollection: (collection: string): string => `Deleted collection ${name(collection)}`,
  hidCollection: (collection: string): string => `Hid collection ${name(collection)}`,
  unhidCollection: (collection: string): string => `Unhid collection ${name(collection)}`,
  reorderedCollections: (): string => "Reordered collections",
  search: (change: "create" | "update" | "delete", search: string): string =>
    `${{ create: "Kept", update: "Edited", delete: "Deleted" }[change]} search ${name(search)}`,
  reorderedSearches: (): string => "Reordered searches",
  removedFrom: (n: number, collection: string): string =>
    `Removed ${items(n)} from ${name(collection)}`,
  tagged: (n: number, tag: string): string => `Tagged ${items(n)} with ${name(tag)}`,
  untagged: (n: number, tag: string): string => `Removed ${name(tag)} from ${items(n)}`,
  renamedTag: (from: string, to: string): string => `Renamed tag ${name(from)} to ${name(to)}`,
  editedTag: (tag: string): string => `Edited tag ${name(tag)}`,
  deletedTag: (tag: string): string => `Deleted tag ${name(tag)}`,
  createdBoard: (board: string, n: number): string =>
    `Created board ${name(board)}${n > 0 ? ` with ${items(n)}` : ""}`,
  renamedBoard: (from: string, to: string): string => `Renamed board ${name(from)} to ${name(to)}`,
  editedBoard: (board: string): string => `Edited board ${name(board)}`,
  addedToBoard: (n: number, board: string): string => `Added ${items(n)} to board ${name(board)}`,
  arrangedBoard: (board: string): string => `Arranged board ${name(board)}`,
  trashedBoards: (b: readonly { name: string }[]): string =>
    b.length === 1 && b[0]
      ? `Moved board ${name(b[0].name)} to Trash`
      : `Moved ${b.length} boards to Trash`,
  restoredBoards: (b: readonly { name: string }[]): string =>
    b.length === 1 && b[0] ? `Restored board ${name(b[0].name)}` : `Restored ${b.length} boards`,
  deletedBoards: (command: string, n: number): string => {
    const boards = `${n} board${n === 1 ? "" : "s"}`;
    return command === "trash.expire"
      ? `Deleted ${boards} that ${n === 1 ? "was" : "were"} in the Trash for ${TRASH_DAYS_BEFORE_DELETION} days`
      : `Deleted ${boards} forever`;
  },
  /** An undo: none when the undone activity has no sentence (one written before 0.10.0). */
  undid: (undone: string | undefined): string | undefined =>
    undone === undefined ? undefined : cutUnits(`Undid: ${undone}`, SUMMARY_MAX),
  imported: (n: number): string => `Imported ${items(n)}`,
  /** A read: a search counts its calls, a read of items or pictures the items it returned. */
  read: (command: string, read: { calls: number; items: number }): string => {
    const times = read.calls === 1 ? "" : ` ${read.calls} times`;
    const pictures = `${read.items} picture${read.items === 1 ? "" : "s"}`;
    switch (command) {
      case "items.query":
        return `Searched the library${times}`;
      case "items.similar":
        return `Looked for similar pictures${times}`;
      case "sync.changes":
        return `Read changes to the library${times}`;
      case "boards.get":
        return read.calls === 1 ? "Read a board" : `Read boards ${read.calls} times`;
      case "boards.picture":
        return read.calls === 1 ? "Looked at a board" : `Looked at boards ${read.calls} times`;
      case "items.get":
        return `Read ${items(read.items)}`;
      case "items.media":
        return `Looked at ${pictures}`;
      case "items.sheet":
        return `Looked at ${items(read.items)} on ${read.calls === 1 ? "a contact sheet" : `${read.calls} contact sheets`}`;
      case "items.runs":
        return `Looked for runs of screenshots${times}`;
      case "view.get":
        return `Asked what is selected or open${times}`;
      case "items.pages":
        return read.calls === 1
          ? "Looked up the pages of a PDF"
          : `Looked up the pages of PDFs ${read.calls} times`;
      case "items.pageText":
        return read.items === 1 ? "Read 1 page of a PDF" : `Read ${read.items} pages of PDFs`;
      case "items.partColors":
        return `Measured the colors in ${pictures}`;
      case "items.subjects":
        return `Looked for things in ${pictures}`;
      case "items.cutout":
        return `Took things out of ${pictures}`;
      case "items.imageText":
        return `Read the text in ${pictures}`;
      default:
        return `Checked what matched in ${items(read.items)}`;
    }
  },
  deleted: (command: string, n: number): string => {
    switch (command) {
      case "items.emptyTrash":
        return `Emptied the Trash (${items(n)})`;
      case "trash.expire":
        return `Deleted ${items(n)} that ${n === 1 ? "was" : "were"} in the Trash for ${TRASH_DAYS_BEFORE_DELETION} days`;
      default:
        return `Deleted ${items(n)} forever`;
    }
  },
};

/**
 * The items a change's row operations touched, as `touchedBy` counts them: an item's own row,
 * its tags, its memberships, its details and its description. The `batchId` filter reads the same rule.
 */
export function touchedItemIds(ops: readonly RowOp[], into = new Set<string>()): Set<string> {
  for (const op of ops) {
    const row = (op.after ?? op.before) as unknown as Record<string, string>;
    if (op.entity === "item") into.add(row.id as string);
    else if (
      op.entity === "collection_item" ||
      op.entity === "item_tag" ||
      op.entity === "item_detail" ||
      op.entity === "item_description"
    ) {
      into.add(row.itemId as string);
    }
  }
  return into;
}

/**
 * What a change's row operations touched: items through their own rows, their tags, their
 * memberships and their details; collections through their rows and memberships; tags through their rows and
 * their items; boards and kept searches through their own. Ids are sorted and cut at 20.
 */
export function touchedBy(ops: readonly RowOp[]): ActivityTouched {
  const itemIds = touchedItemIds(ops);
  const collectionIds = new Set<string>();
  const tagIds = new Set<string>();
  const boardIds = new Set<string>();
  const searchIds = new Set<string>();
  for (const op of ops) {
    const row = (op.after ?? op.before) as unknown as Record<string, string>;
    switch (op.entity) {
      case "collection":
        collectionIds.add(row.id as string);
        break;
      case "board":
        boardIds.add(row.id as string);
        break;
      case "search":
        searchIds.add(row.id as string);
        break;
      case "board_node":
        boardIds.add(row.boardId as string);
        break;
      case "tag":
        tagIds.add(row.id as string);
        break;
      case "collection_item":
        collectionIds.add(row.collectionId as string);
        break;
      case "item_tag":
        tagIds.add(row.tagId as string);
        break;
    }
  }
  const list = (ids: Set<string>) => [...ids].sort().slice(0, TOUCHED_IDS_MAX);
  return {
    items: itemIds.size,
    collectionIds: list(collectionIds) as ActivityTouched["collectionIds"],
    tagIds: list(tagIds) as ActivityTouched["tagIds"],
    ...(boardIds.size > 0
      ? { boardIds: list(boardIds) as NonNullable<ActivityTouched["boardIds"]> }
      : {}),
    ...(searchIds.size > 0
      ? { searchIds: list(searchIds) as NonNullable<ActivityTouched["searchIds"]> }
      : {}),
    truncated: [collectionIds, tagIds, boardIds, searchIds].some((s) => s.size > TOUCHED_IDS_MAX),
  };
}
