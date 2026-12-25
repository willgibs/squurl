// What the real core makes of a saved file, so the mock gives each kind the same answer: the kind
// and type it records when the file is added (LibraryStore.kind(for:ext:)), then what its ingest
// probe finds in the bytes (MediaProbe.probe, IngestPipeline.probe): the kind a picture or video
// really is, its size, and whether a preview can be made. The real core decodes; the mock reads
// headers (PNG, GIF, JPEG, WebP, PDF, MP4 and QuickTime), which is what the stories and the
// conformance scenarios send.
import { LINK_PICTURE_MAX_SIDE } from "@squurl/api/limits";
import type { ItemKind } from "@squurl/api/types";
import { isLocked, readPdf } from "./pdf.ts";

/** Video containers the system may have no movie type for: videos by their name. */
const CONTAINERS: Record<string, string> = {
  mkv: "video/x-matroska",
  webm: "video/webm",
  flv: "video/x-flv",
  wmv: "video/x-ms-wmv",
  ogv: "video/ogg",
  m2ts: "video/mp2t",
};

/** Types the system knows by extension: their kind and MIME type ("" when it names none). */
const EXT: Record<string, [ItemKind, string]> = {
  png: ["image", "image/png"],
  jpg: ["image", "image/jpeg"],
  jpeg: ["image", "image/jpeg"],
  gif: ["gif", "image/gif"],
  webp: ["image", "image/webp"],
  heic: ["image", "image/heic"],
  heif: ["image", "image/heif"],
  avif: ["image", "image/avif"],
  tiff: ["image", "image/tiff"],
  bmp: ["image", "image/bmp"],
  psd: ["image", "image/vnd.adobe.photoshop"],
  svg: ["image", "image/svg+xml"],
  mp4: ["video", "video/mp4"],
  m4v: ["video", "video/x-m4v"],
  mov: ["video", "video/quicktime"],
  ogm: ["video", "video/ogg"],
  pdf: ["file", "application/pdf"],
  txt: ["file", "text/plain"],
  zip: ["file", "application/zip"],
  json: ["file", "application/json"],
  html: ["file", "text/html"],
  mp3: ["file", "audio/mpeg"],
  m4a: ["file", "audio/mp4"],
  wav: ["file", "audio/wav"],
};
/** Images ImageIO decodes: a file named as one that is not one fails. (An SVG is drawn: `svgSize`.) */
const DECODED = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "heic",
  "heif",
  "avif",
  "tiff",
  "bmp",
  "psd",
]);
const AUDIO = new Set(["mp3", "m4a", "wav"]);

/** The extension a MIME type gives, as the system names it: undefined for a type it does not know. */
function extOfMime(mime: string): string | undefined {
  const m = mime.toLowerCase();
  if (m === "image/jpg") return "jpeg";
  for (const [ext, [, named]] of Object.entries(EXT)) if (named === m && ext !== "jpg") return ext;
  for (const [ext, named] of Object.entries(CONTAINERS))
    if (named === m && ext !== "mkv") return ext;
  return undefined;
}

/** Where ingest left a file with no preview: none can be made, or making one failed. */
export type Ingest = "no_preview" | "failed";

export interface Probed {
  kind: ItemKind;
  mime?: string;
  width: number;
  height: number;
  duration?: number;
  ingest?: Ingest;
}

/** The kind a file of this extension is added as (videos in containers by their name). */
export function kindOfExt(ext: string): ItemKind {
  return CONTAINERS[ext] ? "video" : (EXT[ext]?.[0] ?? "file");
}

/** The MIME type the system names for an extension. */
export function mimeOfExt(ext: string): string | undefined {
  return EXT[ext]?.[1] || CONTAINERS[ext];
}

