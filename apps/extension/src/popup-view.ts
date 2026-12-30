// What the popup shows, independent of the page: one View for each last save and connection.
// Two rows, the capture, Show in Squurl, Open Squurl and the items waiting.
import type { After, AmendProblem, Place, Places } from "./after-save.ts";
import {
  type ChosenSave,
  isPicture,
  type LastSave,
  MARK,
  type Reading,
  type Session,
} from "./last-save.ts";
import { plain } from "./plain.ts";
import type { SaveKind } from "./request.ts";
import type { Connection, FailReason } from "./state.ts";
import type { Extent } from "./whole-page.ts";

export type Action = "retry" | "copy" | "show" | "open" | "stop";

/** The tab the popup was opened over: a web page, or one Squurl cannot save (dims the rows). */
export type TabKind = "web" | "other";

export interface View {
  /** The header's status, with a filled dot (`on`) or a hollow one; none while unknown. */
  status: { text: string; on: boolean } | undefined;
  /** Empty when the state has no title (idle, a browser's own page). */
  title: string;
  lines: string[];
  steps: string[];
  /** "Save This Page", its switch, "Choose Pictures…" and the two captures: shown, dimmed, or absent (not
   * connected). */
  rows: "on" | "off" | undefined;
  row: { name: string; detail: string; thumb?: string | undefined } | undefined;
  /** Where the save went, in place of the title, and its note. */
  after?: AfterView;
  /** How much of a whole page is read, from 0 to 1. */
  progress?: number;
  actions: Action[];
  foot: string;
}

export interface AfterView {
  /** The save it is of. */
  id: string;
  /** The title: it ends in the name of the place. */
  words: string;
  /** The collection the save put it in; null: where it was, or the Inbox. */
  place: string | null;
  /** Squurl can be asked for something else. */
  open: boolean;
  /** The first is null, with the name of where it is without the save's collection. */
  choices: { id: string | null; name: string }[];
  /** The note as Squurl has it; absent where there is none to write. */
  note?: string;
  said?: { of: "note" | "place"; problem?: string };
}

const INBOX = "Inbox";

export const AMEND_LINES: Record<AmendProblem, string> = {
  old: "Update Squurl to use this.",
  closed: "Squurl is closed, so nothing changed.",
  changed: "This was changed in Squurl since. You can go on there.",
  late: "Squurl was closed in between. You can change this there.",
  gone: "That is no longer in Squurl.",
  failed: "Squurl did not answer. Try again in a moment.",
};

/** "Posters", "Posters and Type", "Posters and 2 more"; undefined while the names are not here. */
function namesOf(ids: string[], places: Places | undefined): string | undefined {
  const known = places ? [...places.list, ...(places.unlisted ? [places.unlisted] : [])] : [];
  const names = ids.map((id) => known.find((one) => one.id === id)?.name);
  const [first, second] = names;
  if (first === undefined || (names.length === 2 && second === undefined)) return undefined;
  if (names.length === 1) return first;
  return names.length === 2 ? `${first} and ${second}` : `${first} and ${names.length - 1} more`;
}

/** Where something is that was saved before and put away since. */
const PUT_AWAY = {
  trash: ["Already in", "the Trash"],
  hidden: ["Already hidden in", "Squurl"],
} as const;

function afterView(
  { id, chosen }: LastSave,
  after: After,
  places: Places | undefined,
  open: boolean,
): AfterView {
  const { place, there, note, said } = after;
  if (after.away !== undefined) {
    const [words, name] = PUT_AWAY[after.away];
    return { id, words, place: null, open: false, choices: [{ id: null, name }] };
  }
  const isElsewhere = there === null || (there !== undefined && there.length > 0);
  const home = isElsewhere ? (namesOf(there ?? [], places) ?? "Squurl") : INBOX;
  const words =
    chosen !== undefined
      ? `Saved ${counted(after.items.length, chosen)} to`
      : there === undefined
        ? "Saved to"
        : place === undefined
          ? "Already in"
          : isElsewhere
            ? "Now also in"
            : "Now in";
  const beside = (places?.list ?? []).filter((one) => !there?.includes(one.id));
  const all: Place[] =
    place === undefined || beside.some((one) => one.id === place.id) ? beside : [place, ...beside];
  return {
    id,
    words,
    place: place?.id ?? null,
    open,
    choices: [{ id: null, name: home }, ...(open ? all : place ? [place] : [])],
    ...(open && note !== undefined && { note }),
    ...(said && {
      said: { of: said.of, ...(said.problem && { problem: AMEND_LINES[said.problem] }) },
    }),
  };
}

