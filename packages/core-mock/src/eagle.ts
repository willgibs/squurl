// A library of the app Eagle on the mock's disk (packages/api README, "An Eagle library"): what its
// JSON says of the files in it. The real core reads the same from a real disk, with more care.
import { kindOfExt } from "./media.ts";
import type { MockFile } from "./moves.ts";

export interface EagleItem {
  file: MockFile;
  /** The file's name, as Eagle gives it. */
  name: string;
  /** The names of each folder it is filed in, the outer one first, at most two; none for no folder. */
  places: string[][];
  folderIds: string[];
  /** The name of the first of its folders. */
  folder: string | undefined;
  title?: string;
  note?: string;
  sourceUrl?: string;
  tags: string[];
  stars: number;
  hasComments: boolean;
  /** When it came into Eagle. */
  date?: number;
}

export interface EagleLibrary {
  items: EagleItem[];
  /** The places of all folders, in their order. */
  places: string[][];
  smartFolders: number;
  trashed: number;
  locked: number;
  cloud: number;
  /** Items whose record or file cannot be read. */
  unreadable: number;
  /** Bookmarks, and other items without a file of a kind that comes in. */
  other: number;
  /** Why an item is hidden, by its folder. */
  hidden: Map<string, "trashed" | "locked">;
}

type Json = Record<string, unknown>;
interface Folder {
  name: string;
  place: string[];
}
interface Folders {
  byId: Map<string, Folder>;
  /** Those with a password, and those within them. */
  locked: Set<string>;
  /** False when a part of the list has a shape it cannot have. */
  isWhole: boolean;
  places: string[][];
}

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
/** An id to compare: whatever its capitals, and also one that was written as a number. */
const idOf = (value: unknown): string | null => {
  if (typeof value === "string") return value.trim().toLowerCase() || null;
  if (typeof value === "number") return String(value);
  return isObject(value) ? idOf(value.id) : null;
};
/** What is no clear no is a yes: it is asked of what hides an item. */
const isSo = (value: unknown): boolean =>
  typeof value === "string"
    ? !["", "0", "false", "no"].includes(value.trim().toLowerCase())
    : value !== undefined && value !== null && value !== false && value !== 0;
const isLocked = (password: unknown): boolean =>
  typeof password === "string"
    ? password !== ""
    : password !== undefined && password !== null && password !== false && password !== 0;

