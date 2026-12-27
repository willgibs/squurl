// Where the library is, as the app-level service keeps it (packages/api README "Where the library
// is"). The mock has no file system and no disks: a story or a test tells it which there are, takes
// one away and brings it back.
import type { ParamsOf, ResultOf } from "@squurl/api/commands";
import type { EarlierID, EarlierLibrary, LibraryPlace, PlaceDisk } from "@squurl/api/types";
import type { MockLibrary } from "./library.ts";
import { MockError } from "./store.ts";

/** A disk of the mock's Mac. */
export interface MockDisk {
  name: string;
  /** Where it is mounted; "/" for the Mac's own. */
  at: string;
}

export const MOCK_DISKS: readonly MockDisk[] = [
  { name: "Macintosh HD", at: "/" },
  { name: "T7", at: "/Volumes/T7" },
];

const PACKAGE = ".squurllibrary";
const nameOf = (path: string): string => path.split("/").filter(Boolean).at(-1) ?? "/";

export class MockPlace {
  /** The disks there are, connected or not. */
  disks: MockDisk[] = MOCK_DISKS.map((disk) => ({ ...disk }));
  /** Paths where a library lies that place.open can open, beside the one that is open. */
  libraries = new Set<string>();
  /** What a story has it know of one of them, or of the one that is open: the mock looks at no file. */
  readonly known = new Map<string, { changedAt?: string; copy?: boolean }>();
  /** What a person is told of one that does not open, by its path. */
  readonly refusals = new Map<string, string>();
  /** It is there and did not open: what a person is told. */
  private failure: string | undefined;
  private readonly away = new Set<string>();
  /** Where the library is, when it is not where `library.storage` has it from the start. */
  private at: string | undefined;
  /** Those that were left for another, the last first, and whether each is not where it was. */
  private earlier: { id: EarlierID; path: string; lost: boolean }[] = [];
  /** Libraries that are damaged, by their path. */
  readonly damaged = new Set<string>();
  /** The one of them that was chosen last, whose copies the app offers. */
  damagedChoice: string | undefined;
  /** The library itself went, though its disk is there. */
  private lost: LibraryPlace["found"];

  constructor(private readonly lib: MockLibrary) {}

  get path(): string {
    return this.at ?? this.lib.libraryPath;
  }

  /** The library lies at `path`, as a story has it from the start; `disk` names one that is new. */
  put(path: string, disk?: MockDisk): void {
    if (disk) this.disks.push(disk);
    this.at = path;
    this.tell();
  }

  /** A library that was left for another, as a story has it from the start. */
  leave(path: string): void {
    this.earlier.push({ id: this.lib.makeId<EarlierID>("ear"), path, lost: false });
    this.tell();
  }

  /** What `place.openEarlier` calls the library at `path`, when it is one that was left. */
  earlierAt(path: string): EarlierID | undefined {
    return this.earlier.find((one) => one.path === path)?.id;
  }

  /** Takes a disk off the Mac, by its name. */
  disconnect(name: string): void {
    this.away.add(name);
    this.tell();
  }

  /** And puts it back: the library opens by itself. */
  connect(name: string): void {
    this.away.delete(name);
    this.tell();
  }

  /** The library is no longer where it was, on a disk that is there. */
  lose(found: NonNullable<LibraryPlace["found"]> = "nothing"): void {
    this.lost = found;
    this.tell();
  }

  /** The library is there and does not open, for this reason. */
  fail(sentence: string): void {
    this.failure = sentence;
    this.tell();
  }

  /** Whether library commands are answered, and why not. */
  refusal(): { message: string; reason?: "disk_away" | "not_there" } | null {
    if (this.failure !== undefined) return { message: this.failure };
    const { state } = this.place();
    if (state === "disk_away")
      return {
        message: "Squurl’s library is on a disk that is not connected.",
        reason: "disk_away",
      };
    if (state === "not_there")
      return { message: "Squurl’s library is not where it was.", reason: "not_there" };
    return null;
  }

  place(): LibraryPlace {
    const disk = this.diskAt(this.path);
    const state = this.away.has(disk.name)
      ? "disk_away"
      : this.lost
        ? "not_there"
        : this.failure !== undefined
          ? "failed"
          : "open";
    return {
      state,
      displayPath: this.display(this.path),
      disk: this.view(disk),
      ...(state === "not_there" && this.lost ? { found: this.lost } : {}),
    };
  }