export function extOf(name: string | undefined): string {
  const dot = name?.lastIndexOf(".") ?? -1;
  return name && dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/**
 * A data input: added by its MIME type (or its name's extension), then probed by its bytes. What
 * another app calls a video is a picture all the same if its bytes are one (`isFromElsewhere`).
 */
export function probeData(
  bytes: Uint8Array,
  mime: string,
  fileName?: string,
  isFromElsewhere = false,
): Probed {
  const known = extOfMime(mime);
  // The type's own extension, else the name's (application/octet-stream and unknown types have none).
  const ext = known ?? extOf(fileName);
  const kind = CONTAINERS[ext] ? "video" : known ? kindOfExt(known) : "file";
  const failed: Probed = { kind, mime, width: 0, height: 0, ingest: "failed" };
  const named = EXT[ext];
  const image = imageInfo(bytes);
  // A picture that is called a PDF is a picture.
  const calledPdf = ext === "pdf" && !image;
  if (calledPdf || ascii(bytes, 0, 1024).includes("%PDF-")) {
    // One that opens only with a password is kept as a file with no preview.
    if (isLocked(ascii(bytes, 0, bytes.length)))
      return { kind, mime: "application/pdf", width: 0, height: 0, ingest: "no_preview" };
    const page = pdfPage(bytes);
    if (page) return { kind, mime: "application/pdf", ...page };
    if (calledPdf) return failed;
  }
  if (image) {
    const { animated, ...rest } = image;
    return {
      ...rest,
      kind: animated ? "gif" : kind === "file" || isFromElsewhere ? "image" : kind,
    };
  }
  const markup = ext === "svg" ? new TextDecoder().decode(bytes) : "";
  if (/^\s*</.test(markup)) {
    const size = svgSize(markup);
    return size ? { kind, mime: "image/svg+xml", ...size } : failed;
  }
  const namedVideo = named?.[0] === "video" || (CONTAINERS[ext] !== undefined && ext !== "mkv");
  const namedImage = DECODED.has(ext);
  if (namedVideo || namedImage || CONTAINERS[ext] || ext === "" || AUDIO.has(ext)) {
    const video = movieInfo(bytes);
    const videoMime = mimeOfExt(ext);
    if (video && video.width > 0)
      return { kind: "video", mime: videoMime ?? "video/mp4", ...video };
    if (video)
      return {
        kind,
        ...(videoMime ? { mime: videoMime } : {}),
        width: 0,
        height: 0,
        ingest: "no_preview",
      };
    if (namedVideo) return failed;
  }
  if (namedImage) return failed;
  return {
    kind,
    mime: mimeOfExt(ext) ?? "application/octet-stream",
    width: 0,
    height: 0,
    ingest: "no_preview",
  };
}

/** The stills a link carries, by what their bytes are. */
const LINK_PICTURES = new Set(["image/png", "image/jpeg", "image/webp"]);

/** A picture sent with a link, by its bytes; undefined for what a link cannot carry. */
export function probeLinkPicture(
  bytes: Uint8Array,
): { mime: string; width: number; height: number } | undefined {
  const image = imageInfo(bytes);
  if (!image || image.animated || !LINK_PICTURES.has(image.mime)) return undefined;
  const { mime, width, height } = image;
  const long = Math.max(width, height);
  if (Math.min(width, height) < 1 || long > LINK_PICTURE_MAX_SIDE) return undefined;
  return { mime, width, height };
}

/**
 * The size an SVG is drawn at, as WebKit has it in a view of 512 by 512: its own in px, else its
 * viewBox's shape as large as fits, else 300 by 150. Undefined for one that is cut short or holds
 * nothing. Of what else can be wrong with one the mock knows nothing.
 */
function svgSize(markup: string): { width: number; height: number } | undefined {
  const root = /<svg\b([^>]*[^/])>[\s\S]*<\w[\s\S]*<\/svg>\s*$/.exec(markup)?.[1];
  if (root === undefined) return undefined;
  const side = (name: string) =>
    Number(new RegExp(`\\s${name}=["']([\\d.]+)(?:px)?["']`).exec(root)?.[1] ?? 0);
  const [w, h] = [side("width"), side("height")];
  if (w && h) return { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) };
  const box = /\sviewBox=["'][-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)["']/.exec(root);
  const [bw, bh] = [Number(box?.[1] ?? 0), Number(box?.[2] ?? 0)];
  if (!bw || !bh) return { width: 300, height: 150 };
  const by = 512 / Math.max(bw, bh);
  return { width: Math.max(1, Math.floor(bw * by)), height: Math.max(1, Math.floor(bh * by)) };
}

function ascii(bytes: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...bytes.subarray(from, Math.min(to, bytes.length)));
}

