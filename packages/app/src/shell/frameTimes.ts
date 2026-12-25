// When each frame of a video begins, read from the file's own index. A page is told the time of a
// frame only while that frame is drawn, and cannot ask which one comes next: without this, "the next
// frame" of a film whose rate varies is a guess.
//
// An MP4 or a MOV says it in one table (`moov`), or, recorded in pieces, in one for each piece
// (`moof`): a few small reads, whatever its length. A WebM has no such table, so its blocks are gone
// through from end to end. The file is a stranger's: every size in it is checked before it is
// believed, and what does not add up is no index at all (null).

/** The frames of a video in the order they are seen. */
export interface FrameTimes {
  /** When each begins, in seconds. */
  readonly at: Float64Array;
  /** When the last one is over. */
  readonly end: number;
}

/** Reads `length` bytes from `from` on, or as many as there are, and says how long the file is. */
export type ReadBytes = (
  from: number,
  length: number,
) => Promise<{ bytes: Uint8Array; total: number }>;

/** Nine hours at 60 a second. */
const FRAMES_MAX = 2_000_000;
/** An index larger than this is no index. */
const TABLE_MAX = 64 * 2 ** 20;
/** A longer WebM is not gone through. */
const WEBM_MAX = 256 * 2 ** 20;
/** Boxes at the top of a file, a piece of film to each two of them. */
const BOXES_MAX = 100_000;
/** Two times closer than this are the same one, said twice with other roundings. */
const SAME = 0.0007;

/** The frame that is seen at a time: the last that has begun. */
export function frameAt({ at }: FrameTimes, time: number): number {
  let low = 0;
  let high = at.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if ((at[mid] as number) <= time + SAME) low = mid;
    else high = mid - 1;
  }
  return low;
}

export const frameStart = (t: FrameTimes, i: number): number => t.at[i] ?? t.end;
export const frameEnd = (t: FrameTimes, i: number): number => t.at[i + 1] ?? t.end;

/** The frames of the video at `src`; null where its file does not say. */
export async function readFrameTimes(src: string, signal: AbortSignal): Promise<FrameTimes | null> {
  return frameTimesOf(byRanges(src, signal));
}

export async function frameTimesOf(read: ReadBytes): Promise<FrameTimes | null> {
  try {
    const head = new Bytes(read, 64 * 1024);
    const first = await head.at(0, 8);
    if (first.byteLength < 8) return null;
    return first.getUint32(0) === EBML ? await webm(read) : await mp4(head);
  } catch {
    // Cut short, damaged, or not to be read at all.
    return null;
  }
}