export const REASON_LINES = {
  site: "The site did not send it. It may need you to be signed in, or it may have moved.",
  address: "This address cannot be saved.",
  waiting: "Too many items are waiting. Open Squurl so it can add them.",
  time: "Squurl did not answer in time.",
  updateApp: "Update Squurl to use this.",
  updateExtension: "Update the Squurl extension to keep saving.",
  captureRefused: "The browser did not allow a picture of this page.",
  captureTooLarge: "This page is too large to capture.",
  pageLeft: "The tab showed something else before the end of the page. Nothing was saved.",
  pageMoved: "The page kept moving. Nothing was saved.",
  streams:
    "It only streams, so there is no file to save. Record it with ⌘⇧5 into a watched folder, and Squurl adds it.",
  fileTooLarge: "It is over 64 MB, more than Squurl fetches. Download it and drag it into Squurl.",
} as const;

/**
 * Every failure the extension tells apart, and what the popup says about it: one of the board's
 * reason lines, or "connect" for the three steps. A failure the board has no line for shows its
 * most general line, "time" (marked GENERAL).
 */
export const REASONS: Record<FailReason, keyof typeof REASON_LINES | "connect"> = {
  not_installed: "connect",
  not_paired: "connect",
  revoked: "connect",
  refused: "connect", // paused, denied or agent access off: turning the browser on is the fix
  spool_full: "waiting",
  unsupported_url: "address",
  url_too_long: "address",
  not_fetchable: "site",
  fetch_failed: "site",
  timeout: "time",
  app_not_running: "time", // GENERAL: the app quit while it was saving
  bad_reply: "time", // GENERAL: an answer that could not be read
  app_too_old: "updateApp", // the app lacks the command (UNKNOWN_COMMAND)
  extension_too_old: "updateExtension", // the app serves only newer extensions
  capture_refused: "captureRefused", // the browser gave no picture of the tab
  capture_too_large: "captureTooLarge", // over the contract's limit, even as JPEG
  page_left: "pageLeft",
  page_moved: "pageMoved",
  streams: "streams",
  not_media: "site",
  file_too_large: "fileTooLarge",
  unknown: "time", // GENERAL: any other error from Squurl
};

const STATUS: Record<Connection, View["status"]> = {
  connected: { text: "Connected", on: true },
  closed: { text: "Squurl is closed", on: false },
  away: { text: "The library is away", on: false },
  not_connected: { text: "Not connected", on: false },
  unknown: undefined,
};

const FOOT = "To save one image, video or link, right-click it.";
const idle = (places: Places | undefined) =>
  `Items go to ${namesOf(places?.to ? [places.to] : [], places) ?? "your Inbox"} in Squurl, on this Mac.`;
const OWN_PAGE = "This is one of the browser’s own pages. Squurl cannot save it.";
/** What the row says a save is of. */
const DETAIL: Record<SaveKind, string> = {
  image: "image",
  video: "video",
  link: "link",
  page: "page",
  capture: "picture of the page",
  whole: "picture of the whole page",
  pictures: "pictures",
};
const NAME_MAX = 44;
const DETAIL_MAX = 40;

/** Shortens text in the middle to at most `max` characters (whole graphemes), with "…". */
export function shortenMiddle(text: string, max: number): string {
  const parts = Array.from(new Intl.Segmenter().segment(text), (s) => s.segment);
  if (parts.length <= max) return text;
  const head = Math.ceil((max - 1) / 2);
  const tail = max - 1 - head;
  return `${parts.slice(0, head).join("")}…${parts.slice(parts.length - tail).join("")}`;
}

function row(last: LastSave): View["row"] {
  const site = plain(last.site);
  const name = plain(last.name) || site;
  const what =
    last.chosen === undefined ? DETAIL[last.kind] : counted(last.chosen.marks.length, last.chosen);
  const detail = site === "" ? what : `${shortenMiddle(site, DETAIL_MAX)} · ${what}`;
  const shown = { name: shortenMiddle(name, NAME_MAX), detail };
  return (isPicture(last.kind) || last.kind === "page") && last.thumb !== undefined
    ? { ...shown, thumb: last.thumb }
    : shown;
}

function connect(status: View["status"]): View {
  return {
    status,
    title: "Connect to Squurl",
    lines: ["Squurl needs to let this browser save to it."],
    steps: ["Open Squurl.", "Choose Settings, then Browser.", "Turn on this browser."],
    rows: undefined,
    row: undefined,
    actions: [],
    foot: "No Squurl on this Mac? It is free at squurl.com.",
  };
}

function base(status: View["status"], title: string, lines: string[]): View {
  return { status, title, lines, steps: [], rows: "on", row: undefined, actions: [], foot: FOOT };
}

