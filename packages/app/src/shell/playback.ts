// The focused view's playback rules for a video or an animated picture (round 10, board R10-2),
// kept pure so they are tested without a media element.

/** Shift-← and Shift-→ (and ↑ and ↓ on the track) move this many seconds. */
export const SEEK_STEP = 5;

/** A clip shorter than this repeats, as the loops people save are meant to; a longer one ends. */
const REPEATS_UNDER = 16;
export const repeats = (seconds: number): boolean => seconds > 0 && seconds < REPEATS_UNDER;

/** A time as the capsule reads it: m:ss, and h:mm:ss from an hour. Unknown reads 0:00. */
export function clock(seconds: number): string {
  const t = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** What the announcer and the track's value text say: "0:42 of 12:08". */
export const clockOf = (at: number, length: number): string => `${clock(at)} of ${clock(length)}`;

/** A moment to the hundredth, as one frame is told from the next: "0:01.25". Cut, not rounded, so
 * that it never reads a second that has not come. */
/** Up to the next millisecond, as a moment is stored: rounded down it would be of the frame before. */
export const toMillisecond = (seconds: number): number =>
  Math.max(0, Math.ceil(seconds * 1000 - 1e-6)) / 1000;

export function moment(seconds: number): string {
  const t = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  // A time in thousandths can stand a hair before the hundredth it means.
  const all = Math.floor(t * 100 + 1e-6);
  return `${clock(Math.floor(all / 100))}.${String(all % 100).padStart(2, "0")}`;
}

/** What the announcer says of a frame: "Frame 31 of 48". */
export const frameOf = (i: number, count: number): string =>
  `Frame ${(i + 1).toLocaleString("en-US")} of ${count.toLocaleString("en-US")}`;

/** How long a stretch is: "23 frames, 0.96 s". */
export const lengthOf = (frames: number, seconds: number): string =>
  `${frames.toLocaleString("en-US")} ${frames === 1 ? "frame" : "frames"}, ${seconds.toFixed(2)} s`;

export type Speed = 1 | 0.5 | 0.25;
/** `name` is the button's, `said` what the announcer says of it. */
export const SPEEDS: readonly { speed: Speed; text: string; name: string; said: string }[] = [
  { speed: 1, text: "1×", name: "Normal Speed", said: "Normal speed" },
  { speed: 0.5, text: "½×", name: "Half Speed", said: "Half speed" },
  { speed: 0.25, text: "¼×", name: "Quarter Speed", said: "Quarter speed" },
];
export const speedOf = (speed: Speed) =>
  SPEEDS.find((s) => s.speed === speed) ?? (SPEEDS[0] as (typeof SPEEDS)[number]);

/** What S gives, one press after another. */
export const nextSpeed = (speed: Speed): Speed => (speed === 1 ? 0.25 : speed === 0.25 ? 0.5 : 1);

export type PlaybackKey =
  | { act: "toggle" }
  | { act: "sound" }
  | { act: "seek"; by: number }
  | { act: "step"; by: 1 | -1 }
  | { act: "slow" }
  | { act: "end"; which: "from" | "to" }
  | { act: "keep" };

type Typed = Pick<KeyboardEvent, "key" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey"> &
  Partial<Pick<KeyboardEvent, "code">>;

/** The keys on the two brackets' places, where a keyboard has other letters on them; and I and O, the
 * in and out of every film editor. */
const ENDS: Record<string, "from" | "to"> = {
  "[": "from",
  "]": "to",
  i: "from",
  o: "to",
  BracketLeft: "from",
  BracketRight: "to",
};

/** The focused view's playback keys: P plays and pauses, comma and period go a frame back and on, S
 * plays slowly, the brackets set a stretch, F keeps the frame, M turns sound on and off, Shift-← and Shift-→ move 5
 * seconds (both a video only). Anything else, or with ⌘, ⌃ or ⌥, is not one. */
export function playbackKey(e: Typed, kind: "video" | "animated"): PlaybackKey | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (k === "p") return { act: "toggle" };
  if (k === ",") return { act: "step", by: -1 };
  if (k === ".") return { act: "step", by: 1 };
  if (k === "s") return { act: "slow" };
  if (k === "f") return { act: "keep" };
  const which = ENDS[k] ?? ENDS[e.code ?? ""];
  if (which) return { act: "end", which };
  if (kind !== "video") return null;
  if (k === "m") return { act: "sound" };
  if (e.shiftKey && k === "ArrowLeft") return { act: "seek", by: -SEEK_STEP };
  if (e.shiftKey && k === "ArrowRight") return { act: "seek", by: SEEK_STEP };
  return null;
}

/** A key pressed to look closely at the picture: the controls stay away from it. */
export function looksClosely(e: Typed, kind: "video" | "animated"): boolean {
  const act = playbackKey(e, kind)?.act;
  return act === "step" || act === "slow" || act === "keep";
}

/** A seek clamped to the video: never before the start, never past the end. A length still unknown
 * as Infinity (a stream, or a recording that does not say) bounds only the start; as NaN (nothing
 * loaded yet) it is 0. */
export function seekTo(at: number, by: number, length: number): number {
  const end = Math.max(0, length || 0);
  return Math.min(end, Math.max(0, at + by));
}