const u16le = (b: Uint8Array, i: number) => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
const u16 = (b: Uint8Array, i: number) => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
const u32 = (b: Uint8Array, i: number) => ((u16(b, i) << 16) | u16(b, i + 2)) >>> 0;

/**
 * A picture ImageIO reads, by its header: its size, MIME type and whether it moves. As the real
 * core (MediaProbe.image), the size is what the picture shows, its orientation applied: a TIFF's
 * Orientation tag or a HEIF's rotation of a quarter or three turns swaps width and height.
 */
function imageInfo(
  b: Uint8Array,
): { width: number; height: number; mime: string; animated: boolean } | undefined {
  if (b.length >= 24 && u32(b, 0) === 0x89504e47) {
    // An animated PNG says so in an acTL chunk before its first IDAT.
    const head = ascii(b, 0, Math.min(b.length, 4096));
    const animated = head.includes("acTL") && head.indexOf("acTL") < head.indexOf("IDAT");
    return { width: u32(b, 16), height: u32(b, 20), mime: "image/png", animated };
  }
  if (b.length >= 10 && ascii(b, 0, 3) === "GIF") {
    return {
      width: u16le(b, 6),
      height: u16le(b, 8),
      mime: "image/gif",
      animated: gifFrames(b) > 1,
    };
  }
  if (b.length >= 4 && u16(b, 0) === 0xffd8) {
    for (let i = 2; i + 9 < b.length; ) {
      if (b[i] !== 0xff) return undefined;
      const marker = b[i + 1] ?? 0;
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        return { width: u16(b, i + 7), height: u16(b, i + 5), mime: "image/jpeg", animated: false };
      }
      i += 2 + u16(b, i + 2);
    }
    return undefined;
  }
  if (b.length >= 30 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") {
    const chunk = ascii(b, 12, 16);
    const at = (i: number) => b[i] ?? 0;
    if (chunk === "VP8X") {
      const w = 1 + (at(24) | (at(25) << 8) | (at(26) << 16));
      const h = 1 + (at(27) | (at(28) << 8) | (at(29) << 16));
      return { width: w, height: h, mime: "image/webp", animated: (at(20) & 0x02) !== 0 };
    }
    if (chunk === "VP8 ")
      return {
        width: u16le(b, 26) & 0x3fff,
        height: u16le(b, 28) & 0x3fff,
        mime: "image/webp",
        animated: false,
      };
    if (chunk === "VP8L") {
      const bits = at(21) | (at(22) << 8) | (at(23) << 16) | (at(24) << 24);
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >> 14) & 0x3fff) + 1,
        mime: "image/webp",
        animated: false,
      };
    }
  }
  if (b.length >= 26 && ascii(b, 0, 2) === "BM") {
    // The DIB header: an OS/2 one (12 bytes) has 16-bit sizes; a negative height is top-down.
    const os2 = u32le(b, 14) === 12;
    const width = os2 ? u16le(b, 18) : Math.abs(u32le(b, 18) | 0);
    const height = os2 ? u16le(b, 20) : Math.abs(u32le(b, 22) | 0);
    return sized(width, height, "image/bmp");
  }
  // Photoshop, version 1 only (a PSB is version 2): height, then width.
  if (b.length >= 26 && ascii(b, 0, 4) === "8BPS" && u16(b, 4) === 1)
    return sized(u32(b, 18), u32(b, 14), "image/vnd.adobe.photoshop");
  return tiffInfo(b) ?? heifInfo(b);
}

const u32le = (b: Uint8Array, i: number) => ((u16le(b, i + 2) << 16) | u16le(b, i)) >>> 0;

function sized(width: number, height: number, mime: string, turned = false) {
  if (width < 1 || height < 1) return undefined;
  return turned
    ? { width: height, height: width, mime, animated: false }
    : { width, height, mime, animated: false };
}