function parsed(file: MockFile | undefined): Json | null {
  if (!file || file.cloud) return null;
  try {
    const value: unknown = JSON.parse(file.text ?? "");
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Whether a folder of the mock's disk is one: by its name, its list of folders and its pictures. One
 * whose list is gone is known by the folders of its items.
 */
export function isEagle(path: string, disk: ReadonlyMap<string, MockFile>): boolean {
  if (!/\.library$/i.test(path)) return false;
  const inside = [...disk.keys()].filter((name) => name.startsWith(`${path}/images/`));
  return disk.has(`${path}/metadata.json`)
    ? inside.length > 0
    : inside.some((name) => /^[^/]*\.info\//i.test(name.slice(path.length + 8)));
}

/** Whether a folder is that of one item in such a library. */
export const isEagleItem = (path: string, disk: ReadonlyMap<string, MockFile>): boolean =>
  /\.info$/i.test(path) && disk.has(`${path}/metadata.json`);

function foldersOf(rows: unknown[]): Folders {
  const all: Folders = { byId: new Map(), locked: new Set(), isWhole: true, places: [] };
  const inside = new Map<string, string[]>();
  const walk = (rows: unknown[], outer: string | null, above: string[], locked: boolean): void => {
    for (const row of rows) {
      if (!isObject(row)) {
        all.isWhole = false;
        continue;
      }
      const name = text(row.name) || "Folder";
      const place = above.length > 1 ? above : [...above, name];
      const hides = locked || isLocked(row.password);
      const id = idOf(row.id);
      all.places.push(place);
      if (id === null) all.isWhole = false;
      else {
        if (!all.byId.has(id)) all.byId.set(id, { name, place });
        if (hides) all.locked.add(id);
        if (outer !== null) inside.set(outer, [...(inside.get(outer) ?? []), id]);
      }
      if (Array.isArray(row.children)) walk(row.children, id ?? outer, place, hides);
      else if (row.children !== undefined && row.children !== null) all.isWhole = false;
    }
  };
  walk(rows, null, [], false);
  // An id that stands twice: what either of the two hides stays hidden, with all within both. What
  // is added to a set while it is gone through has its turn as well.
  for (const id of all.locked) for (const one of inside.get(id) ?? []) all.locked.add(one);
  return all;
}

/** Why an item stays out, by its record and the list; null for one that is there to be seen. */
function hidden(row: Json, folders: Folders): "trashed" | "locked" | "unreadable" | null {
  if (isSo(row.isDeleted)) return "trashed";
  const { ids, isClear } = filed(row);
  if (ids.some((id) => folders.locked.has(id))) return "locked";
  const isUnclear = folders.isWhole
    ? !isClear && folders.locked.size > 0
    : !isClear || ids.some((id) => !folders.byId.has(id));
  return isUnclear ? "unreadable" : null;
}

function filed(row: Json): { ids: string[]; isClear: boolean } {
  const all = (Array.isArray(row.folders) ? row.folders : [row.folders]).filter(
    (one) => one !== undefined && one !== null && one !== "",
  );
  const ids = all.map(idOf).filter((id) => id !== null);
  return { ids, isClear: ids.length === all.length };
}

/** What is in it; null when its list of folders cannot be read. */
export function readEagle(path: string, disk: ReadonlyMap<string, MockFile>): EagleLibrary | null {
  const head = parsed(disk.get(`${path}/metadata.json`));
  if (!head || !Array.isArray(head.folders)) return null;
  const folders = foldersOf(head.folders);
  const count = (rows: unknown[]): number =>
    rows.reduce<number>((n, row) => n + (isObject(row) ? 1 + count(list(row.children)) : 0), 0);
  const library: EagleLibrary = {
    items: [],
    places: folders.places,
    smartFolders: count(list(head.smartFolders)),
    trashed: 0,
    locked: 0,
    cloud: 0,
    unreadable: 0,
    other: 0,
    hidden: new Map(),
  };
  const inside = new Map<string, MockFile[]>();
  for (const [name, file] of disk) {
    const own = name.startsWith(`${path}/images/`) && name.slice(path.length + 8).split("/");
    if (own && own.length === 2 && /\.info$/i.test(own[0] as string))
      inside.set(own[0] as string, [...(inside.get(own[0] as string) ?? []), file]);
  }
  for (const [folder, files] of inside) {
    const record = files.find((file) => nameOf(file) === "metadata.json");
    const row = parsed(record);
    if (record?.cloud) library.cloud++;
    else if (!row) library.unreadable++;
    else {
      const why = hidden(row, folders);
      if (why) library[why]++;
      if (why && why !== "unreadable") library.hidden.set(folder, why);
      if (!why) take(library, folders.byId, row, files);
    }
  }
  return library;
}

function take(
  library: EagleLibrary,
  folders: ReadonlyMap<string, Folder>,
  row: Json,
  files: readonly MockFile[],
): void {
  const folderIds = filed(row).ids.filter((id) => folders.has(id));
  const own = folderIds.map((id) => folders.get(id) as Folder);
  const originals = files.filter((f) => !/^metadata\.json$|_thumbnail\.png$/i.test(nameOf(f)));
  const name = `${text(row.name)}.${text(row.ext)}`;
  const sameKind = originals.filter((f) =>
    nameOf(f)
      .toLowerCase()
      .endsWith(`.${text(row.ext)}`),
  );
  const file =
    originals.find((f) => nameOf(f) === name) ?? (sameKind.length === 1 ? sameKind[0] : undefined);
  if (!file) {
    const kind = kindOfExt(text(row.ext).toLowerCase());
    library[kind === "image" || kind === "gif" || kind === "video" ? "unreadable" : "other"]++;
    return;
  }
  const sourceUrl = text(row.url);
  const note = text(row.annotation);
  const date = Number(row.modificationTime);
  library.items.push({
    file,
    name,
    places: [...new Map(own.map((f) => [f.place.join("\n"), f.place])).values()],
    folderIds,
    folder: own[0]?.name,
    ...(text(row.name) && nameOf(file) !== name ? { title: text(row.name) } : {}),
    ...(note ? { note } : {}),
    ...(/^https?:\/\/[^/?#\\\s]/.test(sourceUrl) ? { sourceUrl } : {}),
    tags: list(row.tags).map(text).filter(Boolean),
    stars: [1, 2, 3, 4, 5].includes(row.star as number) ? (row.star as number) : 0,
    hasComments: list(row.comments).length > 0,
    ...(date > 0 ? { date } : {}),
  });
}

const nameOf = (file: MockFile): string => file.path.split("/").pop() as string;
