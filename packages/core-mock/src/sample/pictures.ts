// Pictures somebody hands to the sample library's worker: read here, in the tab, and sent nowhere.
// Drawn small for their colors, and at a card's size so that the page never holds a whole one.
import type { GivenItem, GivenLibrary } from "../fixtures.ts";
import { apart, LOOK_SIDE, type Look, lookAt, walk } from "../look.ts";

/** As wide as the grid's own pictures of the samples. */
const PREVIEW = 640;
/** So many are read at once: a whole photograph is large while it is drawn. */
const HANDS = 3;

export interface Read extends Look {
  width: number;
  height: number;
}

function drawn(whole: ImageBitmap, scale: number): OffscreenCanvasRenderingContext2D {
  const size = (v: number) => Math.max(1, Math.round(v * scale));
  const canvas = new OffscreenCanvas(size(whole.width), size(whole.height));
  const at = canvas.getContext("2d", { willReadFrequently: true });
  if (!at) throw new Error("no canvas");
  at.imageSmoothingQuality = "high";
  at.drawImage(whole, 0, 0, canvas.width, canvas.height);
  return at;
}

function look(whole: ImageBitmap): Read {
  const { width, height } = whole;
  // A long page is looked at whole, however thin that makes it.
  const small = drawn(whole, LOOK_SIDE / Math.max(width, height));
  const { width: w, height: h } = small.canvas;
  return { ...lookAt(small.getImageData(0, 0, w, h)), width, height };
}

/** Draws a picture whole for as long as `use` takes; null for what cannot be drawn here. */
async function using<T>(file: Blob, use: (whole: ImageBitmap) => T): Promise<Awaited<T> | null> {
  let whole: ImageBitmap | undefined;
  try {
    whole = await createImageBitmap(file);
    return await use(whole);
  } catch {
    return null;
  } finally {
    whole?.close();
  }
}

/** What a picture looks like, or null for what this browser cannot draw. */
export const readLook = (file: Blob): Promise<Read | null> => using(file, look);

/** The same, and the picture as wide as a card. */
const readBoth = (file: Blob): Promise<{ read: Read; preview: Blob } | null> =>
  using(file, async (whole) => {
    const { canvas } = drawn(whole, Math.min(1, PREVIEW / whole.width));
    const preview = await canvas.convertToBlob({ type: "image/webp", quality: 0.82 });
    return { read: look(whole), preview };
  });

/**
 * A library of these files, those that are pictures here; each one's `file` is its place among them.
 * `told` hears of each as it was read, null for one that was not.
 */
export async function libraryOf(
  files: readonly File[],
  told: (at: number, color: number | null, preview: Blob | null) => void,
): Promise<GivenLibrary> {
  const now = Date.now();
  const reads: (Read | null)[] = files.map(() => null);
  let next = 0;
  const hand = async () => {
    while (next < files.length) {
      const at = next++;
      const both = await readBoth(files[at] as File);
      reads[at] = both?.read ?? null;
      told(at, both?.read.color ?? null, both?.preview ?? null);
    }
  };
  await Promise.all(Array.from({ length: HANDS }, hand));

  const kept = files.flatMap((file, at) => {
    const read = reads[at];
    return read ? [{ file, at, read }] : [];
  });
  const items = kept.map(
    ({ file, at, read: { width, height, color, palette } }): GivenItem => ({
      file: String(at),
      title: file.name.replace(/\.[^.]+$/, ""),
      fileName: file.name,
      age: Math.max(0, now - file.lastModified),
      ...{ width, height, color, palette },
    }),
  );
  const looks = kept.map(({ read }) => read);
  const distances = looks.map((a, i) => looks.slice(0, i).map((b) => apart(a, b)));
  const far = (a: number, b: number) =>
    a === b ? 0 : (distances[Math.max(a, b)]?.[Math.min(a, b)] as number);
  return { collections: [], items, apart: distances, likeness: walk(looks.length, far) };
}
