// What a person reads after Get Picture: why a page brought none, and the line at the window's foot.
// Kept apart from both so the words are tested without a window. A site's name is text from outside.
import type { ApiError, ItemsFetchPictureResult } from "@squurl/api/types";
import type { LineWords } from "../moves/words.ts";
import { siteOf } from "../shell/address.ts";
import { plural } from "../shell/messages.ts";

/** What became of one visit; `refused` when the core did not take the question. */
export type Outcome = ItemsFetchPictureResult["picture"] | "refused";

export interface Visited {
  outcome: Outcome;
  titled: boolean;
  error?: ApiError | undefined;
}

/** A site's name in a sentence. */
const SITE_MAX = 40;

/**
 * Why a page brought no picture: a sentence for the one link, and a few words beside its name in a
 * list of several. Null when it brought one, or nothing went wrong.
 */
export function whyNone(
  { outcome, error }: Visited,
  url: string,
): { sentence: string; short: string } | null {
  const site = siteOf(url, SITE_MAX) || "This site";
  const say = (sentence: string, short: string) => ({ sentence, short });
  const { reason, status, address } = (error?.details ?? {}) as Record<string, unknown>;
  if (outcome === "none") return say("This page offers no picture.", site);
  if (outcome !== "failed" && outcome !== "unusable" && outcome !== "refused") return null;
  if (error?.code === "INTERNAL")
    return say("Squurl could not write to your library.", "Not saved");
  if (outcome === "unusable")
    return say("The page’s picture could not be used.", "Picture not usable");
  switch (reason) {
    case "unreachable":
      return say(`${site} could not be reached.`, "Not reached");
    case "timed_out":
      return say(`${site} took too long to answer.`, "Took too long");
    case "blocked_address":
      if (address === "local")
        return say(
          "This address is on this Mac or its network. Squurl gets pictures only from the web.",
          "Not on the web",
        );
      if (address === "private")
        return say(
          "Your network gives this page a private address, and Squurl visits none.",
          "Private address",
        );
      return say("This link leads to an address that Squurl does not visit.", "Not visited");
    case "http_status":
      if (status === 404 || status === 410)
        return say("This page is not there any more.", "Not there any more");
      if (status === 429)
        return say(`${site} asks Squurl to wait. Try again later.`, "Asks to wait");
      if (typeof status === "number" && status >= 500)
        return say(`${site} has a problem just now. Try again later.`, "Has a problem");
      return say(`${site} does not show this page to Squurl.`, "Not shown");
    default:
      return say("This page could not be read.", "Not readable");
  }
}

/** What a run of visits has brought so far. */
export interface Tally {
  /** How many links were asked for, and how many of them are through. */
  total: number;
  done: number;
  pictures: number;
  titles: number;
  /** Pages that offer no picture, and those that could not be read. */
  none: number;
  failed: number;
  /** Stop was pressed. */
  stopped: boolean;
  going: boolean;
  /** Its undo took it back. */
  undone?: boolean;
  /** For a run of one link: why it has no picture. */
  why?: string | undefined;
}

const n = (count: number): string => count.toLocaleString("en-US");

/** The line at the window's foot; null when there is nothing to say. */
export function runWords(t: Tally): LineWords | null {
  const one = t.total === 1;
  if (t.going) {
    const title = one ? "Getting its picture" : "Getting pictures";
    return {
      title,
      ...(one
        ? {}
        : {
            count: `${n(t.done)} of ${n(t.total)}`,
            widest: `${n(t.total)} of ${n(t.total)}`,
            part: t.done / t.total,
          }),
      acts: ["stop"],
      said: one ? title : `Getting ${plural(t.total, "picture")}`,
      passing: false,
    };
  }
  // One that was stopped has nothing to show for it, and no need of a line that says so.
  if (one && t.stopped && t.pictures + t.titles === 0) return null;
  const undo = t.pictures + t.titles > 0 ? (["undo"] as const) : [];
  const end = (title: string, passing: boolean, more: Partial<LineWords> = {}): LineWords => ({
    title,
    ...more,
    acts: [...undo, "close"],
    said: [title, more.there && `${more.there}.`, more.failed && `${more.failed}.`, more.note]
      .filter(Boolean)
      .join(" "),
    passing,
  });
  if (one) {
    if (t.pictures > 0) return end(gotWords(t.titles > 0), true);
    if (!t.why) return end("It has its picture.", true);
    return end(t.why, t.none > 0, t.titles > 0 ? { note: "Squurl took its title." } : {});
  }
  const got =
    t.pictures > 0
      ? `Got ${plural(t.pictures, "picture")}.`
      : t.titles > 0
        ? `Got no picture, only ${plural(t.titles, "title")}.`
        : t.stopped
          ? "Stopped before any picture came."
          : t.none + t.failed > 0
            ? "Got no picture."
            : "They have their pictures.";
  const title = t.stopped && t.pictures + t.titles > 0 ? `Stopped. ${got}` : got;
  return end(title, t.none + t.failed === 0, {
    ...(t.none > 0
      ? { there: `${plural(t.none, "page")} ${t.none === 1 ? "offers" : "offer"} none` }
      : {}),
    ...(t.failed > 0 ? { failed: `${n(t.failed)} could not be read` } : {}),
  });
}

/** What one visit brought, also in the toast of a link that is open. */
export const gotWords = (titled: boolean): string =>
  titled ? "Got the picture and a title." : "Got the picture.";

export const LIST_TITLE = { there: "Offer no picture", failed: "Could not be read" } as const;