/** "1 picture", "12 pictures", "3 videos" or, where both were chosen, "4 items". */
export function counted(count: number, { what }: Pick<ChosenSave, "what">): string {
  return count === 1 ? `1 ${what}` : `${count} ${what}s`;
}

/** The same lines for more than one, where they differ. */
const PLURAL: Partial<Record<keyof typeof REASON_LINES, string>> = {
  site: "The site did not send them. They may need you to be signed in, or they may have moved.",
  address: "These addresses cannot be saved.",
  fileTooLarge:
    "They are over 64 MB, more than Squurl fetches. Download them and drag them into Squurl.",
};

/** What became of the pictures of a page that were saved together. */
function picturesView(
  status: View["status"],
  last: LastSave,
  chosen: ChosenSave,
  open: Action[],
  queued: string,
  after: AfterView | undefined,
): View {
  const of = chosen.marks.length;
  const count = (mark: string) => chosen.marks.split(mark).length - 1;
  const [there, waits, failed] = [count(MARK.there), count(MARK.queued), count(MARK.failed)];
  const kept = count(MARK.saved) + there + waits;
  const all = counted(of, chosen);
  const view = (title: string, lines: string[]) => ({
    ...base(status, title, lines),
    row: row(last),
  });
  if (last.phase === "saving") {
    return {
      ...view(`Saving ${all}`, [
        "You can keep browsing; the icon shows a check when everything is in.",
      ]),
      progress: (of - count(MARK.waiting)) / of,
      actions: ["stop"],
    };
  }
  const line = lineOf(last);
  const why = (failed > 1 ? PLURAL[line] : undefined) ?? REASON_LINES[line];
  const retry: Action[] = chosen.again.length > 0 ? ["retry"] : [];
  if (kept === 0) {
    return failed === 0
      ? view("Nothing was saved", ["Stopped before the first one."])
      : {
          ...view(`Could not save ${of === 1 ? `this ${chosen.what}` : `these ${all}`}`, [why]),
          actions: retry,
        };
  }
  const lines: string[] = [];
  if (waits > 0) lines.push(queued);
  if (there > 0) {
    const some =
      there === kept
        ? kept === 1
          ? "It was"
          : "They were"
        : there === 1
          ? "1 of them was"
          : `${there} of them were`;
    lines.push(`${some} in Squurl already.`);
  }
  if (failed > 0) lines.push(`${failed} could not be saved. ${why}`);
  if (chosen.stopped) lines.push("Stopped before the rest.");
  const title = waits > 0 ? "Saved for later" : `Saved ${kept < of ? `${kept} of ${all}` : all}`;
  return { ...view(title, lines), ...(after && { after }), actions: [...open, ...retry] };
}

/** Why one of several pictures failed, for that picture alone. */
export function whyFailed(reason: FailReason): string {
  const line = REASONS[reason] ?? "time";
  return line === "connect" ? "Turn on this browser in Squurl’s Settings." : REASON_LINES[line];
}

/**
 * What became of the pictures that were sent, for the wall's own bar: each number counts others, so
 * that together they are all that were chosen. Why one failed is said of that picture.
 */
export function tally(marks: string, place = "your Inbox"): string {
  const count = (mark: string) => marks.split(mark).length - 1;
  const were = (n: number) => (n === 1 ? "was" : "were");
  const [there, failed, unsent] = [count(MARK.there), count(MARK.failed), count(MARK.waiting)];
  const said = (parts: [number, string][]) => {
    const some = parts.filter(([n]) => n > 0).map(([n, words]) => `${n} ${words}`);
    return some.length === 0 ? [] : [`${some.join(", ")}.`];
  };
  return [
    ...said([
      [count(MARK.saved), `saved to ${place}`],
      [count(MARK.queued), "saved for later"],
      [there, `${were(there)} in Squurl already`],
    ]),
    ...said([
      [failed, "could not be saved"],
      [unsent, `${were(unsent)} not sent`],
    ]),
  ].join(" ");
}

/** The line for why a save failed; the three steps are shown elsewhere. */
function lineOf(last: LastSave): keyof typeof REASON_LINES {
  const reason = REASONS[last.reason ?? "unknown"] ?? "time";
  return reason === "connect" ? "time" : reason;
}

function noun(kind: Exclude<SaveKind, "capture" | "whole">): string {
  return `this ${kind}`;
}

/** "1 item waiting", "3 items waiting". */
export function waitingTitle(count: number): string {
  return count === 1 ? "1 item waiting" : `${count} items waiting`;
}

