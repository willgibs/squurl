// Saves that come in by hand (round 17, R17-2 a and b): what a paste or a drop from outside the
// window carries, which collection it goes into, and what the toasts then say. Kept apart from
// the shell so the rules and the words are tested without a window.
import type { ActivityID, Collection, CollectionID, ItemID } from "@squurl/api/types";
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

/** The toasts for one paste or drop: what was added (with every activity), then the rest. */
export function addedToasts(
  files: AddReport | null,
  links: AddReport | null,
  into: DropInto | null,
  /** The samples are open: what was added went to the person's own library, shown by Show. */
  yours = false,
): { title: string; activityIds?: ActivityID[]; show?: ItemID[] }[] {
  const out: { title: string; activityIds?: ActivityID[]; show?: ItemID[] }[] = [];
  const count = (r: AddReport | null) => (r ? r.added.length + (r.filed ?? 0) : 0);
  const fileCount = count(files);
  const linkCount = count(links);
  if (yours && fileCount + linkCount > 0) {
    out.push({
      title: addedToYourLibrary(fileCount + linkCount),
      show: [...(files?.added ?? []), ...(links?.added ?? [])],
    });
  } else if (fileCount + linkCount > 0) {
    out.push({
      title: addedTitle(fileCount, linkCount, into?.name),
      activityIds: [...(files?.activityIds ?? []), ...(links?.activityIds ?? [])],
    });
  }
  // Into a collection, the duplicates were filed there; only those in the Trash are said, unless
  // the filing fell short (then the duplicate line says they are already in the library).
  const said = (r: AddReport | null) => {
    const all = r?.duplicates ?? [];
    const short = (r?.filed ?? 0) < all.filter((d) => !d.trashed).length;
    return all.filter((d) => !into || d.trashed || r?.filed === undefined || short);
  };
  for (const title of duplicateTitles(said(files), said(links))) out.push({ title });
  if (files && files.failed.length > 0) out.push({ title: failureMessage(files.failed) });
  if (links && links.failed.length > 0) out.push({ title: ADDRESS_REFUSED });
  return out;
}

/**
 * Puts the words beside the pointer (DR1's label): clear of the rail, and kept inside the window
 * however long the collection's name.
 */
export function placeDropLabel(el: HTMLElement | null, x: number, y: number): void {
  if (!el) return;
  const rail = document.querySelector(".sq-shell-rail")?.getBoundingClientRect();
  const words = el.firstElementChild as HTMLElement | null;
  const width = words?.offsetWidth ?? 0;
  const margin = 8;
  const from = Math.max(x + 16, (rail?.right ?? 0) + 10);
  const left = Math.max(margin, Math.min(from, window.innerWidth - margin - width));
  el.style.transform = `translate(${left}px, ${Math.max(16, Math.min(y, window.innerHeight - 16))}px)`;
}
