// Which rows the card's menu holds, and in which groups (design round 17, R17-3 A). Kept apart
// from the component so each case (a picture, a link, several, a browser) is a plain test.
import type { Collection, Item } from "@squurl/api/types";
import { hasPicture } from "@squurl/data";
import { foundOnPage, linkAddress } from "../shell/address.ts";
import { plural } from "../shell/messages.ts";
import { displayName } from "./names.ts";

export type RowId =
  | "open"
  | "openLink"
  | "openPage"
  | "quickLook"
  | "moreLike"
  | "copy"
  | "copyLink"
  | "share"
  | "reveal"
  | "openIn"
  | "add"
  | "uncollect"
  | "cover"
  | "rename"
  | "hide"
  | "unhide"
  | "trash";

export interface Row {
  id: RowId;
  text: string;
  shortcut?: string;
}

/** What the host can do (a browser has none of these). */
export interface MenuHost {
  quickLook: boolean;
  copy: boolean;
  share: boolean;
  reveal: boolean;
  openFile: boolean;
  /** The window can show the pictures nearest to one (More like this). */
  similar: boolean;
}

export interface MenuCase {
  /** How many items are selected. */
  count: number;
  /** The card's record when one is selected; undefined while it has not arrived. */
  item: Item | undefined;
  /** The collection the grid shows, if any. */
  here: Collection | null;
  /** The Hidden view: Unhide instead of Hide. */
  hidden: boolean;
  host: MenuHost;
  /** Several selected: how many have a file, and how many have a file or an address; null while unknown. */
  files: number | null;
  shareable: number | null;
  /** The name of the app the original opens in; null while unknown or when there is none. */
  appName: string | null;
}

/** A save kept as a file (a picture, a GIF, a video, a document), not a link, post or note. */
export function hasFile(item: Item | undefined): boolean {
  return item !== undefined && item.kind !== "url" && item.kind !== "post" && item.kind !== "note";
}

const QUICK_LOOK: Row = { id: "quickLook", text: "Quick Look", shortcut: "Space" };
const COPY: Row = { id: "copy", text: "Copy", shortcut: "⌘C" };
const SHARE: Row = { id: "share", text: "Share…" };
const REVEAL: Row = { id: "reveal", text: "Show in Finder" };
const ADD: Row = { id: "add", text: "Add to collection" };
const TRASH: Row = { id: "trash", text: "Move to Trash", shortcut: "⌘⌫" };

/** The menu's label row (several selected) and its groups, separators between them. */
export function menuRows(c: MenuCase): { label?: string; groups: Row[][] } {
  const when = (on: boolean, row: Row): Row[] => (on ? [row] : []);
  const hide: Row = c.hidden ? { id: "unhide", text: "Unhide" } : { id: "hide", text: "Hide" };
  const uncollect = (here: Collection): Row => ({
    id: "uncollect",
    text: `Remove from ${displayName(here)}`,
  });
  let groups: Row[][];
  if (c.count > 1) {
    groups = [
      when(c.host.quickLook, QUICK_LOOK),
      [
        ...when(c.host.copy && (c.files ?? 0) > 0, COPY),
        ...when(c.host.share && (c.shareable ?? 0) > 0, SHARE),
      ],
      when(c.host.reveal && (c.files ?? 0) > 0, REVEAL),
      [ADD, ...(c.here ? [uncollect(c.here)] : [])],
      [hide, TRASH],
    ];
    return { label: plural(c.count, "item"), groups: groups.filter((g) => g.length > 0) };
  }
  const item = c.item;
  const link = linkAddress(item);
  const page = foundOnPage(item);
  const file = hasFile(item);
  const shareable = file || link !== undefined || (item?.kind === "note" && !!item.note);
  const here = c.here ? [uncollect(c.here), { id: "cover", text: "Use as cover" } as Row] : [];
  const rename = when(item !== undefined, { id: "rename", text: "Rename…" });
  const copyLink = when(link !== undefined, { id: "copyLink", text: "Copy link address" });
  const open: Row = { id: "open", text: "Open" };
  // Round 14 (R14-1) and round 17 (R17-3): its own group after Open and Quick Look.
  const like = when(c.host.similar && hasPicture(item), { id: "moreLike", text: "More like this" });
  if (file || item === undefined) {
    groups = [
      [open, ...when(c.host.quickLook, QUICK_LOOK)],
      like,
      [...when(c.host.copy && file, COPY), ...copyLink, ...when(c.host.share && file, SHARE)],
      [
        ...when(c.host.reveal && file, REVEAL),
        ...when(c.host.openFile && file, {
          id: "openIn",
          text: c.appName ? `Open in ${c.appName}` : "Open in default app",
        }),
      ],
      [ADD, ...here, ...rename],
      [hide, TRASH],
    ];
  } else {
    groups = [
      [
        open,
        ...when(link !== undefined, { id: "openLink", text: "Open link" }),
        ...when(page !== undefined, { id: "openPage", text: "Open page it was found on" }),
        ...when(c.host.quickLook, QUICK_LOOK),
      ],
      like,
      [...copyLink, ...when(c.host.share && shareable, SHARE)],
      [ADD, ...here, ...rename],
      [hide, TRASH],
    ];
  }
  return { groups: groups.filter((g) => g.length > 0) };
}