/** What a picture of a whole page leaves out; nothing where it holds all of it. */
function heldBy({ screens, only, wide }: Extent = {}): string[] {
  if (only === "window") {
    return ["This page does not scroll as one. The picture holds what the tab shows."];
  }
  const lines: string[] = [];
  if (only === "part") lines.push("The picture holds the part of the page that scrolls.");
  if (screens !== undefined) {
    const first = screens === 1 ? "screen" : `${screens} screens`;
    lines.push(`Saved the first ${first}. The page goes on.`);
  }
  if (wide) lines.push("The page is wider than the window. What is beside it was left out.");
  return lines;
}

function readingView(status: View["status"], { name, done, of, thumb }: Reading): View {
  return {
    ...base(status, "Capturing the whole page", ["The page scrolls while this runs."]),
    rows: "off",
    row: {
      name: shortenMiddle(plain(name), NAME_MAX),
      detail: done === 0 ? "" : `Screen ${done} of ${of}`,
      thumb,
    },
    progress: of === 0 ? 0 : done / of,
    actions: ["stop"],
  };
}

/** What the popup shows. `front` is the address of the tab it opened over, where that is known. */
export function viewFor({
  last,
  connection = "unknown",
  waiting = 0,
  tab = "web",
  front,
  reading,
  places,
}: Session & { tab?: TabKind | undefined; front?: string | undefined }): View {
  const status = STATUS[connection];
  if (reading !== undefined) return readingView(status, reading);
  if (connection === "not_connected") return connect(status);
  const away = connection === "away";
  const closed = connection === "closed" || away;
  const reachable = connection === "connected" || closed;
  if (tab === "other") return { ...base(status, "", [OWN_PAGE]), rows: "off" };
  // While Squurl is closed with nothing saved this session, the items waiting for it are counted.
  // A save just queued keeps its own result, "Saved for later", with Open Squurl.
  if (closed && waiting > 0 && last === undefined) {
    return {
      ...base(status, waitingTitle(waiting), [
        away
          ? "Squurl’s library is away. They arrive when it is back."
          : "Squurl is closed. They arrive when it opens.",
      ]),
      actions: ["open"],
    };
  }
  if (last === undefined) return base(status, "", [idle(places)]);
  // Show in Squurl needs the item the app saved; while Squurl is closed it can only be opened.
  const done: Action[] = closed ? ["open"] : last.item !== undefined ? ["show"] : [];
  const held = last.kind === "whole" ? heldBy(last.extent) : [];
  // Kept also when Squurl is open, with no library or with no time to answer.
  const queued = (one: "this" | "these") =>
    away
      ? `Squurl’s library is away. It will add ${one} when the library is back.`
      : connection === "connected"
        ? `Squurl is open. It adds ${one} by itself.`
        : `Squurl is closed. It will add ${one} the next time it opens.`;
  const after = last.after && afterView(last, last.after, places, connection === "connected");
  if (last.chosen !== undefined) {
    const lost = last.phase === "failed" && REASONS[last.reason ?? "unknown"] === "connect";
    if (lost && !reachable) return connect(STATUS.not_connected);
    return picturesView(
      status,
      last,
      last.chosen,
      last.phase === "queued" ? ["open"] : done,
      queued(last.chosen.marks.length === 1 ? "this" : "these"),
      after,
    );
  }
  switch (last.phase) {
    case "saving":
      return {
        ...base(
          status,
          "Still saving…",
          isPicture(last.kind)
            ? []
            : [
                `Squurl is still fetching ${noun(last.kind)}. You can keep browsing; the icon shows a check when it is in.`,
              ],
        ),
        row: row(last),
      };
    case "saved":
      return {
        ...base(status, isPicture(last.kind) ? "Captured" : "Saved", held),
        ...(after && { after }),
        row: row(last),
        actions: done,
      };
    case "queued":
      return {
        ...base(status, "Saved for later", [queued("this"), ...held]),
        row: row(last),
        actions: ["open"],
      };
    case "failed": {
      const reason = REASONS[last.reason ?? "unknown"] ?? "time";
      // Not connected when it failed; once the browser is connected, Try again is the way on.
      if (reason === "connect" && !reachable) return connect(STATUS.not_connected);
      // A picture is taken of the tab in front, which may be another page by now.
      const elsewhere =
        isPicture(last.kind) && front !== undefined && front !== last.retry.info.pageUrl;
      const actions: Action[] = elsewhere ? [] : ["retry"];
      if (last.address !== "") actions.push("copy");
      return {
        ...base(
          status,
          isPicture(last.kind)
            ? `Could not capture ${elsewhere ? "the" : "this"} page`
            : `Could not save ${noun(last.kind)}`,
          [REASON_LINES[lineOf(last)]],
        ),
        row: row(last),
        actions: last.reason === "streams" ? [] : actions,
      };
    }
  }
}
