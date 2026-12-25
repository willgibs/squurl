// What a person reads as they bring in folders: the panel that asks, and the line at the window's
// foot. Kept apart from both, so the words are tested without a window. A folder is only ever its
// name here, and a name is text from outside.

import { MOVE_FILES_MAX, MOVE_WHOLE_MAX } from "@squurl/api/limits";
import type { Move, MoveFound, MoveLeftOut } from "@squurl/api/types";
import { byteWords } from "../shell/details.ts";
import { cleanName } from "../shell/labels.ts";
import { plural } from "../shell/messages.ts";

/** A name is cut at the last word that ends before this: a long one says who it is in its first. */
const NAME_MAX = 44;
const n = (count: number): string => count.toLocaleString("en-US");

/** "a", "a and b", "a, b and c". */
const listed = (parts: readonly string[]): string =>
  parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

const quoted = (name: string): string => {
  const whole = cleanName(name, 255) || "Folder";
  if (whole.length <= NAME_MAX) return `“${whole}”`;
  const word = whole.lastIndexOf(" ", NAME_MAX);
  // One long word is cut where it must be.
  const cut = word > NAME_MAX / 3 ? whole.slice(0, word) : cleanName(name, NAME_MAX - 1);
  return `“${cut.replace(/[\s,;:.…–-]+$/u, "")}…”`;
};

/** The folders given, as a sentence names them: one or two by name, more by their number. */
export const folderWords = ({ names, given }: Pick<Move, "names" | "given">): string =>
  given > 2 ? `${n(given)} folders` : listed(names.map(quoted));

const totalOf = (found: MoveFound): number => found.images + found.videos + found.pdfs;

/** "2,418 pictures and videos": the kinds that are there, under one count. */
export function savesWords(count: number, found: MoveFound): string {
  const kinds = [
    found.images > 0 && "picture",
    found.videos > 0 && "video",
    found.pdfs > 0 && "PDF",
  ].filter((kind) => kind !== false);
  if (count === 1) return `1 ${kinds.length === 1 ? kinds[0] : "file"}`;
  return `${n(count)} ${listed((kinds.length ? kinds : ["picture"]).map((kind) => `${kind}s`))}`;
}

/** What stays out, and why, in one sentence; empty when nothing does. */
export function leftOutWords(left: MoveLeftOut): string {
  const parts = [
    left.other > 0 && `${n(left.other)} other ${left.other === 1 ? "file" : "files"}`,
    left.cloud > 0 && `${n(left.cloud)} that ${left.cloud === 1 ? "is" : "are"} only in iCloud`,
    left.cloudFolders > 0 &&
      `${plural(left.cloudFolders, "folder")} that ${left.cloudFolders === 1 ? "is" : "are"} only in iCloud`,
    left.packages > 0 && plural(left.packages, "app or photo library", "apps or photo libraries"),
    left.links > 0 && plural(left.links, "link"),
    left.unreadable > 0 && `${n(left.unreadable)} that could not be read`,
  ].filter((part) => part !== false);
  return parts.length > 0 ? `Left out: ${listed(parts)}.` : "";
}

/** Where it goes, in the panel's second sentence. */
export interface Into {
  name: string;
  /** It lies in another collection itself, so nothing nests in it. */
  nested: boolean;
}

export interface PanelWords {
  title: string;
  /** In ink: what comes in. */
  lead?: string;
  text: string;
  /** What stays out. */
  leftOut?: string;
  /** Another one is still coming in, or going. */
  waits?: string;
  /** It can be brought in; else there is nothing to answer but OK. */
  can: boolean;
  /** Another folder would do: the panel offers to choose one. */
  another?: boolean;
}

/** What the panel says of folders that are counted. */
export function panelWords(move: Move, into?: Into, running?: Move): PanelWords {
  const { found, leftOut, room, blocked } = move;
  const name = folderWords(move);
  const left = leftOutWords(leftOut);
  if (blocked === "nothing_found") {
    const away = leftOut.cloud + leftOut.cloudFolders > 0;
    return {
      title: `Nothing to bring in from ${name}`,
      text: away
        ? `Everything in ${move.given > 1 ? "them" : "it"} is only in iCloud. Choose Download Now in Finder, then bring it in.`
        : leftOut.unreadable > 0 && leftOut.other === 0
          ? "macOS did not let Squurl look inside. System Settings › Privacy & Security › Files and Folders says which folders it may see."
          : `${move.given > 1 ? "They hold" : "It holds"} no pictures, videos or PDFs.`,
      can: false,
    };
  }
  if (blocked === "too_many_files") {
    return {
      title: `${name} ${move.given > 1 ? "hold" : "holds"} too many files`,
      text: `At most ${n(MOVE_FILES_MAX)} come in at once. Bring in the folders inside, one after another.`,
      can: false,
      another: true,
    };
  }
  if (blocked === "no_room") {
    return {
      title: `Not enough room for ${name}`,
      text: room
        ? `This needs ${byteWords(room.needed)} on the library’s disk, and ${byteWords(room.free)} is free.`
        : "The library’s disk is full.",
      can: false,
    };
  }
  const total = totalOf(found);
  const inFolders = found.folders > 1 ? ` in ${n(found.folders)} folders` : "";
  const becomes =
    found.folders > 1 ? "The folders become collections" : "The folder becomes a collection";
  const where = !into
    ? `${becomes}.`
    : into.nested
      ? `Everything goes into ${quoted(into.name)}.`
      : `${becomes} in ${quoted(into.name)}.`;
  return {
    title: `Bring in ${name}?`,
    lead: `${savesWords(total, found)}${inFolders}, ${byteWords(found.bytes)}.`,
    text: `${where} ${total === 1 ? "The file is copied, and stays where it is." : "The files are copied, and stay where they are."}`,
    ...(left ? { leftOut: left } : {}),
    ...(running
      ? {
          waits: `${folderWords(running)} ${running.given > 1 ? "are" : "is"} ${running.state === "taking_back" ? "being undone" : "still coming in"}. This follows.`,
        }
      : {}),
    can: true,
  };
}

