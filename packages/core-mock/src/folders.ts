// Folders Squurl watches and the iPhone's folder, as the app-level service keeps them (packages/api
// README "Folders Squurl watches"). The mock has no file system: what exists is a fixed table of
// places under its home, which the socket adapter also makes under its temporary home, so one
// scenario runs on both cores.
import type { ParamsOf, ResultOf } from "@squurl/api/commands";
import type {
  AddInput,
  ICloudDrive,
  ItemID,
  WatchedFolder,
  WatchedFolderID,
} from "@squurl/api/types";
import type { Context, MockLibrary } from "./library.ts";
import type { MockService } from "./service.ts";
import { MockError } from "./store.ts";

/** The most folders of kind `folder` the list holds (decision 4); the iPhone's entry is beside them. */
const MAX_WATCHED_FOLDERS = 16;

/** The mock's home folder: `${home}` in a scenario played on the mock. */
export const MOCK_HOME = "/Users/you";

/** Under the home: the iPhone's folder inside iCloud Drive's Shortcuts folder. */
export const MOCK_PHONE_FOLDER_PATH =
  "Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents/Squurl";

/** Under the home: the library's package, as `library.storage` names it. */
export const MOCK_LIBRARY_PATH = "Pictures/Squurl/Main.squurllibrary";

/**
 * The places the mock knows, under its home ("" is the home itself): seventeen ordinary folders,
 * a file that is not a folder, the library's package and a folder inside it, and the iPhone's
 * folder. `/` is known too. Any other path is not a folder.
 */
export const MOCK_WATCH_PLACES = {
  folders: [
    ...Array.from({ length: 17 }, (_, i) => `Watch/${String(i + 1).padStart(2, "0")}`),
    "",
    MOCK_LIBRARY_PATH,
    `${MOCK_LIBRARY_PATH}/originals`,
    MOCK_PHONE_FOLDER_PATH,
  ],
  files: ["Watch/note.txt"],
} as const;

/** A fixture row: a watched folder without its client, which `MockFolders.set` makes. */
export type WatchedFolderFixture = Omit<WatchedFolder, "clientId">;

/** Round 16's three folders, home-relative paths written with ~ (`MockFolders.set` adds the home). */
export const MOCK_WATCHED_FOLDERS: readonly WatchedFolderFixture[] = [
  {
    id: "wf_01JEZ0000000000000000000S1" as WatchedFolderID,
    path: "~/Pictures/Screenshots",
    displayPath: "~/Pictures/Screenshots",
    name: "Screenshots",
    after: "trash",
    kind: "folder",
    state: "watching",
    lastArrivedAt: "2026-12-08T09:12:00.000Z",
    added: 214,
    screenshots: true,
  },
  {
    id: "wf_01JEZ0000000000000000000R2" as WatchedFolderID,
    path: "~/Documents/Studio/Clients/Northwind Ceramics/Spring 2027/Moodboards/References/Inbound from the team, spring campaign references",
    displayPath:
      "~/Documents/Studio/Clients/Northwind Ceramics/Spring 2027/Moodboards/References/Inbound from the team, spring campaign references",
    name: "Inbound from the team, spring campaign references",
    after: "leave",
    kind: "folder",
    state: "watching",
    lastArrivedAt: "2026-12-04T16:40:00.000Z",
    added: 37,
    screenshots: false,
  },
  {
    id: "wf_01JEZ0000000000000000000M3" as WatchedFolderID,
    path: "~/Desktop/Field trip",
    displayPath: "~/Desktop/Field trip",
    name: "Field trip",
    after: "leave",
    kind: "folder",
    state: "missing",
    added: 0,
    screenshots: false,
  },
];

/** The iPhone's entry once set up, as round 16 draws it after saves arrived. */
export const MOCK_PHONE_FOLDER: WatchedFolderFixture = {
  id: "wf_01JEZ0000000000000000000P4" as WatchedFolderID,
  path: `~/${MOCK_PHONE_FOLDER_PATH}`,
  displayPath: "iCloud Drive/Shortcuts/Squurl",
  name: "Squurl",
  after: "trash",
  kind: "phone",
  state: "watching",
  lastArrivedAt: "2026-12-08T09:12:00.000Z",
  added: 3,
  screenshots: false,
};

const MESSAGES = {
  not_a_folder: "This is not a folder.",
  disk_root: "Choose a folder, not a whole disk.",
  home_folder: "Choose a folder inside your home folder, not the home folder itself.",
  inside_library: "Squurl cannot watch a folder inside its library.",
  phone_folder: "This folder is for what you save on your iPhone.",
  too_many_folders: `Squurl can watch at most ${MAX_WATCHED_FOLDERS} folders.`,
  icloud_drive_off: "Squurl cannot find iCloud Drive’s Shortcuts folder on this Mac.",
  phone_fixed: "The iPhone’s folder cannot be changed.",
  already_watched: "Squurl already watches this folder.",
  newer_settings:
    "These settings were written by a newer version of Squurl. Update Squurl to change them.",
} as const;

