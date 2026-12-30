// What only the Inspector says of a save, apart from the words its card says too (details.ts): those
// come with the first screen, these with the Inspector.
import { dateLocale } from "@squurl/api/date-locale";
import type { Item } from "@squurl/api/types";
import { cleanName } from "./labels.ts";

const day = new Intl.DateTimeFormat(dateLocale(), { dateStyle: "medium" });
const time = new Intl.DateTimeFormat(dateLocale(), { timeStyle: "short" });

/** "Added Oct 2, 2026 at 4:44 PM", the same day and time as a line; empty when unreadable. */
export function addedLine(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "" : `Added ${day.format(d)} at ${time.format(d)}`;
}

const longDay = new Intl.DateTimeFormat(dateLocale(), { dateStyle: "long" });

/**
 * "From March 12, 2016": when what was saved was made, where that is known and another day than the
 * one it was added on. Empty otherwise.
 */
export function fromLine(item: Pick<Item, "capturedAt" | "addedAt">): string {
  const made = new Date(item.capturedAt ?? "");
  if (Number.isNaN(made.getTime())) return "";
  return made.toDateString() === new Date(item.addedAt).toDateString()
    ? ""
    : `From ${longDay.format(made)}`;
}

/** The file's name, cleaned, whole up to the schema's 255 characters. */
export function fileWords(item: Pick<Item, "fileName">): string {
  return cleanName(item.fileName, 255);
}
