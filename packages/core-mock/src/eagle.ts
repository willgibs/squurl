// A library of the app Eagle on the mock's disk (packages/api README, "An Eagle library"): what its
// JSON says of the files in it. The real core reads the same from a real disk, with more care.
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
}

type Json = Record<string, unknown>;
interface Folder {
  name: string;
  place: string[];
  isLocked: boolean;
}

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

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

/** What is in it; null when its list of folders cannot be read. */
export function readEagle(path: string, disk: ReadonlyMap<string, MockFile>): EagleLibrary | null {
  const head = parsed(disk.get(`${path}/metadata.json`));
  if (!head || !Array.isArray(head.folders)) return null;
  const folders = new Map<string, Folder>();
  const walk = (rows: unknown[], above?: Folder): void => {
    for (const row of rows) {
      if (!isObject(row)) continue;
      const name = text(row.name) || "Folder";
      const folder = {
        name,
        place: above && above.place.length > 1 ? above.place : [...(above?.place ?? []), name],
        isLocked: above?.isLocked === true || text(row.password) !== "",
      };
      if (typeof row.id === "string") folders.set(row.id, folder);
      walk(list(row.children), folder);
    }
  };
  walk(head.folders);
  const count = (rows: unknown[]): number =>
    rows.reduce<number>((n, row) => n + (isObject(row) ? 1 + count(list(row.children)) : 0), 0);
  const library: EagleLibrary = {
    items: [],
    places: [...folders.values()].map((folder) => folder.place),
    smartFolders: count(list(head.smartFolders)),
    trashed: 0,
    locked: 0,
    cloud: 0,
    unreadable: 0,
  };
  const inside = new Map<string, MockFile[]>();
  for (const [name, file] of disk) {
    const own = name.startsWith(`${path}/images/`) && name.slice(path.length + 8).split("/");
    if (own && own.length === 2 && /\.info$/i.test(own[0] as string))
      inside.set(own[0] as string, [...(inside.get(own[0] as string) ?? []), file]);
  }
  for (const files of inside.values()) {
    const record = files.find((file) => nameOf(file) === "metadata.json");
    const row = parsed(record);
    if (record?.cloud) library.cloud++;
    else if (!row) library.unreadable++;
    else if (row.isDeleted === true) library.trashed++;
    else take(library, folders, row, files);
  }
  return library;
}

function take(
  library: EagleLibrary,
  folders: ReadonlyMap<string, Folder>,
  row: Json,
  files: readonly MockFile[],
): void {
  const folderIds = list(row.folders)
    .map(String)
    .filter((id) => folders.has(id));
  const own = folderIds.map((id) => folders.get(id) as Folder);
  if (own.some((folder) => folder.isLocked)) {
    library.locked++;
    return;
  }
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
    library.unreadable++;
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
