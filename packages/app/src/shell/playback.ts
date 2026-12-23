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

export type PlaybackKey = { act: "toggle" } | { act: "sound" } | { act: "seek"; by: number };

/** The focused view's playback keys: P plays and pauses, M turns sound on and off, Shift-← and
 * Shift-→ move 5 seconds (a video only). Anything else, or with ⌘, ⌃ or ⌥, is not one. */
export function playbackKey(
  e: Pick<KeyboardEvent, "key" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey">,
  kind: "video" | "animated",
): PlaybackKey | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (k === "p") return { act: "toggle" };
  if (kind !== "video") return null;
  if (k === "m") return { act: "sound" };
  if (e.shiftKey && k === "ArrowLeft") return { act: "seek", by: -SEEK_STEP };
  if (e.shiftKey && k === "ArrowRight") return { act: "seek", by: SEEK_STEP };
  return null;
}

/** A seek clamped to the video: never before the start, never past the end. A length still unknown
 * as Infinity (a stream, or a recording that does not say) bounds only the start; as NaN (nothing
 * loaded yet) it is 0. */
export function seekTo(at: number, by: number, length: number): number {
  const end = Math.max(0, length || 0);
  return Math.min(end, Math.max(0, at + by));
}
