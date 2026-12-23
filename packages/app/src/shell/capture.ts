// What Settings → Capture says about each watched folder and the iPhone's (round 16, R16-1).
import type { WatchedFolder } from "@squurl/api/types";
import { addedAgo } from "./messages.ts";
import { checkedWhen } from "./updateWords.ts";

const DAY = 24 * 60 * 60_000;

export const MISSING_LINE = "This folder could not be found. It was moved, renamed or deleted.";
export const DENIED_LINE =
  "Squurl is not allowed to read this folder. Allow it in System Settings, under Privacy & Security, then Files & Folders.";

/** "today at 9:12 AM" or a day, as the app writes times; null without a time to read. */
function when(iso: string | undefined, now: number, timeZone?: string): string | null {
  return checkedWhen(iso ?? null, now, timeZone);
}

/**
 * A folder's line: "Last arrived <when> · <n> added"; for the screenshot folder "Your Mac saves
 * screenshots here · last arrived <when> · <n> added"; before a first arrival only the part that
 * exists. A missing or refused folder says so instead.
 */
export function folderLine(f: WatchedFolder, now: number, timeZone?: string): string {
  if (f.state === "missing") return MISSING_LINE;
  if (f.state === "denied") return DENIED_LINE;
  const at = when(f.lastArrivedAt, now, timeZone);
  const parts = [
    ...(f.screenshots ? ["Your Mac saves screenshots here"] : []),
    ...(at ? [`last arrived ${at}`] : []),
    ...(f.added > 0 ? [`${f.added.toLocaleString("en-US")} added`] : []),
  ];
  const line = parts.join(" · ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/**
 * The iPhone's row once something arrived: "Last arrived 2 minutes ago · 14 items" (relative up
 * to a day, then as the folders write it), and where each one leaves from.
 */
export function phoneLines(
  f: WatchedFolder,
  now: number,
  timeZone?: string,
): { title: string; detail: string } {
  const at = f.lastArrivedAt ? Date.parse(f.lastArrivedAt) : Number.NaN;
  const ago = now - at;
  const shown = Number.isNaN(at)
    ? null
    : ago < DAY
      ? addedAgo(ago)
      : when(f.lastArrivedAt, now, timeZone);
  const saves = `${f.added.toLocaleString("en-US")} ${f.added === 1 ? "item" : "items"}`;
  return {
    title: shown ? `Last arrived ${shown} · ${saves}` : saves,
    detail: `Each one leaves ${f.displayPath.split("/").join(" › ")} once it is added.`,
  };
}

/** The contract's limit on ordinary folders (packages/api inbox.ts; the mock refuses a 17th). */
export const MAX_FOLDERS = 16;
/** The contract's sentence for it, the dimmed "Add Folder…"'s tip. */
export const LIMIT_TIP = `Squurl can watch at most ${MAX_FOLDERS} folders.`;
