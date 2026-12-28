// Which rows the card's menu holds, and in which groups (design round 17, R17-3 A). Kept apart
// from the component so each case (a picture, a link, several, a browser) is a plain test.
import { isPage } from "@squurl/api/page-card";
import type { Collection, Item } from "@squurl/api/types";
import { hasPicture } from "@squurl/data";
import type { OpensIn } from "../host.ts";
import { canBeInSight } from "../inSight.ts";
import { getWords } from "../links/board.ts";
import { linkAddress } from "../shell/address.ts";
import { foundOnPage } from "../shell/foundOnPage.ts";
import { FILE_MISSING, FILES_MISSING, plural } from "../shell/messages.ts";
import { hasFile } from "./hasFile.ts";
import { displayName } from "./names.ts";

export type RowId =
  | "open"
  | "takeApart"
  | "openLink"
  | "openPage"
  | "getPicture"
  | "quickLook"
  | "inSight"
  | "moreLike"
  | "copy"
  | "copyLink"
  | "share"
  | "reveal"
  | "openIn"
  | "add"
  | "board"
  | "uncollect"
  | "cover"
  | "rename"
  | "maker"
  | "removePicture"
  | "hide"
  | "unhide"
  | "trash";

export interface Row {
  id: RowId;
  text: string;
  shortcut?: string;
  /** Dimmed, with `why` as its tooltip (lane MF1: the file it needs is missing). */
  disabled?: boolean;
  why?: string;
}

/** What the host can do (a browser has none of these). */
export interface MenuHost {
  quickLook: boolean;
  /** Pictures can stay over the other apps. */
  inSight: boolean;
  copy: boolean;
  share: boolean;
  reveal: boolean;
  openFile: boolean;
  /** The window can show the pictures nearest to one (More like this). */
  similar: boolean;
  /** The core visits a link's page for its picture. */
  visits: boolean;
}

export interface MenuCase {
  /** How many items are selected. */
  count: number;
  /** The card's record when one is selected; undefined while it has not arrived. */
  item: Item | undefined;
  /** Several selected: they are one stack of the grid, and no more. */
  stack?: boolean;
  /** The collection the grid shows, if any. */
  here: Collection | null;
  /** The Hidden view: Unhide instead of Hide. */
  hidden: boolean;
  host: MenuHost;
  /** Several selected: how many have a file, and how many have a file or an address; null while unknown. */
  files: number | null;
  shareable: number | null;
  /** Several selected: how many can be kept in sight. */
  sights?: number | null;
  /** The name of the app the original opens in; null while unknown or when there is none; false for
   * a file that is not opened from Squurl, which Finder alone shows. */
  appName: OpensIn;
  /** One selected: its file is missing. Several: how many of their files are missing (not
   * counted in `files`), null while unknown. */
  fileMissing?: boolean;
  missing?: number | null;
  /** How many of what is selected are links without a picture that none is on its way for. */
  pictureless?: number | null;
}

/** What makes a stack single cards again. */
export const TAKE_APART = "Take Apart";
const QUICK_LOOK: Row = { id: "quickLook", text: "Quick Look", shortcut: "Space" };
const IN_SIGHT: Row = { id: "inSight", text: "Keep in Sight" };
const COPY: Row = { id: "copy", text: "Copy", shortcut: "⌘C" };
const SHARE: Row = { id: "share", text: "Share…" };
const REVEAL: Row = { id: "reveal", text: "Show in Finder" };
const ADD: Row = { id: "add", text: "Add to Collection" };
const BOARD: Row = { id: "board", text: "Add to Board" };
const MAKER: Row = { id: "maker", text: "Set Maker…" };
const REMOVE_PICTURE: Row = { id: "removePicture", text: "Remove Picture" };
const TRASH: Row = { id: "trash", text: "Move to Trash", shortcut: "⌘⌫" };

