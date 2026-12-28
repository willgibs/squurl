// Folders on their way into the library (packages/api README "Bringing in folders"). The mock reads
// no disk: `give` says what lies in the folders, and what a file holds is its color, its text or,
// with neither, its path. Everything here goes a step at a time, as the real core tells it: a look is
// answered before it is counted, and what comes in comes in parts.
import type { ParamsOf, ResultOf } from "@squurl/api/commands";
import { MOVE_FILES_MAX, MOVE_NAMES_MAX, MOVE_WHOLE_MAX } from "@squurl/api/limits";
import type {
  BatchID,
  CollectionID,
  ItemID,
  Move,
  MoveEnd,
  MoveFile,
  MoveFound,
  MoveID,
  MoveLeftOut,
} from "@squurl/api/types";
import {
  freeName,
  type MockCollectionFile,
  readSaved,
  type SavedCollection,
  type SavedDescription,
  type SavedDetail,
  type SavedItem,
  sameName,
} from "./collection-file.ts";
import { isEagle, isEagleItem, readEagle } from "./eagle.ts";
import {
  collectionsOf,
  formerName,
  type Place,
  placeKey,
  placeOf,
  wholeName,
} from "./folder-names.ts";
import type { MockClient, MockLibrary } from "./library.ts";
import { extOf, kindOfExt } from "./media.ts";
import { sentence } from "./sentences.ts";
import { MockError, type Tx } from "./store.ts";

/** Where `give` puts the folders. */
export const MOCK_GIVEN = "/Users/you/Given";
/** Files in one part. */
const PART = 100;
/** Folders the Mac shows as one file. */
const PACKAGE = /\.(app|photoslibrary|squurllibrary|bundle)$/i;
const SPARE = 2_000_000_000;

/** A file on the mock's disk. */
export interface MockFile {
  /** Under the root it is given at. */
  path: string;
  color?: string;
  text?: string;
  link?: string;
  /** When it was made. */
  at?: string;
  size?: number;
  /** It is only in iCloud. */
  cloud?: boolean;
  /** It cannot be read when its turn comes. */
  broken?: boolean;
  /** It is a collection saved as one file. */
  collection?: MockCollectionFile;
}

interface Found {
  file: MockFile;
  path: string;
  name: string;
  folder: string;
  date: number;
  /** Its collections; none for a file given by itself. */
  places: Place[];
  details?: MovedDetails;
  tags?: string[];
  stars?: number;
}

/** What an Eagle library says of an item. */
export interface MovedDetails {
  title?: string;
  note?: string;
  sourceUrl?: string;
}

interface Kept {
  move: Move;
  files: Found[];
  /** Where the Eagle library lies that it brings in. */
  eagle?: string;
  /** What the collection file holds that it brings in, and where each part of it goes. */
  saved?: SavedCollection;
  target?: { into?: CollectionID; name: string; made: Map<number, CollectionID> };
  starsAsTags: boolean;
  /** Every collection it may make, by its key, in the order they are to stand; of a collection file, by its id. */
  places: string[];
  /** The last position in each collection, or at the top, before it made any there. */
  last: Map<CollectionID | undefined, number>;
  next: number;
  client: Pick<MockClient, "id" | "name" | "kind"> | null;
  there: MoveFile[];
  failed: MoveFile[];
}

/** How a file becomes an item; the add's own way of doing it (handlers.ts). */
export interface Bringing {
  existing(file: { path: string; key: string }): ItemID | undefined;
  insert(
    tx: Tx,
    file: { path: string; key: string; at: number; addedAt: number } & MovedDetails,
  ): ItemID;
  /** False when it has the tag already. */
  tag(tx: Tx, item: ItemID, name: string): boolean;
  file(tx: Tx, collection: CollectionID, item: ItemID): boolean;
  arrived(items: ItemID[]): void;
  /** The item of the library that is the same as one of a collection file. */
  known(item: SavedItem): ItemID | undefined;
  add(tx: Tx, item: SavedItem, addedAt: number): ItemID;
  /** Takes it out of the Trash; false when it is not there. */
  restore(tx: Tx, item: ItemID): boolean;
  point(tx: Tx, item: ItemID, details: readonly SavedDetail[], by: Kept["client"]): void;
  /** What the file says a new item's picture shows. */
  describe(tx: Tx, item: ItemID, said: SavedDescription, by: Kept["client"]): void;
}

