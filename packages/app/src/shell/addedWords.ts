// What is said of saves that came in by hand: what was added, what was there already and what could not be
// added. It comes with what adds them (adding.ts), after the first screen.
import type { ItemID, UndoTarget } from "@squurl/api/types";
import type { AddReport } from "@squurl/data";
import type { DropInto } from "./dropIn.ts";
import { ADDRESS_REFUSED, plural } from "./messages.ts";

const WHAT_CAN = "only pictures, videos and PDFs can be added";
const REASONS: Record<AddReport["failed"][number]["reason"], [one: string, many: string]> = {
  too_large: ["it is larger than 20 MB", "they are larger than 20 MB"],
  unsupported: [WHAT_CAN, WHAT_CAN],
  unreadable: ["the file could not be read", "the files could not be read"],
  refused: ["the library refused it", "the library refused them"],
  collection: ["it is a collection saved as a file", "they are collections saved as files"],
};

/**
 * What a paste or a drop added: "Added a link", "Added 3 links", "Added 3 items", and with a
 * collection "Added a link to Interiors", "Added 3 items to Interiors".
 */
export function addedTitle(files: number, links: number, collection?: string): string {
  const what =
    files === 0 && links === 1
      ? "a link"
      : files === 0
        ? plural(links, "link")
        : plural(files + links, "item");
  return collection ? `Added ${what} to ${collection}` : `Added ${what}`;
}

type Duplicate = AddReport["duplicates"][number];

/** Where a save already is, in the order its line comes: a save in the Trash is said there. */
const PLACES = ["in your library", "in the Trash", "hidden"] as const;
const placeOf = (d: Duplicate) => (d.trashed ? PLACES[1] : d.hidden ? PLACES[2] : PLACES[0]);

/**
 * The line for saves already in the library. In one place, one save is named ("Harbor poster is
 * already in the Trash"; a link is "This link") and several are counted ("2 items already in the
 * Trash"). In several places it is one line of numbers, library, Trash, hidden: "Already in
 * Squurl: 2 in your library, 1 in the Trash, 1 hidden". At most one line; none without duplicates.
 */
export function duplicateTitles(files: Duplicate[], links: Duplicate[]): string[] {
  const all = [...files.map((d) => ({ d, link: false })), ...links.map((d) => ({ d, link: true }))];
  const groups = PLACES.map((place) => ({
    place,
    group: all.filter((x) => placeOf(x.d) === place),
  })).filter((g) => g.group.length > 0);
  if (groups.length > 1) {
    const parts = groups.map(
      ({ place, group }) => `${group.length.toLocaleString("en-US")} ${place}`,
    );
    return [`Already in Squurl: ${parts.join(", ")}`];
  }
  const only = groups[0];
  const one = only?.group[0];
  if (!only || !one) return [];
  if (only.group.length > 1) return [`${plural(only.group.length, "item")} already ${only.place}`];
  return [`${one.link ? "This link" : one.d.name || "This item"} is already ${only.place}`];
}

/**
 * One message for every file that could not be added, with the reason when they share one. A
 * failure with no name (a promised file that never arrived, `withMissing`) is counted, never named.
 */
export function failureMessage(failed: AddReport["failed"]): string {
  const f = failed[0];
  const lead = `Could not add ${plural(failed.length, "file")}`;
  if (failed.length === 1 && f) {
    const why = f.reason === "refused" && f.message ? f.message : REASONS[f.reason][0];
    return `${f.name ? `Could not add ${f.name}` : lead}: ${why}`;
  }
  const reasons = new Set(failed.map((x) => x.reason));
  if (reasons.size === 1 && f) return `${lead}: ${REASONS[f.reason][1]}`;
  const counts = [...reasons].map((r) => {
    const n = failed.filter((x) => x.reason === r).length;
    const label = {
      too_large: "too large",
      unsupported: "not a picture, video or PDF",
      unreadable: "unreadable",
      refused: "refused",
      collection: "holding a collection",
    }[r];
    return `${n.toLocaleString("en-US")} ${label}`;
  });
  return `${lead} (${counts.join(", ")})`;
}

/** A paste, drop or Add while the samples are open goes to the person's own library (w9). */
export function addedToYourLibrary(count: number, collection?: string): string {
  const what = `Added ${plural(count, "item")}`;
  return collection ? `${what} to ${collection} in your library` : `${what} to your library`;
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
  aimed: DropInto | null,
  /** The samples are open: what was added went to the person's own library, shown by Show. */
  yours = false,
): AddedToast | null {
  // Without a place of its own it went where new items go, when that is a collection.
  const into = aimed ?? files?.into ?? links?.into;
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
      title: addedToYourLibrary(fileCount + linkCount, into?.name),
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