function refuse(code: "INVALID" | "CONFLICT", reason: keyof typeof MESSAGES): never {
  throw new MockError(code, MESSAGES[reason], { reason });
}

/** A bad parameter, as a schema failure is answered. */
function badParam(path: string, message: string): never {
  throw new MockError("INVALID", `${path}: ${message}`, undefined, [{ path, message }]);
}

/** A ClientName is at most 120 code points; a folder's name can be longer. */
const clientName = (name: string) => [...name].slice(0, 120).join("");

export class MockFolders {
  /** The home folder the table lives under. */
  home = MOCK_HOME;
  /** Whether iCloud Drive's Shortcuts folder is on this Mac. A story sets "off". */
  iCloudDrive: ICloudDrive = "on";
  /** Test hook: the stored list was written by a newer Squurl, so no change is made. */
  newerSettings = false;
  /** The list in the order it was added (the phone is answered last). */
  private entries: WatchedFolder[] = [];
  /** Folders removed in this run, for inbox.restoreFolder; never stored. */
  private readonly removed = new Map<WatchedFolderID, WatchedFolder>();

  constructor(
    private readonly lib: MockLibrary,
    private readonly service: MockService,
  ) {}

  /** The library's package, under the home. */
  get libraryPath(): string {
    return `${this.home}/${MOCK_LIBRARY_PATH}`;
  }

  /**
   * Replaces the list with fixture rows (a `~` path is put under the home) and makes each one's
   * client, as the service would have.
   */
  set(rows: readonly WatchedFolderFixture[]): void {
    this.entries = rows.map((r) => {
      const path = r.path.startsWith("~/") ? `${this.home}${r.path.slice(1)}` : r.path;
      return { ...r, path, clientId: this.makeClient(r.kind, r.name, r.id) };
    });
    this.removed.clear();
  }

  /**
   * Test and story hook: a batch arrives from a folder. Its client adds `inputs` as the
   * importer would; what was added or found already in the library counts, the folder's `added`
   * and `lastArrivedAt` move, and `inbox.arrived` goes to the app. Answers the items.
   */
  async arrive(id: WatchedFolderID, inputs: readonly AddInput[]): Promise<ItemID[]> {
    const folder = this.entries.find((f) => f.id === id);
    if (!folder) throw new Error(`no watched folder ${id}`);
    const label = this.service.records.get(folder.clientId)?.label;
    if (!label) throw new Error(`no client for watched folder ${id}`);
    const connection = this.lib.connect({ kind: "phone", label, name: clientName(folder.name) });
    const reply = await connection.handle({
      v: 1,
      id: `arrive-${id}`,
      command: "items.add",
      params: { inputs },
    });
    connection.close();
    if (reply.status !== "ok") throw new Error(`arrival failed: ${JSON.stringify(reply.error)}`);
    const { outcomes, collection } = reply.result as ResultOf<"items.add">;
    // Each file added or found already in the library counts; the ids are told once.
    const counted = outcomes.flatMap((o) => ("id" in o && o.id ? [o.id] : []));
    const itemIds = [...new Set(counted)];
    if (counted.length === 0) return itemIds;
    const at = this.lib.iso(this.lib.now());
    folder.added += counted.length;
    folder.lastArrivedAt = at;
    this.lib.emit({
      event: "inbox.arrived",
      at,
      folderId: folder.id,
      name: folder.name,
      kind: folder.kind,
      count: counted.length,
      itemIds: itemIds.slice(0, 1000),
      ...(collection ? { collection } : {}),
    });
    return itemIds;
  }

  private makeClient(kind: WatchedFolder["kind"], name: string, id: WatchedFolderID) {
    const phone = kind === "phone";
    const label = phone ? "iphone" : id.replace("_", "-").toLowerCase();
    const spec = {
      kind: "phone",
      label,
      name: phone ? "iPhone" : clientName(name),
      scopes: ["add"],
    } as const;
    const setup = phone ? "iphone" : "watch_folder";
    return (this.service.active(spec.label) ?? this.service.create(spec, setup)).id;
  }

  /** An absolute path resolved as the service resolves one: no `.`, `..`, empty or last `/`. */
  private normal(path: string): string {
    if (!path.startsWith("/")) return path;
    const parts: string[] = [];
    for (const part of path.split("/")) {
      if (part === "..") parts.pop();
      else if (part !== "" && part !== ".") parts.push(part);
    }
    return `/${parts.join("/")}`;
  }

  private display(path: string): string {
    return path === this.home || path.startsWith(`${this.home}/`)
      ? `~${path.slice(this.home.length)}`
      : path;
  }

  private folders(): WatchedFolder[] {
    return this.entries.filter((f) => f.kind === "folder");
  }

  /** decision 4's checks of a place, in order; `except` is the folder being moved. */
  private check(path: string, except?: WatchedFolderID): void {
    const known = MOCK_WATCH_PLACES.folders.map((p) => (p ? `${this.home}/${p}` : this.home));
    if (path !== "/" && !known.includes(path)) refuse("INVALID", "not_a_folder");
    if (path === "/") refuse("INVALID", "disk_root");
    if (path === this.home) refuse("INVALID", "home_folder");
    if (path === this.libraryPath || path.startsWith(`${this.libraryPath}/`)) {
      refuse("INVALID", "inside_library");
    }
    if (path === `${this.home}/${MOCK_PHONE_FOLDER_PATH}`) refuse("INVALID", "phone_folder");
    if (this.entries.some((f) => f.id !== except && f.path === path)) {
      refuse("CONFLICT", "already_watched");
    }
  }