const none = (): MoveLeftOut => ({
  other: 0,
  cloud: 0,
  cloudFolders: 0,
  links: 0,
  packages: 0,
  unreadable: 0,
});
const order = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const same = (a: string, b: string): boolean =>
  a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();

export class MockMoves {
  /** Set to keep a move from going on by itself: `step` then takes it one step further. */
  held = false;
  private disk: MockFile[] = [];
  private root = MOCK_GIVEN;
  private kept: Kept[] = [];
  /** The collection files this mock saved, by their paths. */
  private readonly written = new Map<string, SavedCollection>();
  /** What came in, by its batch: a move that was put away can still be taken back. */
  private readonly came = new Map<BatchID, Kept>();

  constructor(
    private readonly lib: MockLibrary,
    private readonly bringing: Bringing,
  ) {}

  /** Puts files on the mock's disk, and answers the folder they lie in. */
  give(files: readonly MockFile[], root = MOCK_GIVEN): string {
    this.root = root;
    this.disk = [...files];
    return root;
  }

  /** Shows a move as a story or a test has it, whatever is on the disk. */
  set(move: Move, files: { there?: MoveFile[]; failed?: MoveFile[] } = {}): void {
    const kept = this.kept.find((k) => k.move.id === move.id);
    const { there = kept?.there ?? [], failed = kept?.failed ?? [] } = files;
    const row: Kept = kept ?? {
      move,
      files: [],
      starsAsTags: false,
      places: [],
      last: new Map(),
      next: 0,
      client: null,
      there,
      failed,
    };
    Object.assign(row, { move, there, failed });
    if (!kept) this.kept.unshift(row);
    this.tell(row);
  }

  /** Puts a collection file on the mock's disk. False when something is there and stays. */
  write(path: string, saved: SavedCollection, replace: boolean): boolean {
    if (!replace && (this.written.has(path) || this.disked().has(path))) return false;
    this.written.set(path, structuredClone(saved));
    return true;
  }

  /** The collection file this mock saved at a path, to be put on another's disk with `write`. */
  fileAt(path: string): SavedCollection | undefined {
    return structuredClone(this.written.get(path));
  }

  /** What came out of the collection file of a move that is looked at (opened.ts). */
  openedOf(id: MoveID): SavedCollection | undefined {
    const kept = this.kept.find((k) => k.move.id === id);
    return kept?.move.state === "ready" ? structuredClone(kept.saved) : undefined;
  }

  look(client: MockClient, p: ParamsOf<"moves.look">): ResultOf<"moves.look"> {
    this.personOnly(client);
    if (p.paths.some((path) => this.isCollection(path))) return this.lookAtFile(p);
    if (p.into && !this.lib.tables.collection.has(p.into))
      throw new MockError("NOT_FOUND", `no collection ${p.into}`);
    const paths = p.paths.map((path) => (path === "/" ? path : path.replace(/\/+$/, "")));
    const folders = paths.filter((path) => this.isFolder(path));
    for (const path of folders) {
      const refused =
        path === "/"
          ? (["disk_root", "Choose a folder, not the whole disk."] as const)
          : path === this.lib.home
            ? (["home_folder", "Choose a folder inside the home folder."] as const)
            : `${path}/`.startsWith(`${this.lib.libraryPath}/`)
              ? (["inside_library", "This folder is inside the library."] as const)
              : null;
      if (refused) throw new MockError("INVALID", refused[1], { reason: refused[0] });
    }
    if (folders.length === 0)
      throw new MockError("INVALID", "This is not a folder.", { reason: "not_a_folder" });
    const disk = this.disked();
    const from = folders.some((path) => isEagle(path, disk)) ? "eagle" : undefined;
    if (from && paths.length > 1)
      throw new MockError("INVALID", "Bring an Eagle library in by itself.", {
        reason: "one_library",
      });
    for (const other of this.kept.filter((k) => /^(looking|ready|ended)$/.test(k.move.state)))
      this.putAway(other);
    const names = folders
      .map(nameOf)
      .map((name) => (from ? name.replace(/\.library$/i, "") : name));
    const kept: Kept = {
      move: {
        id: this.lib.makeId<MoveID>("mov"),
        state: "looking",
        ...(from ? { from } : {}),
        names: names.slice(0, 20),
        given: names.length,
        ...(p.into ? { into: p.into } : {}),
        found: { images: 0, videos: 0, pdfs: 0, folders: 0, bytes: 0 },
        leftOut: none(),
        progress: { total: 0, done: 0, added: 0, there: 0, failed: 0 },
        batchId: this.lib.makeId<BatchID>("bat"),
      },
      files: [],
      starsAsTags: false,
      places: [],
      last: new Map(),
      next: 0,
      client: null,
      there: [],
      failed: [],
    };
    this.kept.unshift(kept);
    const answer = structuredClone(kept.move);
    this.later(kept, () =>
      from ? this.countEagle(kept, paths[0] ?? "") : this.count(kept, paths),
    );
    return { move: answer };
  }

