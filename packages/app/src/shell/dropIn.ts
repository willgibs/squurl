// Saves that come in by hand (round 17, R17-2 a and b): what a paste or a drop from outside the
// window carries, which collection it goes into, and what the toasts then say. Kept apart from
// the shell so the rules and the words are tested without a window.
import type { Collection, CollectionID, ItemID, UndoTarget } from "@squurl/api/types";
import type { AddReport, IngestLink } from "@squurl/data";
import { addedToYourLibrary } from "./firstLaunch.ts";
import {
  ADDRESS_REFUSED,
  addedTitle,
  addressIn,
  duplicateTitles,
  failureMessage,
  plural,
} from "./messages.ts";
import { railDrop } from "./Rail.tsx";

/** The collection a drop goes into. */
export interface DropInto {
  readonly id: CollectionID;
  readonly name: string;
}

/** A drag the window takes: files, or addresses ("text/uri-list"). */
export function carriesSaves(data: DataTransfer | null | undefined): boolean {
  const types = data?.types;
  return !!types && (types.includes("Files") || types.includes("text/uri-list"));
}

/** The lines of "text/uri-list" that are addresses (comments start with "#"). */
const uriLines = (data: DataTransfer | null | undefined): string[] =>
  (data?.getData("text/uri-list") ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"));

/** The one address a paste is: its "text/uri-list", else its plain text; null for anything else. */
export function pastedAddress(data: DataTransfer | null | undefined): string | null {
  const lines = uriLines(data);
  if (lines.length > 0) return lines.length === 1 ? addressIn(lines[0]) : null;
  return addressIn(data?.getData("text/plain"));
}

/** A drop's addresses, each once, read in the page (a browser, with no host to ask). */
export function droppedLinks(data: DataTransfer | null | undefined): IngestLink[] {
  const out: IngestLink[] = [];
  for (const line of uriLines(data)) {
    const url = addressIn(line);
    if (url && !out.some((l) => l.url === url)) out.push({ url });
  }
  return out;
}

/**
 * Where a drop under `target` goes: a collection's row in the rail or its card on the Collections
 * screen (the element that lights), else the open collection's grid, else the library. Hidden,
 * Trash, All and the Inbox never light; a drop over them adds to the library.
 */
export function dropTarget(
  target: EventTarget | null,
  collections: readonly Collection[],
  open: DropInto | null,
): { el: HTMLElement | null; into: DropInto | null } {
  const at = target instanceof Element ? target : null;
  const el = at?.closest<HTMLElement>("[data-drop]") ?? null;
  const drop = el ? railDrop(el.dataset.drop, collections) : null;
  if (el && drop?.kind === "collection") return { el, into: { id: drop.id, name: drop.name } };
  if (open && !at?.closest(".sq-shell-rail")) return { el: null, into: open };
  return { el: null, into: null };
}

/**
 * How many files a drag from outside carries: its entries of kind "file". One dragged link lists
 * several types (uri-list, plain text, html), none of them a file, so it counts 0.
 */
export function draggedFiles(items: ArrayLike<{ kind: string }> | undefined): number {
  return Array.from(items ?? []).filter((item) => item.kind === "file").length;
}

/** The words by the pointer over a collection: "Add 3 items to Interiors", or with no count given. */
export function dropWords(into: DropInto, count: number): string {
  return count > 0 ? `Add ${plural(count, "item")} to ${into.name}` : `Add to ${into.name}`;
}

/**
 * The add's report with the files a drop promised that never arrived (`HostFiles.missing`) as
 * failures of reason `unreadable`, beside those of the files that did; they have no name, so the
 * toast counts them. A report is made for them when nothing else was added.
 */
export function withMissing(files: AddReport | null, missing = 0): AddReport | null {
  if (missing <= 0) return files;
  const lost = Array.from({ length: missing }, () => ({ name: "", reason: "unreadable" as const }));
  const report = files ?? { ids: [], added: [], duplicates: [], failed: [], activityIds: [] };
  return {
    ...report,
    ids: [...report.ids, ...lost.map(() => null)],
    failed: [...report.failed, ...lost],
  };
}

/** The one toast of a paste or drop: its title, the lines under it, and its Undo or Show. */
export interface AddedToast {
  title: string;
  /** Each line under the title, in order: duplicates, failed files, a refused address. */
  description?: string[];
  undo?: UndoTarget;
  show?: ItemID[];
}

/**
 * The one toast for one paste or drop: what was added (with its Undo, or Show with the
 * samples open) as its title and the rest as its lines; with nothing added, the first of the rest
 * is the title. Null when there is nothing to say.
 */
export function addedToasts(
  files: AddReport | null,
  links: AddReport | null,
  into: DropInto | null,
  /** The samples are open: what was added went to the person's own library, shown by Show. */
  yours = false,
): AddedToast | null {
  const count = (r: AddReport | null) => (r ? r.added.length + (r.filed ?? 0) : 0);
  const fileCount = count(files);
  const linkCount = count(links);
  // Into a collection, the duplicates were filed there; only those in the Trash are said, unless
  // the filing fell short (then the duplicate line says they are already in the library).
  const said = (r: AddReport | null) => {
    const all = r?.duplicates ?? [];
    const short = (r?.filed ?? 0) < all.filter((d) => !d.trashed).length;
    return all.filter((d) => !into || d.trashed || r?.filed === undefined || short);
  };
  const lines = [
    ...duplicateTitles(said(files), said(links)),
    ...(files && files.failed.length > 0 ? [failureMessage(files.failed)] : []),
    ...(links && links.failed.length > 0 ? [ADDRESS_REFUSED] : []),
  ];
  const under = (rest: string[]) => (rest.length > 0 ? { description: rest } : {});
  if (fileCount + linkCount === 0) {
    const [title, ...rest] = lines;
    return title === undefined ? null : { title, ...under(rest) };
  }
  if (yours) {
    return {
      title: addedToYourLibrary(fileCount + linkCount),
      ...under(lines),
      show: [...(files?.added ?? []), ...(links?.added ?? [])],
    };
  }
  // Files and links of one drop are saved in one batch, so either's Undo is the drop's.
  const undo = files?.undo ?? links?.undo;
  return {
    title: addedTitle(fileCount, linkCount, into?.name),
    ...under(lines),
    ...(undo ? { undo } : {}),
  };
}

/** The words keep this far from the window's edges. */
const EDGE = 8;
/** Over a row of the sidebar the words stand beside it, past the sidebar's end. */
const PAST_RAIL = 10;
/**
 * What the system draws around the pointer for a file on its way: Finder's icon, 64 points wide,
 * with its name under it, or in a list a low row with the name to the right. The words stand to
 * the side of the first and higher than the second.
 */
const CLEAR = 48;
const HIGHER = 28;

/**
 * Where the words by the pointer stand: their left edge and their middle. Over the sidebar that is
 * beside the row (DR1's label). Anywhere else it is up and to the right of what is dragged, to its left
 * where the window ends, and over it where neither side has the room.
 */
export function dropLabelAt(
  { x, y }: { x: number; y: number },
  words: { w: number; h: number },
  view: { w: number; h: number },
  /** Where the sidebar ends; 0 without one. */
  rail: number,
): { left: number; middle: number } {
  const last = view.w - EDGE - words.w;
  const inside = (left: number) => Math.max(EDGE, Math.min(left, last));
  const down = (middle: number) => Math.max(16, Math.min(middle, view.h - 16));
  if (x <= rail) return { left: inside(Math.max(x + 16, rail + PAST_RAIL)), middle: down(y) };
  const first = rail > 0 ? rail + PAST_RAIL : EDGE;
  const [right, left] = [x + CLEAR, x - CLEAR - words.w];
  if (right <= last) return { left: right, middle: down(y - HIGHER) };
  if (left >= first) return { left, middle: down(y - HIGHER) };
  // Over the icon, or under its name at the top of the window.
  const over = y - CLEAR - words.h / 2;
  const middle = over >= 16 ? over : y + 2 * CLEAR;
  return { left: inside(Math.max(first, x - words.w / 2)), middle: down(middle) };
}

/** Puts the words by the pointer (`dropLabelAt`), inside the window however long the name in them. */
export function placeDropLabel(el: HTMLElement | null, x: number, y: number): void {
  if (!el) return;
  // The start stands in the rail's place while it covers the window.
  const rail = document
    .querySelector(".sq-shell:not([data-start='whole']) > .sq-shell-rail")
    ?.getBoundingClientRect();
  const words = el.firstElementChild as HTMLElement | null;
  const size = { w: words?.offsetWidth ?? 0, h: words?.offsetHeight ?? 0 };
  const view = { w: window.innerWidth, h: window.innerHeight };
  const at = dropLabelAt({ x, y }, size, view, rail?.right ?? 0);
  el.style.transform = `translate(${at.left}px, ${at.middle}px)`;
}