/** A TIFF's first image: ImageWidth, ImageLength and Orientation from its first directory. */
function tiffInfo(b: Uint8Array) {
  const le = ascii(b, 0, 4) === "II*\0";
  if (!le && ascii(b, 0, 4) !== "MM\0*") return undefined;
  const short = (i: number) => (le ? u16le(b, i) : u16(b, i));
  const long = (i: number) => (le ? u32le(b, i) : u32(b, i));
  const dir = long(4);
  const tags = new Map<number, number>();
  for (let n = 0, count = short(dir); n < count && dir + 2 + n * 12 + 12 <= b.length; n++) {
    const at = dir + 2 + n * 12;
    // A SHORT sits in the first two bytes of the value; a LONG fills it.
    tags.set(short(at), short(at + 2) === 3 ? short(at + 8) : long(at + 8));
  }
  const orientation = tags.get(274) ?? 1;
  return sized(tags.get(256) ?? 0, tags.get(257) ?? 0, "image/tiff", orientation >= 5);
}

/**
 * A HEIF (HEIC) or AVIF still: the brand names the type, and the primary item's `ispe` its size,
 * turned by its `irot`. The boxes are walked from the start; the pixels are never read.
 */
function heifInfo(b: Uint8Array) {
  if (ascii(b, 4, 8) !== "ftyp") return undefined;
  const ftypEnd = Math.min(u32(b, 0), b.length);
  const brands = new Set<string>();
  for (let i = 8; i + 4 <= ftypEnd; i += 4) if (i !== 12) brands.add(ascii(b, i, i + 4));
  const major = ascii(b, 8, 12);
  const avif = major === "avif" || major === "avis" || (!/^he/.test(major) && brands.has("avif"));
  const heic = ["heic", "heix", "heim", "heis"].some((brand) => brands.has(brand));
  if (!avif && !heic && !brands.has("mif1")) return undefined;
  const mime = avif ? "image/avif" : heic ? "image/heic" : "image/heif";
  // [type, start of its contents, end] for each box between `from` and `to`.
  const boxes = (from: number, to: number): [string, number, number][] => {
    const found: [string, number, number][] = [];
    for (let i = from; i + 8 <= to; ) {
      let size = u32(b, i);
      let head = 8;
      if (size === 1) [size, head] = [u32(b, i + 8) * 2 ** 32 + u32(b, i + 12), 16];
      else if (size === 0) size = to - i;
      if (size < head) break;
      found.push([ascii(b, i + 4, i + 8), i + head, Math.min(i + size, to)]);
      i += size;
    }
    return found;
  };
  const meta = boxes(0, b.length).find(([type]) => type === "meta");
  if (!meta) return undefined;
  const inMeta = boxes(meta[1] + 4, meta[2]);
  const pitm = inMeta.find(([type]) => type === "pitm");
  const iprp = inMeta.find(([type]) => type === "iprp");
  if (!pitm || !iprp) return undefined;
  const primary = b[pitm[1]] === 0 ? u16(b, pitm[1] + 4) : u32(b, pitm[1] + 4);
  const inIprp = boxes(iprp[1], iprp[2]);
  const ipco = inIprp.find(([type]) => type === "ipco");
  if (!ipco) return undefined;
  const properties = boxes(ipco[1], ipco[2]);
  // The primary item's properties, by their 1-based place in ipco.
  const mine = new Set<number>();
  for (const [type, start] of inIprp) {
    if (type !== "ipma") continue;
    const version = b[start] ?? 0;
    const wide = ((b[start + 3] ?? 0) & 1) === 1;
    let at = start + 8;
    for (let n = 0, entries = u32(b, start + 4); n < entries && at < b.length; n++) {
      const item = version < 1 ? u16(b, at) : u32(b, at);
      at += version < 1 ? 2 : 4;
      const count = b[at++] ?? 0;
      for (let k = 0; k < count; k++, at += wide ? 2 : 1) {
        if (item === primary) mine.add(wide ? u16(b, at) & 0x7fff : (b[at] ?? 0) & 0x7f);
      }
    }
  }
  const own = (name: string) => properties.find(([type], n) => type === name && mine.has(n + 1));
  const ispe = own("ispe");
  if (!ispe) return undefined;
  const irot = own("irot");
  const turned = irot !== undefined && ((b[irot[1]] ?? 0) & 1) === 1;
  return sized(u32(b, ispe[1] + 4), u32(b, ispe[1] + 8), mime, turned);
}