  readonly handlers = {
    "place.get": (): ResultOf<"place.get"> => this.now(),

    "place.about": (p: ParamsOf<"place.about">): ResultOf<"place.about"> => {
      const path = this.chosen(p.path);
      const { changedAt, copy = false } = this.known.get(path) ?? {};
      const { state } = this.place();
      const isHere = state === "open" || state === "failed";
      const current = isHere ? this.known.get(this.path)?.changedAt : undefined;
      return {
        displayPath: this.display(path),
        disk: this.view(this.diskAt(path)),
        ...(changedAt ? { changedAt } : {}),
        copy,
        ...(current ? { currentChangedAt: current } : {}),
        // One that is gone, with another of its id in hand, was moved.
        currentRemembered: state === "open" ? !this.isEmpty() : !(copy && state === "not_there"),
      };
    },

    "place.open": (p: ParamsOf<"place.open">): ResultOf<"place.open"> => {
      this.damagedChoice = undefined;
      const path = this.chosen(p.path);
      const refusal = this.refusals.get(path);
      if (refusal !== undefined) throw refuse("not_opened", refusal);
      return this.openAt(path);
    },

    "place.openNew": (): ResultOf<"place.openNew"> => {
      this.mustBeClosed();
      this.lib.empty();
      const usual = this.lib.libraryPath;
      return this.openAt(this.path === usual ? usual.replace(PACKAGE, ` 2${PACKAGE}`) : usual);
    },

    "place.openEarlier": ({ id }: ParamsOf<"place.openEarlier">): ResultOf<"place.openEarlier"> => {
      this.damagedChoice = undefined;
      const earlier = this.earlier.find((one) => one.id === id);
      if (!earlier) throw new MockError("NOT_FOUND", `no earlier library ${id}`);
      if (this.away.has(this.diskAt(earlier.path).name))
        throw refuse("disk_away", "Its disk is not connected.");
      if (earlier.lost) throw refuse("not_there", "It is not where it was.");
      return this.openAt(earlier.path);
    },

    "place.forgetEarlier": ({
      id,
    }: ParamsOf<"place.forgetEarlier">): ResultOf<"place.forgetEarlier"> => {
      this.earlier = this.earlier.filter((one) => one.id !== id);
      this.tell();
      return {};
    },
  };

  /** The mock keeps one library's content: only the place is another. */
  private openAt(path: string): { place: LibraryPlace } {
    if (this.damaged.has(path)) {
      this.damagedChoice = path;
      throw refuse(
        "not_opened",
        `Part of “\u2068${nameOf(path).replace(PACKAGE, "")}\u2069” is damaged, so Squurl keeps it closed. Your files are still in its folder.`,
      );
    }
    // The one that is left comes first, unless it is open and nothing is in it. The mock tells
    // libraries apart by their path.
    const left = this.path;
    this.earlier = this.earlier.filter((one) => one.path !== path && one.path !== left);
    if (left !== path && (this.place().state !== "open" || !this.isEmpty()))
      this.earlier.unshift({
        id: this.lib.makeId<EarlierID>("ear"),
        path: left,
        lost: !!this.lost,
      });
    this.libraries.add(left);
    this.at = path;
    this.lost = undefined;
    this.failure = undefined;
    this.lib.service.storage.displayPath = this.display(path);
    this.tell();
    return { place: this.place() };
  }

  /** The library at a path that a person chose. */
  private chosen(given: string): string {
    const path = given.replace(/\/+$/, "");
    if (path === this.path && this.place().state === "open")
      throw refuse("already_open", "That library is open already.");
    if (!this.libraries.has(path))
      throw new MockError("INVALID", "There is no Squurl library there.", {
        reason: "not_a_library",
      });
    return path;
  }

  private isEmpty(): boolean {
    const { item, collection, board, search } = this.lib.tables;
    return item.size + collection.size + board.size + search.size === 0;
  }

  private mustBeClosed(): void {
    if (this.place().state === "open") throw refuse("library_open", "A library is open.");
  }

  private now(): ResultOf<"place.get"> {
    const earlier = this.earlier.map(({ id, path, lost }): EarlierLibrary => {
      const disk = this.diskAt(path);
      return {
        id,
        displayPath: this.display(path),
        disk: this.view(disk),
        there: !lost && !this.away.has(disk.name),
      };
    });
    return {
      place: this.place(),
      ...(earlier.length > 0 ? { earlier } : {}),
    };
  }

  private tell(): void {
    this.lib.emit({ event: "place.changed", at: this.lib.iso(this.lib.now()), ...this.now() });
  }

  private diskAt(path: string): MockDisk {
    const under = this.disks
      .filter(({ at }) => at !== "/" && `${path}/`.startsWith(`${at}/`))
      .sort((a, b) => b.at.length - a.at.length)[0];
    return under ?? this.disks.find(({ at }) => at === "/") ?? { name: "Mac", at: "/" };
  }

  private view({ name, at }: MockDisk): PlaceDisk {
    return { name, own: at === "/" };
  }

  private display(path: string): string {
    const { home } = this.lib;
    return `${path}/`.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
  }
}

function refuse(reason: string, message: string): MockError {
  return new MockError("CONFLICT", message, { reason });
}