/** What the panel says when the core would not even count, by the refusal's `details.reason`. */
export function refusedWords(reason: unknown): PanelWords | null {
  switch (reason) {
    case "home_folder":
      return {
        title: "Choose a folder inside your home folder",
        text: "The home folder holds everything of yours on this Mac. Pictures, Desktop or a folder of your own can come in.",
        can: false,
        another: true,
      };
    case "disk_root":
      return {
        title: "Choose a folder, not the whole disk",
        text: "A disk holds macOS and every app as well. A folder on it can come in.",
        can: false,
        another: true,
      };
    case "inside_library":
      return {
        title: "This folder is Squurl’s own",
        text: "What is in it is in the library already.",
        can: false,
      };
    default:
      return null;
  }
}

// ---------------------------------------------------------------- the line

/** What the line shows of a move. */
export type Showing =
  | { is: "looking" | "moving" | "ended" | "cut_short" | "taking_back" | "taken_back"; move: Move }
  /** Its undo could not go on, for a full disk say: some of it is gone, and the rest is there. */
  | { is: "partly_back"; move: Move }
  /** Nine in ten have their colors: the line comes back once to say so. */
  | { is: "colors"; move: Move }
  /** It was not taken back: this stands in the way. */
  | { is: "stays"; move: Move; because: InTheWay | null };

/** What was changed since, and so keeps a move from being taken back. */
export interface InTheWay {
  readonly kind: "item" | "collection" | "board";
  readonly id: string;
  /** Empty when it could not be asked for. */
  readonly name: string;
}

export type LineAct = "cancel" | "stop" | "goOn" | "byColor" | "undo" | "show" | "close";

export interface LineWords {
  title: string;
  /** Beside the title, in figures that change: how far it is. */
  count?: string;
  /** The widest `count` can get, so the line keeps its width while it runs. */
  widest?: string;
  /** From 0 to 1, for the ring. */
  part?: number;
  /** Two groups that can be seen by name. */
  there?: string;
  failed?: string;
  /** Last, in passing. */
  note?: string;
  acts: LineAct[];
  /** What is read aloud as the line comes to this state: never the numbers on the way. */
  said: string;
  /** It goes by itself; else it stays until it is answered. */
  passing: boolean;
}

/** Fewer pictures than this in their colors are no sight worth going to. */
export const COLORS_FROM = 20;

/** How the pictures' colors stand as the end is said. */
export type Colors = "none" | "reading" | "ready";