  private writable(): void {
    if (this.newerSettings) refuse("CONFLICT", "newer_settings");
  }

  private get(id: WatchedFolderID): WatchedFolder {
    const folder = this.entries.find((f) => f.id === id);
    if (!folder) throw new MockError("NOT_FOUND", `no watched folder ${id}`, { id });
    return folder;
  }

  readonly handlers = {
    "inbox.folders": (): ResultOf<"inbox.folders"> => ({
      folders: [...this.folders(), ...this.entries.filter((f) => f.kind === "phone")].map((f) => ({
        ...f,
      })),
      iCloudDrive: this.iCloudDrive,
    }),

    "inbox.addFolder": (
      _: Context,
      p: ParamsOf<"inbox.addFolder">,
    ): ResultOf<"inbox.addFolder"> => {
      let folder: WatchedFolder;
      if (p.kind === "phone") {
        if (p.path !== undefined) badParam("$.path", "the iPhone’s folder takes no path");
        if (p.after !== undefined && p.after !== "trash") {
          badParam("$.after", "the iPhone’s folder is always trash");
        }
        if (this.iCloudDrive === "off") refuse("INVALID", "icloud_drive_off");
        if (this.entries.some((f) => f.kind === "phone")) refuse("CONFLICT", "already_watched");
        this.writable();
        const id = this.lib.makeId<WatchedFolderID>("wf");
        folder = {
          id,
          path: `${this.home}/${MOCK_PHONE_FOLDER_PATH}`,
          displayPath: "iCloud Drive/Shortcuts/Squurl",
          name: "Squurl",
          after: "trash",
          kind: "phone",
          state: "watching",
          added: 0,
          screenshots: false,
          clientId: this.makeClient("phone", "Squurl", id),
        };
      } else {
        if (p.path === undefined) badParam("$.path", "a folder needs a path");
        const path = this.normal(p.path);
        this.check(path);
        if (this.folders().length >= MAX_WATCHED_FOLDERS) refuse("INVALID", "too_many_folders");
        this.writable();
        const id = this.lib.makeId<WatchedFolderID>("wf");
        const name = path.split("/").pop() ?? path;
        folder = {
          id,
          path,
          displayPath: this.display(path),
          name,
          after: p.after ?? "leave",
          kind: "folder",
          state: "watching",
          added: 0,
          screenshots: false,
          clientId: this.makeClient("folder", name, id),
        };
      }
      this.entries.push(folder);
      return { folder: { ...folder } };
    },

    "inbox.updateFolder": (
      _: Context,
      p: ParamsOf<"inbox.updateFolder">,
    ): ResultOf<"inbox.updateFolder"> => {
      const folder = this.get(p.id);
      if (folder.kind === "phone" && (p.after !== undefined || p.path !== undefined)) {
        refuse("INVALID", "phone_fixed");
      }
      const path = p.path === undefined ? undefined : this.normal(p.path);
      if (path !== undefined) this.check(path, folder.id);
      this.writable();
      if (p.after) folder.after = p.after;
      if (path !== undefined && path !== folder.path) {
        folder.path = path;
        folder.displayPath = this.display(path);
        folder.name = path.split("/").pop() ?? path;
        folder.screenshots = false;
        const client = this.service.records.get(folder.clientId);
        if (client) client.name = clientName(folder.name);
      }
      return { folder: { ...folder } };
    },

    "inbox.removeFolder": (
      _: Context,
      p: ParamsOf<"inbox.removeFolder">,
    ): ResultOf<"inbox.removeFolder"> => {
      const folder = this.get(p.id);
      this.writable();
      this.entries = this.entries.filter((f) => f.id !== folder.id);
      // Its client record stays, so the activity keeps naming what it added.
      this.removed.set(folder.id, folder);
      return { folder: { ...folder } };
    },

    "inbox.restoreFolder": (
      _: Context,
      p: ParamsOf<"inbox.restoreFolder">,
    ): ResultOf<"inbox.restoreFolder"> => {
      const folder = this.removed.get(p.id);
      if (!folder) {
        throw new MockError("NOT_FOUND", `no folder ${p.id} removed in this run`, { id: p.id });
      }
      const again =
        folder.kind === "phone"
          ? this.entries.some((f) => f.kind === "phone")
          : this.entries.some((f) => f.path === folder.path);
      if (again) refuse("CONFLICT", "already_watched");
      if (folder.kind === "folder" && this.folders().length >= MAX_WATCHED_FOLDERS) {
        refuse("INVALID", "too_many_folders");
      }
      this.writable();
      this.removed.delete(folder.id);
      this.entries.push(folder);
      return { folder: { ...folder } };
    },
  };
}