  private isCollection(path: string): boolean {
    if (this.isFolder(path)) return false;
    return /\.squurl$/i.test(path) || this.disked().get(path)?.collection !== undefined;
  }

  private lookAtFile(p: ParamsOf<"moves.look">): ResultOf<"moves.look"> {
    const [path = "", ...others] = p.paths;
    if (others.length > 0)
      throw new MockError("INVALID", "Open a collection file by itself.", { reason: "one_file" });
    if (p.into)
      throw new MockError("INVALID", "moves.look: invalid request", undefined, [
        { path: "$.params.into", message: "a collection file is asked about by moves.start" },
      ]);
    const file = this.disked().get(path);
    if (!file && !this.written.has(path))
      throw new MockError("INVALID", "This file is not there.", { reason: "not_there" });
    const saved = structuredClone(this.written.get(path) ?? readSaved(file?.collection));
    for (const other of this.kept.filter((k) => /^(looking|ready|ended)$/.test(k.move.state)))
      this.putAway(other);
    const kept = this.keptFile(saved);
    this.kept.unshift(kept);
    const answer = structuredClone(kept.move);
    this.later(kept, () => this.countSaved(kept, saved));
    return { move: answer };
  }

  private keptFile(saved: SavedCollection): Kept {
    return {
      move: {
        id: this.lib.makeId<MoveID>("mov"),
        state: "looking",
        from: "collection",
        names: [saved.name],
        given: 1,
        collection: { items: saved.items.length },
        found: { images: 0, videos: 0, pdfs: 0, folders: 0, bytes: 0 },
        leftOut: none(),
        progress: { total: 0, done: 0, added: 0, there: 0, failed: 0 },
        batchId: this.lib.makeId<BatchID>("bat"),
      },
      saved,
      files: [],
      starsAsTags: false,
      places: [],
      last: new Map(),
      next: 0,
      client: null,
      there: [],
      failed: [],
    };
  }

  /** Brings in all of a collection file at once: a library that is made to look around in it. */
  fill(client: MockClient, saved: SavedCollection): void {
    const kept = this.keptFile(saved);
    Object.assign(kept, { client, target: { name: saved.name, made: new Map() } });
    Object.assign(kept.move, { state: "moving", startedAt: this.lib.iso(this.lib.now()) });
    this.kept.unshift(kept);
    const { held } = this;
    this.held = true;
    while (kept.move.state === "moving") this.partOfFile(kept, saved);
    this.held = held;
    this.putAway(kept);
  }

  private countSaved(kept: Kept, saved: SavedCollection): void {
    const { items } = saved;
    const count = (is: (item: SavedItem) => boolean) => items.filter(is).length;
    const kindOf = (item: SavedItem) => {
      if (item.kind !== "file") return null;
      if (item.facts?.kind === "video") return "videos";
      if (item.facts?.mime === "application/pdf") return "pdfs";
      return this.kindOf(item.name) ?? "images";
    };
    const found: MoveFound = {
      images: count((i) => kindOf(i) === "images"),
      videos: count((i) => kindOf(i) === "videos"),
      pdfs: count((i) => kindOf(i) === "pdfs"),
      // One that holds nothing does not come.
      folders: new Set([0, ...items.flatMap((i) => i.in)]).size,
      bytes: 1000 * count((i) => i.kind === "file"),
      tagged: count((i) => i.tags.length > 0),
      noted: count((i) => i.note !== undefined),
      detailed: count((i) => i.details.length > 0),
      described: count((i) => i.description !== undefined),
      links: count((i) => i.kind === "link"),
      notes: count((i) => i.kind === "note"),
    };
    const { other, unreadable } = saved;
    this.counted(kept, found, { ...none(), other, unreadable }, items.length);
  }

