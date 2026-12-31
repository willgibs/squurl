// Somebody's own pictures, out of a drop or a file dialog. Only the files are named here, nothing is
// read yet: the demo's worker does that, in the tab (@squurl/core-mock/sample).

/** So many are taken at a time. A tab has to read them all before it shows the first. */
export const MOST = 300;
/** A larger file is no picture somebody collects. */
const LARGEST = 60_000_000;
/** Of a folder that holds a whole disk, this many files are looked at. */
const LOOKED = 5000;
const PICTURE = /\.(jpe?g|png|webp|gif|avif|heic|heif|bmp|svg)$/i;

export interface Own {
  name: string;
  /** The newest first, at most `MOST`. */
  files: File[];
  /** So many there were. */
  of: number;
}

/** Of these files the pictures; null where there is none. */
export function ownOf(files: Iterable<File>, name: string): Own | null {
  const pictures = [...files]
    .filter((f) => (f.type.startsWith("image/") || PICTURE.test(f.name)) && f.size <= LARGEST)
    .sort((a, b) => b.lastModified - a.lastModified);
  if (pictures.length === 0) return null;
  return { name, files: pictures.slice(0, MOST), of: pictures.length };
}

/** What a drop carries, asked as it lands: afterwards it is gone. */
export interface Dropped {
  entries: FileSystemEntry[];
  /** Files that are in no folder the browser knows of. */
  loose: File[];
}
export function droppedOf(data: DataTransfer | null): Dropped {
  const out: Dropped = { entries: [], loose: [] };
  for (const item of data?.items ?? []) {
    if (item.kind !== "file") continue;
    const entry = item.webkitGetAsEntry();
    const file = entry ? null : item.getAsFile();
    if (entry) out.entries.push(entry);
    else if (file) out.loose.push(file);
  }
  return out;
}

/** The pictures among what was dropped, also in the folders within folders. */
export async function picturesIn({ entries, loose }: Dropped): Promise<Own | null> {
  const files = [...loose];
  let looked = 0;
  const look = async (entry: FileSystemEntry): Promise<void> => {
    if (looked++ > LOOKED) return;
    // Hidden ones are not somebody's pictures, and a library of an app is its own.
    if (entry.name.startsWith(".") || /\.(photoslibrary|app)$/i.test(entry.name)) return;
    if (entry.isFile) {
      const file = await new Promise<File | null>((found) =>
        (entry as FileSystemFileEntry).file(found, () => found(null)),
      );
      if (file) files.push(file);
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // It gives a hundred at a time, and none at its end.
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((found) =>
        reader.readEntries(found, () => found([])),
      );
      if (some.length === 0) break;
      for (const one of some) await look(one);
    }
  };
  for (const entry of entries) await look(entry);
  const [first] = entries;
  return ownOf(files, first?.isDirectory && !entries[1] ? first.name : "Your pictures");
}