export function lineWords(showing: Showing, colors: Colors = "none"): LineWords {
  const { move } = showing;
  const { progress: p, found } = move;
  const name = folderWords(move);
  const of = (done: number, total: number) => `${n(done)} of ${n(total)}`;
  switch (showing.is) {
    case "looking": {
      const so = totalOf(found);
      return {
        title: `Looking through ${name}`,
        ...(so > 0 ? { count: `${n(so)} so far`, widest: `${n(Math.max(so, 1000))} so far` } : {}),
        acts: ["cancel"],
        said: `Looking through ${name}`,
        passing: false,
      };
    }
    case "moving":
      return {
        title: `Bringing in ${name}`,
        count: of(p.done, p.total),
        widest: of(p.total, p.total),
        part: p.total > 0 ? p.done / p.total : 0,
        acts: ["stop"],
        said: `Bringing in ${name}`,
        passing: false,
      };
    case "cut_short": {
      const title = `${name} stopped at ${of(p.done, p.total)}`;
      return { title: `${title}.`, acts: ["goOn", "undo", "close"], said: title, passing: false };
    }
    case "taking_back": {
      const { back } = move;
      return {
        title: `Undoing ${name}`,
        // It is looked through before anything goes, and has no number until then.
        ...(back ? { count: of(back.done, back.total), widest: of(back.total, back.total) } : {}),
        part: back && back.total > 0 ? back.done / back.total : 0,
        acts: [],
        said: `Undoing ${name}`,
        passing: false,
      };
    }
    case "partly_back": {
      const { back } = move;
      const title = `Undoing ${name} stopped${back ? ` at ${of(back.done, back.total)}` : ""}.`;
      const note =
        "Squurl could not write to your library. The rest goes when you open Squurl again.";
      return {
        title,
        note,
        acts: ["goOn", "close"],
        said: `${title} ${note}`,
        passing: false,
      };
    }
    case "taken_back": {
      const stayed = move.back?.stayed ?? 0;
      const many = move.given > 1;
      const title = `${name} ${many ? "are" : "is"} out of your library again.`;
      const note = [
        stayed > 0 &&
          `${n(stayed)} ${stayed === 1 ? "was changed meanwhile and stays" : "were changed meanwhile and stay"}.`,
        `Your own ${many ? "folders were" : "folder was"} not touched.`,
      ]
        .filter(Boolean)
        .join(" ");
      return {
        title,
        note,
        acts: ["close"],
        said: [title, note].filter(Boolean).join(" "),
        passing: true,
      };
    }
    case "stays": {
      const { because } = showing;
      const what = because?.name ? quoted(because.name) : "something in it";
      const title = `${name} ${move.given > 1 ? "stay" : "stays"}: ${what} was changed since.`;
      const note = "Undo that first, or move to Trash what is not wanted.";
      return {
        title,
        note,
        acts: because ? ["show", "close"] : ["close"],
        said: `${title} ${note}`,
        passing: false,
      };
    }
    case "colors": {
      const title = `${name} can be seen by color.`;
      return { title, acts: ["byColor", "close"], said: title, passing: true };
    }
    case "ended": {
      const { title, passing } = endWords(move);
      const there =
        p.there > 0 && p.added > 0
          ? `${n(p.there)} ${p.there === 1 ? "was" : "were"} there already`
          : "";
      const failed = p.failed > 0 ? `${n(p.failed)} could not be read` : "";
      const { given, names, into } = move;
      const alone = given === 1 && found.folders === 1 && !into ? quoted(names[0] ?? "") : "";
      const note =
        p.added === 0 && p.there > 0
          ? // What there is to undo: each is filed in its folder's collection.
            `${p.there === 1 ? "It is" : "They are"} in ${alone || (p.there === 1 ? "its collection" : "their collections")} now.`
          : colors === "reading"
            ? "Reading their colors…"
            : "";
      const undo: LineAct[] = p.added + p.there > 0 ? ["undo"] : [];
      return {
        title,
        ...(there ? { there } : {}),
        ...(failed ? { failed } : {}),
        ...(note ? { note } : {}),
        acts: [...(colors === "ready" ? (["byColor"] as const) : []), ...undo, "close"],
        said: [title, there && `${there}.`, failed && `${failed}.`].filter(Boolean).join(" "),
        passing,
      };
    }
  }
}

/** Its undo began and could not come to its end: `failed` alone would be said of its coming in. */
export const partlyBack = ({ state, end, back }: Move): boolean =>
  state === "ended" && end === "failed" && back !== undefined;

/** So large that it is taken back in parts, after which only the folder itself brings it again. */
export const goesInParts = (move: Move): boolean =>
  (move.back?.total ?? 0) > MOVE_WHOLE_MAX ||
  move.progress.added + move.progress.there > MOVE_WHOLE_MAX;

/** How a move ended, in one sentence; what went wrong stays until it was read. */
function endWords(move: Move): { title: string; passing: boolean } {
  const { progress: p, found, end } = move;
  const name = folderWords(move);
  const saves = savesWords(p.added, found);
  const are = p.added === 1 ? "is" : "are";
  const here = `${saves} ${are} in your library.`;
  const came = `${n(p.done)} of ${n(p.total)} came in.`;
  switch (end) {
    case "stopped":
      return {
        title: p.added > 0 ? `Stopped. ${here}` : "Stopped before anything came in.",
        passing: true,
      };
    case "no_room":
      return { title: `The library’s disk is full. ${came}`, passing: false };
    case "folder_gone":
      return { title: `${name} is no longer there. ${came}`, passing: false };
    case "failed":
      return { title: `The library could not be written to. ${came}`, passing: false };
    default:
      if (p.added > 0) return { title: here, passing: true };
      if (p.there > 0)
        return {
          title:
            p.there === 1
              ? "It was in your library already."
              : `All ${n(p.there)} were in your library already.`,
          passing: true,
        };
      return { title: `Nothing came in from ${name}.`, passing: true };
  }
}

export const NAMES_TITLE = {
  there: "In your library already",
  failed: "Could not be read",
} as const;
export const NAMES_MORE = "Only the first 1,000 are listed.";