  /** What the library has of a collection file, as it is now. */
  private against(kept: Kept): void {
    const { move, saved } = kept;
    if (!saved || !move.collection || move.state !== "ready") return;
    const known = new Set(saved.items.flatMap((item) => this.bringing.known(item) ?? []));
    const rows = [...known].flatMap((id) => this.lib.tables.item.get(id) ?? []);
    move.collection.already = {
      items: rows.length,
      hidden: rows.filter((r) => r.hiddenAt !== undefined).length,
      trashed: rows.filter((r) => r.trashedAt !== undefined).length,
    };
    move.collection.sameName = sameName(this.lib, saved.name, known);
  }

  /** Where a collection file goes: asked for when the library has a collection of its name. */
  private targetOf(kept: Kept, saved: SavedCollection, p: ParamsOf<"moves.start">): void {
    this.against(kept);
    const { sameName: same = [] } = kept.move.collection ?? {};
    if (p.into && !this.lib.tables.collection.has(p.into))
      throw new MockError("NOT_FOUND", `no collection ${p.into}`, { id: p.into });
    if (!p.into && !p.asNew && same.length > 0)
      throw new MockError("CONFLICT", "There is a collection of this name.", {
        reason: "name_taken",
        sameName: same.map((c) => ({ ...c })),
      });
    kept.target = {
      ...(p.into ? { into: p.into } : {}),
      name: freeName(this.lib, saved.name),
      made: new Map(),
    };
  }

  start(client: MockClient, p: ParamsOf<"moves.start">): ResultOf<"moves.start"> {
    this.personOnly(client);
    const kept = this.find(p.id);
    const { move } = kept;
    const refuse = (reason: string, message: string) =>
      new MockError("CONFLICT", message, { reason });
    const wrong = !kept.saved
      ? (["into", "asNew"] as const).find((key) => p[key] !== undefined)
      : p.into && p.asNew
        ? "asNew"
        : undefined;
    if (wrong)
      throw new MockError("INVALID", "moves.start: invalid request", undefined, [
        {
          path: `$.params.${wrong}`,
          message: kept.saved ? "not together with into" : "only for a collection file",
        },
      ]);
    if (this.kept.some((k) => k.move.state === "moving" || k.move.state === "taking_back"))
      throw refuse("move_running", "Another folder is still coming in, or being taken back.");
    if (move.blocked) throw refuse(move.blocked, "This folder cannot be brought in.");
    if (move.state !== "ready" && move.state !== "cut_short")
      throw refuse("not_ready", "This move cannot start.");
    if (kept.saved && move.state === "ready") this.targetOf(kept, kept.saved, p);
    kept.client = client;
    if (move.state === "ready") kept.starsAsTags = p.starsAsTags === true;
    move.state = "moving";
    move.startedAt ??= this.lib.iso(this.lib.now());
    this.tell(kept);
    const answer = structuredClone(move);
    this.later(kept, () => this.goOn(kept));
    return { move: answer };
  }

  stop(client: MockClient, p: ParamsOf<"moves.stop">): ResultOf<"moves.stop"> {
    this.personOnly(client);
    const kept = this.find(p.id);
    if (kept.move.state === "taking_back")
      throw new MockError("CONFLICT", "This move is being taken back.", { reason: "taking_back" });
    if (kept.move.state === "moving") this.end(kept, "stopped");
    else this.putAway(kept);
    return { move: structuredClone(kept.move) };
  }

  list(client: MockClient): ResultOf<"moves.list"> {
    this.personOnly(client);
    for (const kept of this.kept) this.against(kept);
    return { moves: this.kept.slice(0, 20).map((k) => structuredClone(k.move)) };
  }

  files(client: MockClient, p: ParamsOf<"moves.files">): ResultOf<"moves.files"> {
    this.personOnly(client);
    const files = this.find(p.id)[p.group];
    return { files: files.slice(0, MOVE_NAMES_MAX), truncated: files.length > MOVE_NAMES_MAX };
  }