/** Image descriptors in a GIF, walking its blocks. */
function gifFrames(b: Uint8Array): number {
  const flags = b[10] ?? 0;
  let i = 13 + (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0);
  let frames = 0;
  const skipSubBlocks = () => {
    while (i < b.length && b[i] !== 0) i += (b[i] ?? 0) + 1;
    i++;
  };
  while (i < b.length) {
    const block = b[i];
    if (block === 0x2c) {
      frames++;
      const local = b[i + 9] ?? 0;
      i += 10 + (local & 0x80 ? 3 << ((local & 7) + 1) : 0) + 1;
      skipSubBlocks();
    } else if (block === 0x21) {
      i += 2;
      skipSubBlocks();
    } else break;
  }
  return frames;
}

/** The first page's size in points, its crop box first, turned when the page is. */
function pdfPage(b: Uint8Array): { width: number; height: number } | undefined {
  const own = readPdf(b)?.pages[0];
  if (own) return { width: Math.round(own.width), height: Math.round(own.height) };
  const text = ascii(b, 0, b.length);
  const box =
    /\/(?:CropBox|MediaBox)\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]/.exec(text);
  if (!box) return undefined;
  const [x0, y0, x1, y1] = box.slice(1).map(Number) as [number, number, number, number];
  let [width, height] = [Math.round(Math.abs(x1 - x0)), Math.round(Math.abs(y1 - y0))];
  if (width < 1 || height < 1) return undefined;
  const rotate = /\/Rotate\s+(-?\d+)/.exec(text);
  if (rotate && Number(rotate[1]) % 180 !== 0) [width, height] = [height, width];
  return { width, height };
}

/**
 * An MP4 or QuickTime file (an ftyp box first): its first video track's size (turned when the
 * track is) and its length in seconds; a width of 0 when it has no video track (sound only).
 */
function movieInfo(
  b: Uint8Array,
): { width: number; height: number; duration?: number } | undefined {
  if (ascii(b, 4, 8) !== "ftyp") return undefined;
  const found: { width: number; height: number; duration?: number } = { width: 0, height: 0 };
  const walk = (from: number, to: number, video: { tkhd?: number; end?: number }) => {
    for (let i = from; i + 8 <= to; ) {
      const size = u32(b, i);
      const type = ascii(b, i + 4, i + 8);
      const end = size >= 8 ? Math.min(i + size, to) : to;
      if (type === "mvhd") {
        const v1 = b[i + 8] === 1;
        const scale = u32(b, i + (v1 ? 28 : 20));
        const length = v1 ? u32(b, i + 32) * 2 ** 32 + u32(b, i + 36) : u32(b, i + 24);
        if (scale > 0) found.duration = length / scale;
      } else if (type === "tkhd") {
        video.tkhd = i;
        video.end = end;
      } else if (
        type === "hdlr" &&
        ascii(b, i + 16, i + 20) === "vide" &&
        found.width === 0 &&
        video.end
      ) {
        const e = video.end;
        const [a, c] = [u32(b, e - 44) | 0, u32(b, e - 40) | 0];
        const [w, h] = [u32(b, e - 8) / 65536, u32(b, e - 4) / 65536];
        [found.width, found.height] =
          a === 0 && c !== 0 ? [Math.round(h), Math.round(w)] : [Math.round(w), Math.round(h)];
      } else if (type === "moov" || type === "mdia") {
        walk(i + 8, end, video);
      } else if (type === "trak") {
        walk(i + 8, end, {});
      }
      i = end;
    }
  };
  walk(0, b.length, {});
  return found;
}
