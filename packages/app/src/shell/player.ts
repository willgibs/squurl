// What plays in the focused view, decided on the first frame; the player itself is a part fetched
// after it (./parts.ts, ./FocusPlayer.tsx).
import type { Item } from "@squurl/api/types";

export type PlayerKind = "video" | "animated";

/** Opening the item's original where it plays: the host's `openFile`, and its `defaultApp`. */
export interface PlayerFile {
  open(): void;
  app?: (() => Promise<string | null>) | undefined;
}

export interface Player {
  kind: PlayerKind;
  src: string;
  mime: string;
  /** Absent where the host cannot open a file (a browser). */
  file?: PlayerFile | undefined;
}

/** What plays for an item, if anything: a video, or an animated picture (kind gif). The address is
 * the one the host gives for the focused view; `host` opens the original (the card's menu's). */
export function playerOf(
  item: Item,
  url: string | undefined,
  host?: {
    openFile?: ((id: Item["id"]) => void) | undefined;
    defaultApp?: ((id: Item["id"]) => Promise<string | null>) | undefined;
  },
): Player | undefined {
  if (!url) return undefined;
  if (item.kind === "gif") return { kind: "animated", src: url, mime: item.mime ?? "image/gif" };
  if (item.kind !== "video") return undefined;
  const { openFile, defaultApp } = host ?? {};
  const file = openFile
    ? { open: () => openFile(item.id), app: defaultApp && (() => defaultApp(item.id)) }
    : undefined;
  return { kind: "video", src: url, mime: item.mime ?? "video/mp4", file };
}
