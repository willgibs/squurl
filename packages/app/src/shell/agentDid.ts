// What agent apps did, in words, for what opens after the first screen: the agents popover, and the
// line in a collection one of them added to. How an app is named and what it is doing now is in
// messages.ts, which the toolbar reads.
import { ACTIVITY_KEEP_DAYS } from "@squurl/api/limits";
import { undoRefusal } from "@squurl/data";
import { changeWords, cleanUntrustedText } from "@squurl/ui";
import { agentName, plural } from "./messages.ts";

/** How long ago, as "Recent activity" says it (w6): "now", then whole minutes. */
export function agentAgo(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  return min < 1 ? "now" : `${min.toLocaleString("en-US")} min ago`;
}

/** How long ago, inside a sentence: "just now", "1 minute ago", whole minutes, then hours. */
export function addedAgo(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return "just now";
  if (min === 1) return "1 minute ago";
  if (min < 60) return `${min.toLocaleString("en-US")} minutes ago`;
  const hours = Math.floor(min / 60);
  return hours === 1 ? "1 hour ago" : `${hours.toLocaleString("en-US")} hours ago`;
}

/** The line inside a collection an app added to (w9). */
export const collectionAdded = (name: string, items: number, ago: string): string =>
  `${agentName(name)} added ${plural(items, "item")} here ${ago}.`;

/** The same line while the "From" chip shows this session (round 14, w11): what it holds. */
export const collectionAddedThese = (name: string, items: number, ago: string): string =>
  items === 1
    ? `${agentName(name)} added this item ${ago}.`
    : `${agentName(name)} added these ${items} items ${ago}.`;

/** The popover's foot (w6): shown because the contract keeps activity this long. */
export const ACTIVITY_KEPT = `Kept on this Mac for ${ACTIVITY_KEEP_DAYS} days`;

type Said = {
  command: string;
  summary?: string | undefined;
  /** A row of reads (a flag) or a history change that is one (its counts). */
  read?: boolean | { calls: number; items: number } | undefined;
};
/**
 * A row's words in "Recent activity": the words the Agents page's feed shows for the same activity (its
 * `changeWords`, with the history's summary once read), else those of the event itself. A read
 * with no sentence has no words, never "Changed your library".
 */
export const agentRowWords = (row: Said, change?: Said): string => {
  const said = change ?? row;
  return changeWords({
    command: said.command,
    summary: said.summary,
    read: said.read ? { calls: 1, items: 0 } : undefined,
  });
};

/** Why what an agent app did could not be taken back, said once. */
export function undoRefused(error: unknown): string {
  const own = error && typeof error === "object" && "message" in error ? error.message : error;
  return `Could not undo. ${undoRefusal(error) ?? cleanUntrustedText(String(own), 200)}`.trim();
}