  /**
   * `history.undo` took back what a batch brought in, `total` items. The mock does it in one go, and
   * tells it as the real core does: one of more than MOVE_WHOLE_MAX is on its way first.
   */
  tookBack(batchId: BatchID, total: number, touched: number): void {
    let kept = this.kept.find((k) => k.move.batchId === batchId);
    if (touched > MOVE_WHOLE_MAX) {
      kept ??= this.came.get(batchId);
      if (kept && !this.kept.includes(kept)) this.kept.unshift(kept);
      if (kept) {
        const { end: _e, endedAt: _a, ...move } = kept.move;
        kept.move = { ...move, state: "taking_back", back: { total, done: 0, stayed: 0 } };
        this.tell(kept);
      }
    }
    if (!kept) return;
    kept.move.back = { total, done: total, stayed: 0 };
    this.end(kept, "taken_back");
  }

  /** What an undo had taken back is there again: the move that says it went is put away. */
  broughtBack(batchId: BatchID): void {
    const kept = this.kept.find((k) => k.move.batchId === batchId && k.move.end === "taken_back");
    if (kept) this.putAway(kept);
  }

  /** Nothing more comes in for a batch that is to be taken back. */
  stopFor(batchId: BatchID): void {
    const kept = this.kept.find((k) => k.move.batchId === batchId && k.move.state === "moving");
    if (kept) this.end(kept, "stopped");
  }

  /** Takes a move that is held one step further. */
  step(): void {
    const kept = this.kept.find((k) => k.move.state === "looking" || k.move.state === "moving");
    if (kept?.move.state === "moving") this.goOn(kept);
  }

  private goOn(kept: Kept): void {
    if (kept.saved) this.partOfFile(kept, kept.saved);
    else this.part(kept);
  }

  personOnly(client: MockClient): void {
    if (client.kind === "app" || client.kind === "cli") return;
    throw new MockError("SCOPE_DENIED", "only the app and the command line may do this", {
      reason: "person_only",
    });
  }

  private find(id: MoveID): Kept {
    const kept = this.kept.find((k) => k.move.id === id);
    if (!kept) throw new MockError("NOT_FOUND", `no move ${id}`);
    return kept;
  }

  private later(kept: Kept, next: () => void): void {
    if (this.held && kept.move.state === "moving") return;
    setTimeout(() => {
      if (this.kept.includes(kept)) next();
    }, 0);
  }

  private isFolder(path: string): boolean {
    if (path === "/" || path === this.lib.home || path === this.lib.libraryPath) return true;
    return this.disk.some((f) => `${this.root}/${f.path}`.startsWith(`${path}/`));
  }

  /** The color of the picture that lies at `path`. */
  colorAt(path: string): string | undefined {
    return this.disk.length > 0 ? this.disked().get(path)?.color : undefined;
  }

  private disked(): Map<string, MockFile> {
    return new Map(this.disk.map((file) => [`${this.root}/${file.path}`, file]));
  }

  private countEagle(kept: Kept, path: string): void {
    const { move } = kept;
    const disk = this.disked();
    const library = readEagle(path, disk);
    const leftOut = { ...none(), trashed: 0, locked: 0 };
    const found = {
      images: 0,
      videos: 0,
      pdfs: 0,
      folders: 0,
      collections: 0,
      bytes: 0,
      tagged: 0,
      noted: 0,
    };
    move.noPlace = { stars: 0, comments: 0, smartFolders: library?.smartFolders ?? 0 };
    if (!library) {
      if (disk.get(`${path}/metadata.json`)?.cloud) leftOut.cloud = 1;
      Object.assign(move, { state: "ready", found, leftOut, blocked: "library_unreadable" });
      this.tell(kept);
      return;
    }
    const own = move.names[0] as string;
    const nested = move.into && this.lib.tables.collection.get(move.into)?.parentId !== undefined;
    const target = nested ? "nested" : move.into ? "collection" : "top";
    const placed = (ways: readonly string[][]): Place[] =>
      ways.flatMap((way) => placeOf(way, own, target) ?? []);
    const { trashed, locked, cloud, unreadable, other } = library;
    Object.assign(leftOut, { trashed, locked, cloud, unreadable, other });
    kept.eagle = path;
    const folders = new Set<string>();
    for (const item of library.items) {
      const { file, name, title, note, sourceUrl, tags, stars } = item;
      const kind = this.kindOf(name);
      if (file.cloud) leftOut.cloud++;
      else if (!kind) leftOut.other++;
      else {
        found[kind]++;
        found.bytes += file.size ?? 1000;
        if (tags.length > 0) found.tagged++;
        if (note) found.noted++;
        if (stars > 0) move.noPlace.stars++;
        if (item.hasComments) move.noPlace.comments++;
        for (const id of item.folderIds) folders.add(id);
        const date = item.date ?? (file.at ? Date.parse(file.at) : this.lib.now());
        kept.files.push({
          file,
          path: `${this.root}/${file.path}`,
          name,
          folder: item.folder ?? own,
          date,
          places: [
            ...new Map(
              placed(item.ways.length > 0 ? item.ways : [[]]).map((p) => [placeKey(p.names), p]),
            ).values(),
          ],
          details: {
            ...(title ? { title } : {}),
            ...(note ? { note } : {}),
            ...(sourceUrl ? { sourceUrl } : {}),
          },
          tags,
          stars,
        });
      }
    }
    found.folders = folders.size;
    found.collections = collectionsOf(kept.files.flatMap((f) => f.places)).size;
    // As they stand in Eagle, and last what is in no folder there.
    kept.places = [...collectionsOf(placed([...library.ways, []]))];
    this.counted(kept, found, leftOut);
  }