/** The menu's label row (several selected) and its groups, separators between them. */
export function menuRows(c: MenuCase): { label?: string; groups: Row[][] } {
  const when = (on: boolean, row: Row): Row[] => (on ? [row] : []);
  const hide: Row = c.hidden ? { id: "unhide", text: "Unhide" } : { id: "hide", text: "Hide" };
  const uncollect = (here: Collection): Row => ({
    id: "uncollect",
    text: `Remove from ${displayName(here)}`,
  });
  // It says how many visits the press is.
  const links = c.pictureless ?? 0;
  const get = when(c.host.visits && links > 0, {
    id: "getPicture",
    text: getWords(links),
  });
  let groups: Row[][];
  if (c.count > 1) {
    // Each acts on the saves whose files are there; with none left, the row is dimmed (MF1).
    const missing = c.missing ?? 0;
    const gone = (row: Row, left: number | null): Row[] =>
      (left ?? 0) > 0 ? [row] : missing > 0 ? [{ ...row, disabled: true, why: FILES_MISSING }] : [];
    const stack = c.stack ?? false;
    groups = [
      [
        ...when(stack, { id: "open", text: "Open" }),
        ...when(
          c.host.quickLook,
          missing >= c.count ? { ...QUICK_LOOK, disabled: true, why: FILES_MISSING } : QUICK_LOOK,
        ),
        ...when(stack, { id: "takeApart", text: TAKE_APART }),
        ...when(c.host.inSight && (c.sights ?? 0) > 0, IN_SIGHT),
        ...get,
      ],
      [
        ...(c.host.copy ? gone(COPY, c.files) : []),
        ...(c.host.share ? gone(SHARE, c.shareable) : []),
      ],
      c.host.reveal ? gone(REVEAL, c.files) : [],
      [ADD, BOARD, ...(c.here ? [uncollect(c.here)] : []), MAKER],
      [hide, TRASH],
    ];
    return { label: plural(c.count, "item"), groups: groups.filter((g) => g.length > 0) };
  }
  const item = c.item;
  const link = linkAddress(item);
  const page = foundOnPage(item);
  const file = hasFile(item);
  const shareable = file || link !== undefined || (item?.kind === "note" && !!item.note);
  const here = c.here ? [uncollect(c.here), { id: "cover", text: "Use as Cover" } as Row] : [];
  const rename = when(item !== undefined, { id: "rename", text: "Rename…" });
  const copyLink = when(link !== undefined, { id: "copyLink", text: "Copy Link Address" });
  // A group of its own, after the ways to look at the item.
  const like = when(c.host.similar && hasPicture(item), { id: "moreLike", text: "More Like This" });
  if (file || item === undefined) {
    const gone = (row: Row): Row =>
      c.fileMissing ? { ...row, disabled: true, why: FILE_MISSING } : row;
    // Quick Look's panel opens what it shows, so it is not given such a file either.
    const opens = c.appName !== false;
    // No row to open it in the window: a double click, Return and the menu bar do that, and the
    // menu with every row a picture can have is to fit in the smallest window. What has no file
    // keeps its row, beside those that open its addresses.
    groups = [
      [
        ...when(c.host.quickLook && opens, gone(QUICK_LOOK)),
        ...when(c.host.inSight && item !== undefined && canBeInSight(item), gone(IN_SIGHT)),
      ],
      like,
      [
        ...when(c.host.copy && file, gone(COPY)),
        ...copyLink,
        ...when(c.host.share && file, gone(SHARE)),
      ],
      [
        ...when(c.host.reveal && file, gone(REVEAL)),
        ...when(
          c.host.openFile && file && opens,
          gone({
            id: "openIn",
            text: c.appName ? `Open in ${c.appName}` : "Open in Default App",
          }),
        ),
      ],
      [ADD, BOARD, ...here, ...rename],
      [hide, TRASH],
    ];
  } else {
    groups = [
      [
        { id: "open", text: "Open" },
        ...when(link !== undefined, { id: "openLink", text: "Open Link" }),
        ...get,
        ...when(page !== undefined, { id: "openPage", text: "Open Page It Was Found On" }),
        ...when(c.host.quickLook, QUICK_LOOK),
      ],
      like,
      [...copyLink, ...when(c.host.share && shareable, SHARE)],
      [ADD, BOARD, ...here, ...rename, ...when(item !== undefined && isPage(item), REMOVE_PICTURE)],
      [hide, TRASH],
    ];
  }
  return { groups: groups.filter((g) => g.length > 0) };
}
