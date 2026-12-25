// Squurl's own updates as the interface words them: the note at the rail's foot
// and the toast after an update. Apart from their state (updates.ts), which the first screen follows.
import type { UpdateState } from "../host.ts";
import { shownVersion } from "./partWords.ts";

/** The note at the rail's foot: its words and its two buttons. */
export interface UpdateNoteView {
  /** Which note, and for which version: a new key is a new note (announced, focus handed on). */
  key: string;
  title: string;
  text: string;
  /** "Restart to Update" or "Try Again". */
  act: string;
  onAct: () => void;
  /** What puts it away reads "Later", unless it does not come back. */
  later?: string;
  onLater: () => void;
}

/** "Squurl 1.0", or "Squurl" when no version is left to show. */
export const squurl = (version: string) => {
  const v = shownVersion(version);
  return v ? `Squurl ${v}` : "Squurl";
};

/** The note at the rail's foot for a state, or null. */
export function updateNote(
  s: UpdateState | null | undefined,
  hidden: ReadonlySet<string>,
): Omit<UpdateNoteView, "onAct" | "onLater"> | null {
  if (!s?.available) return null;
  const a = shownVersion(s.available);
  if (!a) return null;
  if (s.phase === "ready" && !s.noteDismissed) {
    const key = `ready:${s.available}`;
    if (hidden.has(key)) return null;
    return {
      key,
      title: `Squurl ${a} is ready`,
      text: "It installs the next time you quit Squurl.",
      act: "Restart to Update",
    };
  }
  if (s.phase === "failed") {
    const key = `failed:${s.available}`;
    if (hidden.has(key)) return null;
    const v = shownVersion(s.current);
    return {
      key,
      title: "The update was not installed",
      text: `Squurl ${a} could not be installed${v ? `, so this is still ${v}` : ""}. Your library is unchanged.`,
      act: "Try Again",
    };
  }
  return null;
}

/** The toast once after an update, or null. */
export function updatedToast(s: UpdateState | null | undefined): string | null {
  if (!s?.updatedFrom) return null;
  return `Updated to ${squurl(s.current)}`;
}
