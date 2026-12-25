// Where the library is, as the app-level service keeps it (packages/api README "Where the library
// is"). The mock has no file system and no disks: a story or a test tells it which there are, takes
// one away and brings it back, and takes a move that is held on step by step.
import type { ParamsOf, ResultOf } from "@squurl/api/commands";
import type {
  EarlierID,
  EarlierLibrary,
  LibraryPlace,
  PlaceDisk,
  Relocation,
  RelocationEnd,
  RelocationID,
} from "@squurl/api/types";
import type { MockLibrary } from "./library.ts";
import { MockError } from "./store.ts";

/** A disk of the mock's Mac. */
export interface MockDisk {
  name: string;
  /** Where it is mounted; "/" for the Mac's own. */
  at: string;
  free: number;
  /** ExFAT or FAT. */
  fragile?: boolean;
  /** The folder is on another machine. */
  network?: boolean;
}

export const MOCK_DISKS: readonly MockDisk[] = [
  { name: "Macintosh HD", at: "/", free: 12_000_000_000 },
  { name: "T7", at: "/Volumes/T7", free: 1_200_000_000_000 },
];

/** Folders that a service such as iCloud Drive keeps, by how their path goes on under the home. */
const CLOUDS: readonly (readonly [string, string])[] = [
  ["Library/Mobile Documents/", "iCloud Drive"],
  ["Library/CloudStorage/Dropbox", "Dropbox"],
  ["Dropbox", "Dropbox"],
];

/** What a copy has to have free beside its own size. */
const SPARE = 1_000_000_000;

const PACKAGE = ".squurllibrary";
const nameOf = (path: string): string => path.split("/").filter(Boolean).at(-1) ?? "/";
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf("/")) || "/";

