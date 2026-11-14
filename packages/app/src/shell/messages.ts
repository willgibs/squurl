// What the shell says in toasts, kept apart so the wording is tested without a DOM.
import type { AddReport } from "@squurl/data";

/**
 * A consent prompt (the pairing panel) or Settings (`data-sq-modal`) is on screen. While it is,
 * no shortcut, paste, drop or drag may act on the library behind it, wherever focus happens to
 * be: keys inside the panel belong to it, and keys anywhere else are not the person answering
 * the library.
 */
export function modalPanelOpen(): boolean {
  return document.querySelector("[role='alertdialog'], [data-sq-modal]") !== null;
}

export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

const REASONS: Record<AddReport["failed"][number]["reason"], [one: string, many: string]> = {
  too_large: ["it is larger than 20 MB", "they are larger than 20 MB"],
  unsupported: ["only images and videos can be added", "only images and videos can be added"],
  unreadable: ["the file could not be read", "the files could not be read"],
  refused: ["the library refused it", "the library refused them"],
};

/** One message for every file that could not be added, with the reason when they share one. */
export function failureMessage(failed: AddReport["failed"]): string {
  const f = failed[0];
  if (failed.length === 1 && f) {
    const why = f.reason === "refused" && f.message ? f.message : REASONS[f.reason][0];
    return `Could not add ${f.name}: ${why}`;
  }
  const reasons = new Set(failed.map((x) => x.reason));
  const lead = `Could not add ${plural(failed.length, "file")}`;
  if (reasons.size === 1 && f) return `${lead}: ${REASONS[f.reason][1]}`;
  const counts = [...reasons].map((r) => {
    const n = failed.filter((x) => x.reason === r).length;
    const label = {
      too_large: "too large",
      unsupported: "not an image or video",
      unreadable: "unreadable",
      refused: "refused",
    }[r];
    return `${n.toLocaleString()} ${label}`;
  });
  return `${lead} (${counts.join(", ")})`;
}
