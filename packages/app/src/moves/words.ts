// What a person reads as they bring in folders, a library of the app Eagle, or a collection saved as a
// file: the panel that asks, and the line at the window's foot. Kept apart from both, so the words are tested without a window.
// A folder is only ever its name here, and a name is text from outside.

import { MOVE_FILES_MAX, MOVE_WHOLE_MAX } from "@squurl/api/limits";
import type { Move, MoveFound, MoveLeftOut, MoveNoPlace } from "@squurl/api/types";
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
const isEagle = (move: Pick<Move, "from">): boolean => move.from === "eagle";
/** A collection saved as a file: it holds items of every kind, and is no folder. */
const isFile = (move: Pick<Move, "from">): boolean => move.from === "collection";
/** The kinds that came in, under one count; those of a file have links and notes among them. */
const cameWords = (count: number, move: Move): string =>
  isFile(move) ? plural(count, "item") : savesWords(count, move.found);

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
  const { trashed = 0, locked = 0 } = left;
  const parts = [
    trashed > 0 && `${n(trashed)} in Eagle’s trash`,
    locked > 0 && `${n(locked)} in ${locked === 1 ? "a locked folder" : "locked folders"}`,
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

/** What Squurl has no place for, in one sentence; empty when there is none of it. */
function staysWords({ stars, smartFolders, comments }: MoveNoPlace): string {
  const parts = [
    stars > 0 && "stars",
    smartFolders > 0 && "smart folders",
    comments > 0 && "comments on parts of a picture",
  ].filter((part) => part !== false);
  const all = listed(parts);
  return all && `${all[0]?.toUpperCase()}${all.slice(1)} stay in Eagle.`;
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
  /** What Squurl has no place for, and the same once the stars are kept as tags. */
  stays?: { plain: string; withStars: string };
  /** The box that keeps the stars as tags; absent when there are none. */
  stars?: string;
  /** Another one is still coming in, or going. */
  waits?: string;
  /** It can be brought in; else there is nothing to answer but OK. */
  can: boolean;
  /** Another folder would do: the panel offers to choose one. */
  another?: boolean;
  /** A newer Squurl could: the panel offers to look for one. */
  newer?: boolean;
}

/** What the panel says of folders that are counted. */
export function panelWords(move: Move, into?: Into, running?: Move): PanelWords {
  const { found, leftOut, room, blocked } = move;
  const name = folderWords(move);
  const left = leftOutWords(leftOut);
  if (blocked === "library_unreadable") {
    return {
      title: `${name} could not be read`,
      text:
        leftOut.cloud > 0
          ? "Its list of folders is only in iCloud. Choose Download Now in Finder, then bring it in again."
          : "Its list of folders is damaged, or has not finished syncing. Open it in Eagle once, then bring it in again.",
      can: false,
    };
  }
  if (blocked === "nothing_found" && isEagle(move) && left) {
    return {
      title: `Nothing to bring in from ${name}`,
      text: `Nothing in it can come in.${leftOut.cloud > 0 ? " For what is only in iCloud, choose Download Now in Finder, then bring it in again." : ""}`,
      leftOut: left,
      can: false,
    };
  }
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
  if (blocked === "too_many_files" && isEagle(move)) {
    return {
      title: `${name} holds too many files`,
      text: `At most ${n(MOVE_FILES_MAX)} come in at once. Smaller Eagle libraries can come in one after another.`,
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
  const waits = running && {
    waits: `${folderWords(running)} ${running.given > 1 ? "are" : "is"} ${running.state === "taking_back" ? "being undone" : "still coming in"}. This follows.`,
  };
  // Not always the number of folders: one that only holds others is a collection as well. Two numbers
  // that differ read like a miscount, so then only what comes of it is counted.
  const { collections = found.folders } = found;
  const alike = collections === found.folders || into?.nested;
  const inFolders = found.folders > 1 && alike ? ` in ${n(found.folders)} folders` : "";
  const becomes =
    collections > 1
      ? `The folders become ${n(collections)} collections`
      : "The folder becomes a collection";
  // More than what has to be free: the copies share their room with the files (`MoveRoom.needed`).
  const copies =
    room && room.needed < found.bytes ? " On this disk the copies take no extra room." : "";
  const where = !into
    ? `${becomes}.`
    : into.nested
      ? `Everything goes into ${quoted(into.name)}.`
      : `${becomes} in ${quoted(into.name)}.`;
  if (isEagle(move)) {
    const { tagged = 0, noted = 0 } = found;
    const its = total === 1 ? "its" : "their";
    const words = listed(
      [tagged > 0 && "tags", noted > 0 && (total === 1 ? "note" : "notes")].filter(
        (part) => part !== false,
      ),
    );
    const noPlace = move.noPlace ?? { stars: 0, comments: 0, smartFolders: 0 };
    const stays = staysWords(noPlace);
    // What is in no folder there goes into a collection with the library's name.
    const own = `${total === 1 ? "It goes" : "They go"} into a collection called ${name}`;
    const goes =
      found.folders > 0 || into?.nested
        ? where
        : `${own}${into ? ` in ${quoted(into.name)}` : ""}.`;
    return {
      title: `Bring in the Eagle library ${name}?`,
      lead: `${savesWords(total, found)}${inFolders}${words ? `, with ${its} ${words}` : ""}, ${byteWords(found.bytes)}.`,
      text: `${goes} ${total === 1 ? "The file is" : "The files are"} copied, and your Eagle library stays as it is.${copies}`,
      ...(left ? { leftOut: left } : {}),
      ...(stays
        ? { stays: { plain: stays, withStars: staysWords({ ...noPlace, stars: 0 }) } }
        : {}),
      ...(noPlace.stars > 0 ? { stars: "Keep stars as tags, such as “5 stars”" } : {}),
      ...waits,
      can: true,
    };
  }
  return {
    title: `Bring in ${name}?`,
    lead: `${savesWords(total, found)}${inFolders}, ${byteWords(found.bytes)}.`,
    text: `${where} ${total === 1 ? "The file is copied, and stays where it is." : "The files are copied, and stay where they are."}${copies}`,
    ...(left ? { leftOut: left } : {}),
    ...waits,
    can: true,
  };
}

/** What the panel says when the core would not even count `paths`, by the refusal's `details.reason`. */
export function refusedWords(reason: unknown, paths: readonly string[] = []): PanelWords | null {
  switch (reason) {
    case "one_library": {
      const libraries = paths.flatMap((path) => /([^/]+)\.library\/*$/i.exec(path)?.[1] ?? []);
      const [name] = libraries;
      return {
        title:
          name === undefined || libraries.length > 1
            ? "Bring in one Eagle library at a time"
            : `Bring in ${quoted(name)} by itself`,
        text: "An Eagle library comes in alone, so that its folders stay its own.",
        can: false,
      };
    }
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
  // What was hidden in Eagle since it was counted is counted no more.
  const hidden = isEagle(move) ? Math.max(0, totalOf(found) - p.total) : 0;
  switch (showing.is) {
    case "looking": {
      const so = totalOf(found);
      const title = `${isFile(move) ? "Opening" : "Looking through"} ${name}`;
      return {
        title,
        ...(so > 0 ? { count: `${n(so)} so far`, widest: `${n(Math.max(so, 1000))} so far` } : {}),
        acts: ["cancel"],
        said: title,
        passing: false,
      };
    }
    case "moving": {
      const title = `${isFile(move) ? "Adding" : "Bringing in"} ${name}`;
      return {
        title,
        count: of(p.done, p.total),
        widest: of(p.total + hidden, p.total + hidden),
        part: p.total > 0 ? p.done / p.total : 0,
        acts: ["stop"],
        said: title,
        passing: false,
      };
    }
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
        isEagle(move)
          ? "Your Eagle library was not touched."
          : isFile(move)
            ? "The file was not touched."
            : `Your own ${many ? "folders were" : "folder was"} not touched.`,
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
      // The one collection that has the name of what was given.
      const isOne = found.folders === (isEagle(move) ? 0 : 1);
      const alone = given === 1 && isOne && !into ? quoted(names[0] ?? "") : "";
      const { restored = 0 } = p;
      const note = [
        restored > 0 && `${n(restored)} came back from the Trash.`,
        hidden > 0 &&
          move.end === "done" &&
          `${n(hidden)} ${hidden === 1 ? "was" : "were"} hidden in Eagle meanwhile.`,
        p.added === 0 && p.there > 0
          ? // What there is to undo: each is filed in its folder's collection.
            `${p.there === 1 ? "It is" : "They are"} in ${alone || (p.there === 1 ? "its collection" : "their collections")} now.`
          : colors === "reading" && "Reading their colors…",
      ]
        .filter(Boolean)
        .join(" ");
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
  const { progress: p, end } = move;
  const name = folderWords(move);
  const saves = cameWords(p.added, move);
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
      // An Eagle library is gone as well when its list of folders cannot be read any more.
      return {
        title: `${name} ${isEagle(move) ? "can no longer be read" : isFile(move) ? "is no longer there, or is another file by now" : "is no longer there"}. ${came}`,
        passing: false,
      };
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