export class MockPlace {
  /** The disks there are, connected or not. */
  disks: MockDisk[] = MOCK_DISKS.map((disk) => ({ ...disk }));
  /** Paths where a library lies that place.open can open, beside the one that is open. */
  libraries = new Set<string>();
  /** It is there and did not open: what a person is told. */
  private failure: string | undefined;
  /** Set to keep a move from going on by itself: `step` then takes it on. */
  held = false;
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
  private relocation: Relocation | undefined;
  private target = "";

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
    const { relocation } = this;
    if (relocation?.state === "moving" && this.diskAt(this.target).name === name)
      Object.assign(relocation, { state: "cut_short", why: "disk_away" });
    this.tell();
  }

  /** And puts it back: the library opens by itself, and a move goes on. */
  connect(name: string): void {
    this.away.delete(name);
    const { relocation } = this;
    if (relocation?.state === "cut_short" && relocation.why === "disk_away") {
      delete relocation.why;
      relocation.state = "moving";
      this.goOn();
    }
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

  /** Shows a move of the library as a story has it. */
  set(relocation: Relocation | undefined): void {
    this.relocation = relocation;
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

  /** Takes a move that is held on: by so many bytes, or to its next state. */
  step(bytes = Number.POSITIVE_INFINITY): void {
    const { relocation } = this;
    if (relocation?.state === "moving") {
      relocation.copied = Math.min(relocation.bytes, relocation.copied + bytes);
      if (relocation.copied === relocation.bytes) relocation.state = "finishing";
    } else if (relocation?.state === "finishing") {
      Object.assign(relocation, { state: "ended", end: "done" });
      if (relocation.way === "copy") relocation.old = "in_trash";
      this.at = this.target;
      this.lib.service.storage.displayPath = this.display(this.target);
    } else return;
    this.tell();
  }

  readonly handlers = {
    "place.get": (): ResultOf<"place.get"> => this.now(),

    "place.look": (p: ParamsOf<"place.look">): ResultOf<"place.look"> => {
      const { relocation } = this;
      if (this.place().state !== "open") throw refuse("library_closed", "No library is open.");
      if (relocation && /^(moving|finishing)$/.test(relocation.state))
        throw refuse("relocation_running", "The library is already on its way.");
      const folder = p.path === "/" ? p.path : p.path.replace(/\/+$/, "");
      if (!folder.startsWith("/"))
        throw new MockError("INVALID", "This is not a folder.", { reason: "not_a_folder" });
      const [from, to] = [this.diskAt(this.path), this.diskAt(folder)];
      const bytes = this.lib.service.storage.bytes ?? 0;
      const own = `${folder === "/" ? "" : folder}/${nameOf(this.path)}`;
      const beside = this.libraries.has(own);
      this.target = beside ? own.replace(PACKAGE, ` 2${PACKAGE}`) : own;
      const way = from === to ? "rename" : "copy";
      const cloud = CLOUDS.find(([under]) => folder.startsWith(`${this.lib.home}/${under}`))?.[1];
      const blocked: Relocation["blocked"] = folder.includes(PACKAGE)
        ? "inside_library"
        : cloud
          ? "cloud"
          : to.network
            ? "network"
            : folder === folderOf(this.path)
              ? "same_place"
              : way === "copy" && to.free < bytes + SPARE
                ? "no_room"
                : undefined;
      const looked: Relocation = {
        id: this.lib.makeId<RelocationID>("rel"),
        state: "looking",
        way,
        from: this.end(this.path),
        to: this.end(this.target),
        items: 0,
        bytes: 0,
        copied: 0,
        ...(to.fragile ? { fragile: true } : {}),
        ...(beside ? { beside } : {}),
      };
      this.relocation = looked;
      const answer = structuredClone(looked);
      setTimeout(() => {
        if (this.relocation !== looked) return;
        Object.assign(looked, {
          state: "ready",
          items: this.lib.tables.item.size,
          bytes,
          ...(way === "copy" ? { room: { needed: bytes + SPARE, free: to.free } } : {}),
          ...(blocked ? { blocked } : {}),
          ...(cloud ? { cloud } : {}),
        });
        this.tell();
      }, 0);
      return { relocation: answer };
    },

    "place.move": (p: ParamsOf<"place.move">): ResultOf<"place.move"> => {
      const relocation = this.find(p.id);
      if (relocation.blocked) throw refuse(relocation.blocked, "The library cannot go there.");
      if (/^(moving|finishing)$/.test(relocation.state))
        throw refuse("relocation_running", "The library is already on its way.");
      if (relocation.state !== "ready" && relocation.state !== "cut_short")
        throw refuse("not_ready", "This move cannot start.");
      delete relocation.why;
      relocation.state = "moving";
      this.tell();
      const answer = structuredClone(relocation);
      this.goOn();
      return { relocation: answer };
    },

    "place.stop": (p: ParamsOf<"place.stop">): ResultOf<"place.stop"> => {
      const relocation = this.find(p.id);
      if (/^(moving|finishing|cut_short)$/.test(relocation.state)) {
        const { why: _w, file: _f, waits: _s, ...rest } = relocation;
        this.relocation = { ...rest, state: "ended", end: "stopped", copied: 0 };
        this.tell();
        return { relocation: structuredClone(this.relocation) };
      }
      this.set(undefined);
      return { relocation };
    },

    "place.open": (p: ParamsOf<"place.open">): ResultOf<"place.open"> => {
      this.damagedChoice = undefined;
      this.mustBeClosed();
      const path = p.path.replace(/\/+$/, "");
      if (!this.libraries.has(path))
        throw new MockError("INVALID", "This is not a Squurl library.", {
          reason: "not_a_library",
        });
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
    this.at = path;
    this.lost = undefined;
    this.failure = undefined;
    this.lib.service.storage.displayPath = this.display(path);
    this.tell();
    return { place: this.place() };
  }

  private isEmpty(): boolean {
    const { item, collection, board, search } = this.lib.tables;
    return item.size + collection.size + board.size + search.size === 0;
  }

  private mustBeClosed(): void {
    if (this.place().state === "open") throw refuse("library_open", "A library is open.");
  }

  private goOn(): void {
    if (this.held) return;
    setTimeout(() => {
      const { state } = this.relocation ?? {};
      if (state !== "moving" && state !== "finishing") return;
      this.step();
      this.goOn();
    }, 0);
  }

  private find(id: RelocationID): Relocation {
    if (this.relocation?.id !== id) throw new MockError("NOT_FOUND", `no relocation ${id}`);
    return this.relocation;
  }

  private now(): ResultOf<"place.get"> {
    const { relocation } = this;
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
      ...(relocation ? { relocation: structuredClone(relocation) } : {}),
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
    return under ?? this.disks.find(({ at }) => at === "/") ?? { name: "Mac", at: "/", free: 0 };
  }

  private view({ name, at }: MockDisk): PlaceDisk {
    return { name, own: at === "/" };
  }

  private end(path: string): RelocationEnd {
    const disk = this.diskAt(path);
    const folder = folderOf(path);
    return {
      displayPath: this.display(path),
      folder: folder === disk.at ? disk.name : nameOf(folder),
      disk: this.view(disk),
    };
  }

  private display(path: string): string {
    const { home } = this.lib;
    return `${path}/`.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
  }
}

function refuse(reason: string, message: string): MockError {
  return new MockError("CONFLICT", message, { reason });
}