  private kindOf(name: string): "images" | "videos" | "pdfs" | null {
    const kind = kindOfExt(extOf(name));
    if (extOf(name) === "pdf") return "pdfs";
    return kind === "video" ? "videos" : kind === "image" || kind === "gif" ? "images" : null;
  }

  private count(kept: Kept, paths: readonly string[]): void {
    const { move } = kept;
    const leftOut = none();
    const found: MoveFound = { images: 0, videos: 0, pdfs: 0, folders: 0, bytes: 0 };
    const folders = new Set<string>();
    const packages = new Set<string>();
    const disk = this.disked();
    const nested = move.into && this.lib.tables.collection.get(move.into)?.parentId !== undefined;
    for (const file of this.disk) {
      const path = `${this.root}/${file.path}`;
      const given = paths.find((p) => path === p || path.startsWith(`${p}/`));
      if (given === undefined) continue;
      const inside = path === given ? [] : path.slice(given.length + 1).split("/");
      const name = nameOf(path);
      const within = inside.slice(0, -1);
      if (inside.some((part) => part.startsWith("."))) continue;
      const upTo = (n: number) => [given, ...within.slice(0, n)].join("/");
      const bundle = within.findIndex(
        (part, i) => PACKAGE.test(part) || isEagle(upTo(i + 1), disk),
      );
      // The insides of an Eagle library that is not known as one count once.
      const item = [...within.keys(), within.length].find((n) => isEagleItem(upTo(n), disk));
      if (bundle >= 0 || item !== undefined) {
        packages.add(bundle >= 0 ? upTo(bundle + 1) : upTo(Math.max(0, (item ?? 0) - 1)));
        continue;
      }
      const kind = this.kindOf(name);
      if (file.link) leftOut.links++;
      else if (file.cloud) leftOut.cloud++;
      else if (!kind) leftOut.other++;
      else {
        found[kind]++;
        found.bytes += file.size ?? 1000;
        if (path !== given) folders.add(path.slice(0, -name.length - 1));
        const target = nested ? "nested" : move.into ? "collection" : "top";
        const place =
          path === given ? null : placeOf(within.map(wholeName), wholeName(nameOf(given)), target);
        kept.files.push({
          file,
          path,
          name,
          folder: nameOf(path.slice(0, -name.length - 1)),
          date: file.at ? Date.parse(file.at) : this.lib.now(),
          places: place ? [place] : [],
        });
      }
    }
    leftOut.packages = packages.size;
    found.folders = folders.size;
    const inOrder = kept.files.flatMap((f) => f.places).sort((a, b) => byWay(a.way, b.way));
    kept.places = [...collectionsOf(inOrder)];
    found.collections = kept.places.length;
    this.counted(kept, found, leftOut);
  }

  private counted(
    kept: Kept,
    found: MoveFound,
    leftOut: MoveLeftOut,
    total = kept.files.length,
  ): void {
    const { move } = kept;
    kept.files.sort((a, b) => b.date - a.date || order.compare(a.path, b.path));
    const room = { needed: found.bytes + SPARE, free: 400_000_000_000 };
    const blocked =
      total === 0
        ? "nothing_found"
        : total > MOVE_FILES_MAX
          ? "too_many_files"
          : room.needed > room.free
            ? "no_room"
            : undefined;
    Object.assign(move, { state: "ready", found, leftOut, room });
    if (blocked) move.blocked = blocked;
    move.progress.total = total;
    this.against(kept);
    this.tell(kept);
  }