/** Reads by ranges, or from the whole file where the server knows none. */
function byRanges(src: string, signal: AbortSignal): ReadBytes {
  let whole: Uint8Array | null = null;
  return async (from, length) => {
    if (!whole) {
      const headers = { Range: `bytes=${from}-${from + length - 1}` };
      const res = await fetch(src, { headers, signal });
      if (res.status === 416) return { bytes: new Uint8Array(), total: from };
      if (!res.ok) throw new Error(`${res.status}`);
      if (res.status !== 206 && Number(res.headers.get("Content-Length")) > TABLE_MAX) {
        await res.body?.cancel();
        throw new Error("no ranges");
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (res.status === 206) {
        const total = Number(res.headers.get("Content-Range")?.split("/")[1]);
        return { bytes, total: total > 0 ? total : Number.POSITIVE_INFINITY };
      }
      whole = bytes;
    }
    return { bytes: whole.subarray(from, from + length), total: whole.length };
  };
}

/** The file through a window that moves along it. */
class Bytes {
  total = Number.POSITIVE_INFINITY;
  private from = 0;
  private held: Uint8Array = new Uint8Array();
  private readonly read: ReadBytes;
  /** Read at least so much at a time. */
  private readonly room: number;

  constructor(read: ReadBytes, room: number) {
    this.read = read;
    this.room = room;
  }

  /** `length` bytes from `at` on; fewer only where the file ends. */
  async at(at: number, length: number): Promise<DataView> {
    if (at < this.from || at + length > this.from + this.held.length) {
      if (at >= this.total) return new DataView(new ArrayBuffer(0));
      const { bytes, total } = await this.read(at, Math.max(length, this.room));
      this.from = at;
      this.held = bytes;
      this.total = total;
    }
    const start = at - this.from;
    const n = Math.min(length, this.held.length - start);
    return new DataView(this.held.buffer, this.held.byteOffset + start, Math.max(0, n));
  }
}

/** Frames as a file tells them, in any order: sorted, each once, from the video's start on. */
function inOrder(times: number[], last: number, until = Number.POSITIVE_INFINITY) {
  if (times.length === 0 || times.length > FRAMES_MAX) return null;
  times.sort((a, b) => a - b);
  const at: number[] = [];
  for (const t of times) {
    if (!Number.isFinite(t)) return null;
    // One that began before the start (a film cut in the middle of a frame) is seen from the start.
    if (t <= SAME) at[0] = Math.max(0, t);
    else if (t < until - SAME && (at.length === 0 || t - (at.at(-1) as number) > SAME)) at.push(t);
  }
  const end = Math.min(until, (at.at(-1) ?? 0) + (last > 0 ? last : 1 / 30));
  return at.length === 0 ? null : { at: Float64Array.from(at), end };
}

// ---------------------------------------------------------------- MP4 and MOV

interface Box {
  type: string;
  /** Its contents. */
  from: number;
  to: number;
}

const name = (d: DataView, at: number) =>
  String.fromCharCode(d.getUint8(at), d.getUint8(at + 1), d.getUint8(at + 2), d.getUint8(at + 3));

function boxes(d: DataView, from: number, to: number): Box[] {
  const all: Box[] = [];
  let at = from;
  while (at + 8 <= to) {
    let size = d.getUint32(at);
    let head = 8;
    if (size === 1 && at + 16 <= to) {
      size = Number(d.getBigUint64(at + 8));
      head = 16;
    } else if (size === 0) size = to - at;
    if (size < head || at + size > to) break;
    all.push({ type: name(d, at + 4), from: at + head, to: at + size });
    at += size;
  }
  return all;
}

const only = (d: DataView, of: Box | undefined, type: string): Box | undefined =>
  of && boxes(d, of.from, of.to).find((b) => b.type === type);

/** What may stand first in such a file. */
const FIRST = new Set(["ftyp", "moov", "mdat", "free", "skip", "wide", "pnot"]);

interface Film {
  id: number;
  /** Units of its times in a second. */
  scale: number;
  /** Added to every time: where the film begins in its track. */
  shift: number;
  until: number;
  times: number[];
  /** How long the last frame told lasts. */
  last: number;
  /** A frame's length in a piece that does not say. */
  usual: number;
  inPieces: boolean;
}

async function mp4(file: Bytes): Promise<FrameTimes | null> {
  let film: Film | null = null;
  let at = 0;
  for (let n = 0; n < BOXES_MAX && at < file.total; n++) {
    const d = await file.at(at, 16);
    if (d.byteLength < 8) break;
    const type = name(d, 4);
    if (n === 0 && !FIRST.has(type)) return null;
    let size = d.getUint32(0);
    if (size === 1 && d.byteLength === 16) size = Number(d.getBigUint64(8));
    else if (size === 0) size = file.total - at;
    if (!(size >= 8)) break;
    if (type === "moov" || (type === "moof" && film)) {
      if (size > TABLE_MAX) return null;
      const table = await file.at(at, size);
      const all = boxes(table, 0, table.byteLength)[0];
      if (!all) return null;
      if (film) piece(table, all, film);
      else film = theFilm(table, all);
      if (!film || film.times.length > FRAMES_MAX) return null;
      if (!film.inPieces) break;
    }
    at += size;
  }
  return film && inOrder(film.times, film.last, film.until);
}

/** The first moving picture of a file, with the times its table holds. */
function theFilm(d: DataView, moov: Box): Film | null {
  const parts = boxes(d, moov.from, moov.to);
  const head = parts.find((b) => b.type === "mvhd");
  const wide = (b: Box) => d.getUint8(b.from) === 1;
  const scaleOf = (b: Box) => d.getUint32(b.from + (wide(b) ? 20 : 12));
  if (!head) return null;
  for (const track of parts) {
    if (track.type !== "trak") continue;
    const media = only(d, track, "mdia");
    const kind = only(d, media, "hdlr");
    const clock = only(d, media, "mdhd");
    const id = only(d, track, "tkhd");
    const table = only(d, only(d, media, "minf"), "stbl");
    if (!kind || name(d, kind.from + 8) !== "vide" || !clock || !id || !table) continue;
    const scale = scaleOf(clock);
    const cut = cutOf(d, only(d, only(d, track, "edts"), "elst"), scaleOf(head), scale);
    if (!cut || !(scale > 0)) return null;
    const mvex = parts.find((b) => b.type === "mvex");
    const film: Film = {
      id: d.getUint32(id.from + (wide(id) ? 20 : 12)),
      scale,
      ...cut,
      times: [],
      last: 0,
      usual: 0,
      inPieces: mvex !== undefined,
    };
    for (const b of mvex ? boxes(d, mvex.from, mvex.to) : [])
      if (b.type === "trex" && d.getUint32(b.from + 4) === film.id)
        film.usual = d.getUint32(b.from + 12);
    return fromTable(d, table, film) ? film : null;
  }
  return null;
}

/** Where the film begins and ends in its track; null for one put together from several parts. */
function cutOf(d: DataView, list: Box | undefined, ofFile: number, scale: number) {
  let shift = 0;
  let until = Number.POSITIVE_INFINITY;
  if (!list) return { shift, until };
  const wide = d.getUint8(list.from) === 1;
  const count = d.getUint32(list.from + 4);
  const size = wide ? 20 : 12;
  if (list.from + 8 + count * size > list.to) return null;
  let wait = 0;
  let parts = 0;
  for (let i = 0; i < count; i++) {
    const at = list.from + 8 + i * size;
    const lasts = (wide ? Number(d.getBigUint64(at)) : d.getUint32(at)) / ofFile;
    const from = wide ? Number(d.getBigInt64(at + 8)) : d.getInt32(at + 4);
    if (from < 0) {
      wait += lasts;
      continue;
    }
    if (++parts > 1) return null;
    shift = wait - from / scale;
    // A film still being recorded says 0.
    if (lasts > 0) until = wait + lasts;
  }
  return { shift, until };
}

/** The times in a track's own table: how long each frame lasts, and how much later it is seen. */
function fromTable(d: DataView, table: Box, film: Film): boolean {
  const lengths = only(d, table, "stts");
  const later = only(d, table, "ctts");
  if (!lengths) return film.inPieces;
  const rows = (b: Box) => Math.min(d.getUint32(b.from + 4), Math.floor((b.to - b.from - 8) / 8));
  const units: number[] = [];
  let at = 0;
  for (let i = 0; i < rows(lengths); i++) {
    const count = d.getUint32(lengths.from + 8 + i * 8);
    const each = d.getUint32(lengths.from + 12 + i * 8);
    if (units.length + count > FRAMES_MAX) return false;
    for (let k = 0; k < count; k++) {
      units.push(at);
      at += each;
    }
    if (each > 0) film.last = each / film.scale;
  }
  let k = 0;
  for (let i = 0; later && i < rows(later); i++) {
    const count = d.getUint32(later.from + 8 + i * 8);
    const by = d.getInt32(later.from + 12 + i * 8);
    for (let n = 0; n < count && k < units.length; n++, k++) units[k] = (units[k] as number) + by;
  }
  for (const u of units) film.times.push(u / film.scale + film.shift);
  return true;
}

/** The times in one piece of a film recorded in pieces. */
function piece(d: DataView, moof: Box, film: Film): void {
  for (const part of boxes(d, moof.from, moof.to)) {
    const head = part.type === "traf" ? only(d, part, "tfhd") : undefined;
    const start = only(d, head && part, "tfdt");
    if (!head || !start || d.getUint32(head.from + 4) !== film.id) continue;
    const says = d.getUint32(head.from);
    let at = head.from + 8 + (says & 1 ? 8 : 0) + (says & 2 ? 4 : 0);
    const usual = says & 8 ? d.getUint32(at) : film.usual;
    let time =
      d.getUint8(start.from) === 1
        ? Number(d.getBigUint64(start.from + 4))
        : d.getUint32(start.from + 4);
    for (const run of boxes(d, part.from, part.to)) {
      if (run.type !== "trun") continue;
      const has = d.getUint32(run.from);
      const count = d.getUint32(run.from + 4);
      if (film.times.length + count > FRAMES_MAX) throw new Error("too many frames");
      at = run.from + 8 + (has & 1 ? 4 : 0) + (has & 4 ? 4 : 0);
      for (let i = 0; i < count; i++) {
        const lasts = has & 0x100 ? d.getUint32(at) : usual;
        at += (has & 0x100 ? 4 : 0) + (has & 0x200 ? 4 : 0) + (has & 0x400 ? 4 : 0);
        const by = has & 0x800 ? d.getInt32(at) : 0;
        at += has & 0x800 ? 4 : 0;
        film.times.push((time + by) / film.scale + film.shift);
        time += lasts;
        if (lasts > 0) film.last = lasts / film.scale;
      }
    }
  }
}

// ----------------------------------------------------------------------- WebM

const EBML = 0x1a45dfa3;
const TRACK = 0xae;
const SCALE = 0x2ad7b1;
const LENGTH = 0x4489;
const CLUSTER_TIME = 0xe7;
const SIMPLE_BLOCK = 0xa3;
const BLOCK = 0xa1;
/** What holds the others: the segment, a cluster, the facts, the tracks, a block with its extras. */
const HOLDS = new Set([0x18538067, 0x1f43b675, 0x1549a966, 0x1654ae6b, 0xa0]);

/** A number that says its own length; `marked` keeps the bit that does (an element's id). */
function number(d: DataView, at: number, marked: boolean) {
  const first = d.getUint8(at);
  const bytes = Math.clz32(first) - 23;
  if (bytes > 8) throw new Error("not a WebM");
  let value = marked ? first : first & (0xff >> bytes);
  let open = value === 0xff >> bytes;
  for (let i = 1; i < bytes; i++) {
    const b = d.getUint8(at + i);
    value = value * 256 + b;
    open &&= b === 0xff;
  }
  return { value, bytes, open: open && !marked };
}

async function webm(read: ReadBytes): Promise<FrameTimes | null> {
  const file = new Bytes(read, 2 ** 20);
  const whole = (d: DataView) => {
    let v = 0;
    for (let i = 0; i < d.byteLength; i++) v = v * 256 + d.getUint8(i);
    return v;
  };
  let scale = 1e6;
  let length = 0;
  let cluster = 0;
  let film = -1;
  let last = 0;
  const units: number[] = [];
  let at = 0;
  for (;;) {
    const d = await file.at(at, 12);
    if (d.byteLength < 2) break;
    if (file.total > WEBM_MAX) return null;
    const id = number(d, 0, true);
    if (id.bytes >= d.byteLength) break;
    const size = number(d, id.bytes, false);
    at += id.bytes + size.bytes;
    if (HOLDS.has(id.value)) continue;
    // Only what holds others may leave its length open.
    if (size.open) return null;
    const small = size.value <= 8;
    if (id.value === TRACK && film < 0) {
      const t = trackOf(await file.at(at, size.value));
      if (t.film) {
        film = t.number;
        last = t.lasts / 1e9;
      }
    } else if (id.value === SCALE && small) scale = whole(await file.at(at, size.value));
    else if (id.value === LENGTH) {
      const n = await file.at(at, size.value);
      length = n.byteLength === 4 ? n.getFloat32(0) : n.byteLength === 8 ? n.getFloat64(0) : 0;
    } else if (id.value === CLUSTER_TIME && small) cluster = whole(await file.at(at, size.value));
    else if (id.value === SIMPLE_BLOCK || id.value === BLOCK) {
      const b = await file.at(at, 12);
      const track = number(b, 0, false);
      if (track.value === film) units.push(cluster + b.getInt16(track.bytes));
      if (units.length > FRAMES_MAX) return null;
    }
    at += size.value;
  }
  const times = units.map((u) => (u * scale) / 1e9);
  const until = (length * scale) / 1e9;
  const most = times.reduce((a, b) => Math.max(a, b), 0);
  // Its length is left out by what records a page, and then the last frame is as long as the others.
  const lasts = until > most ? until - most : last || most / Math.max(1, times.length - 1);
  return inOrder(times, lasts);
}

/** One track's entry: whether it is a moving picture, and how long its frames last (0: not said). */
function trackOf(d: DataView): { film: boolean; number: number; lasts: number } {
  const t = { film: false, number: 0, lasts: 0 };
  let at = 0;
  while (at + 2 <= d.byteLength) {
    const id = number(d, at, true);
    const size = number(d, at + id.bytes, false);
    at += id.bytes + size.bytes;
    let v = 0;
    for (let i = 0; i < Math.min(8, size.value) && at + i < d.byteLength; i++)
      v = v * 256 + d.getUint8(at + i);
    if (id.value === 0xd7) t.number = v;
    else if (id.value === 0x83) t.film = v === 1;
    else if (id.value === 0x23e383) t.lasts = v;
    at += size.value;
  }
  return t;
}
