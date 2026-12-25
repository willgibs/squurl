// What plays in the focused view (./FocusPlayer.tsx).
import type { Item } from "@squurl/api/types";
import type { OpensIn } from "../host.ts";
import type { PageFile } from "./FocusPage.tsx";

export type PlayerKind = "video" | "animated";

/** Opening the item's original where it plays: the host's `openFile`, and its `defaultApp`. */
export interface PlayerFile {
  open: () => void;
  app?: (() => Promise<OpensIn>) | undefined;
}

export interface Player {
  kind: PlayerKind;
  src: string;
  mime: string;
  /** Absent where the host cannot open a file (a browser). */
  file?: PlayerFile | undefined;
}

/** What plays for an item, if anything: a video, or an animated picture (kind gif). The address is
 * the one the host gives for the focused view, and `file` its verbs for the original. */
export function playerOf(item: Item, url: string | undefined, file: PageFile): Player | undefined {
  if (!url) return undefined;
  if (item.kind === "gif") return { kind: "animated", src: url, mime: item.mime ?? "image/gif" };
  if (item.kind !== "video") return undefined;
  const { open, app } = file;
  return {
    kind: "video",
    src: url,
    mime: item.mime ?? "video/mp4",
    file: open ? { open, app } : undefined,
  };
}