  /** A part of a collection file comes in. */
  private partOfFile(kept: Kept, saved: SavedCollection): void {
    const { move, client, target } = kept;
    if (move.state !== "moving" || !client || !target) return;
    const start = Date.parse(move.startedAt as string);
    const items = saved.items.slice(kept.next, kept.next + PART);
    const added: ItemID[] = [];
    this.came.set(move.batchId, kept);
    move.progress.restored ??= 0;
    this.lib.write(client, "moves.start", move.batchId, sentence.broughtIn, (tx) => {
      let changed = 0;
      for (const [i, item] of items.entries()) {
        const known = this.bringing.known(item);
        const id = known ?? this.bringing.add(tx, item, start - kept.next - i);
        let isChanged = !known;
        if (known) {
          move.progress.there++;
          kept.there.push({ name: item.name, folder: saved.name, itemId: known });
          if (this.bringing.restore(tx, known)) {
            move.progress.restored = (move.progress.restored ?? 0) + 1;
            isChanged = true;
          }
        } else {
          move.progress.added++;
          added.push(id);
          for (const tag of item.tags) this.bringing.tag(tx, id, tag);
          this.bringing.point(tx, id, item.details, client);
          if (item.description) this.bringing.describe(tx, id, item.description, client);
        }
        for (const n of item.in)
          if (this.bringing.file(tx, this.placeOf(tx, kept, saved, n), id)) isChanged = true;
        for (const [n, c] of [saved, ...saved.inside].entries())
          if (c.cover === kept.next + i) this.cover(tx, kept, n, id);
        move.progress.done++;
        if (isChanged) changed++;
      }
      return changed;
    });
    kept.next += items.length;
    if (added.length > 0) this.bringing.arrived(added);
    if (kept.next >= saved.items.length) this.end(kept, "done");
    else {
      this.tell(kept);
      this.later(kept, () => this.partOfFile(kept, saved));
    }
  }

  /** The collection of the library that the nth of the file is; 0 is the file's own. */
  private placeOf(tx: Tx, kept: Kept, saved: SavedCollection, n: number): CollectionID {
    const target = kept.target as NonNullable<Kept["target"]>;
    const known = target.made.get(n);
    if (known) return known;
    const joined = target.into && this.lib.tables.collection.get(target.into);
    // What lies within another holds none itself.
    const own = n === 0 || joined?.parentId !== undefined;
    let id = own ? target.into : undefined;
    if (!id) {
      const c = n === 0 ? saved : saved.inside[n - 1];
      const parentId = n === 0 ? undefined : this.placeOf(tx, kept, saved, 0);
      const rows = [...this.lib.tables.collection.values()].filter((r) => r.parentId === parentId);
      const name = n === 0 ? target.name : (c?.name ?? "");
      id = n === 0 ? undefined : rows.find((r) => same(r.name, name))?.id;
      if (!id) {
        id = this.lib.makeId<CollectionID>("col");
        const last = kept.last.get(parentId) ?? Math.max(0, ...rows.map((r) => r.position));
        kept.last.set(parentId, last);
        tx.put("collection", id, {
          id,
          name,
          ...(parentId ? { parentId } : {}),
          ...(c?.color ? { color: c.color } : {}),
          position: last + Math.max(1, n),
          createdAt: tx.now,
          updatedAt: tx.now,
          rev: 0,
        });
        kept.places.push(id);
      }
    }
    target.made.set(n, id);
    if (n === 0 && kept.move.collection) kept.move.collection.id = id;
    return id;
  }

  /** Gives a collection it made the cover it had. One that was there keeps its own. */
  private cover(tx: Tx, kept: Kept, n: number, item: ItemID): void {
    const id = kept.target?.made.get(n);
    const row = id && tx.get("collection", id);
    if (row && kept.places.includes(row.id))
      tx.put("collection", row.id, { ...row, coverItemId: item });
  }

  private part(kept: Kept): void {
    const { move, client } = kept;
    if (move.state !== "moving" || !client) return;
    const start = Date.parse(move.startedAt as string);
    const files = kept.files.slice(kept.next, kept.next + PART);
    const items: ItemID[] = [];
    const library = kept.eagle ? readEagle(kept.eagle, this.disked()) : null;
    if (kept.eagle && !library) {
      this.end(kept, "folder_gone");
      return;
    }
    this.came.set(move.batchId, kept);
    this.lib.write(client, "moves.start", move.batchId, sentence.broughtIn, (tx) => {
      let changed = 0;
      files.forEach((found, i) => {
        const { path, file, name, folder, stars = 0 } = found;
        // Somebody hid it in Eagle since it was counted.
        const why = library?.hidden.get(file.path.split("/").at(-2) as string);
        if (why) {
          move.progress.total--;
          move.leftOut[why] = (move.leftOut[why] ?? 0) + 1;
          return;
        }
        move.progress.done++;
        if (file.broken) {
          move.progress.failed++;
          kept.failed.push({ name, folder });
          return;
        }
        const key = file.color ?? path;
        const known = this.bringing.existing({ path, key });
        const item =
          known ??
          this.bringing.insert(tx, {
            path,
            key,
            at: found.date,
            addedAt: start - kept.next - i,
            ...found.details,
          });
        let filed = false;
        // One without a place of its own goes into the collection that was asked for, if any.
        for (const place of found.places.length > 0 ? found.places : [{ names: [], way: [] }]) {
          const collection = this.collection(tx, kept, place);
          if (collection && this.bringing.file(tx, collection, item)) filed = true;
        }
        const tags = [...(found.tags ?? [])];
        if (kept.starsAsTags && stars > 0) tags.push(`${stars} ${stars === 1 ? "star" : "stars"}`);
        for (const tag of tags) if (this.bringing.tag(tx, item, tag)) filed = true;
        if (known) {
          move.progress.there++;
          kept.there.push({ name, folder, itemId: known });
        } else {
          move.progress.added++;
          items.push(item);
        }
        if (!known || filed) changed++;
      });
      return changed;
    });
    kept.next += files.length;
    if (items.length > 0) this.bringing.arrived(items);
    if (kept.next >= kept.files.length) this.end(kept, "done");
    else {
      this.tell(kept);
      this.later(kept, () => this.part(kept));
    }
  }

  /** The collection of a place, made when it is not there. */
  private collection(tx: Tx, kept: Kept, place: Place): CollectionID | undefined {
    const { into } = kept.move;
    let parent = into;
    let id = into;
    for (const [depth, name] of place.names.entries()) {
      const rows = [...this.lib.tables.collection.values()].filter((c) => c.parentId === parent);
      const former = formerName(place, depth);
      const known =
        rows.find((c) => same(c.name, name)) ?? (former && rows.find((c) => same(c.name, former)));
      if (known) id = known.id;
      else {
        id = this.lib.makeId<CollectionID>("col");
        // After those that were there, in the order of their names: they are made as their first
        // pictures come, which is another.
        const last = kept.last.get(parent) ?? Math.max(0, ...rows.map((c) => c.position));
        kept.last.set(parent, last);
        const rank = kept.places.indexOf(placeKey(place.names.slice(0, depth + 1)));
        tx.put("collection", id, {
          id,
          name,
          ...(parent ? { parentId: parent } : {}),
          position: last + 1 + rank,
          createdAt: tx.now,
          updatedAt: tx.now,
          rev: 0,
        });
      }
      parent = id;
    }
    return id;
  }

  private end(kept: Kept, end: MoveEnd): void {
    Object.assign(kept.move, { state: "ended", end, endedAt: this.lib.iso(this.lib.now()) });
    this.tell(kept);
  }

  private putAway(kept: Kept): void {
    this.kept = this.kept.filter((k) => k !== kept);
    this.lib.emit({
      event: "move.changed",
      at: this.lib.iso(this.lib.now()),
      moveId: kept.move.id,
    });
  }

  private tell({ move }: Kept): void {
    this.lib.emit({
      event: "move.changed",
      at: this.lib.iso(this.lib.now()),
      moveId: move.id,
      move: structuredClone(move),
    });
  }
}

/** Name by name, each as the Finder sorts them, and a folder before what is in it. */
function byWay(a: readonly string[], b: readonly string[]): number {
  const at = a.findIndex((name, n) => n >= b.length || order.compare(name, b[n] as string) !== 0);
  if (at < 0) return a.length - b.length;
  return at >= b.length ? 1 : order.compare(a[at] as string, b[at] as string);
}

const nameOf = (path: string): string => path.split("/").pop() || path;
