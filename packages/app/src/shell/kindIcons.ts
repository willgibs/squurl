import type { ItemKind } from "@squurl/api/types";
import {
  FileIcon,
  ImageIcon,
  ImagePlay,
  LinkIcon,
  type LucideIcon,
  MessageSquareText,
  NotebookText,
  SquarePlay,
} from "lucide-react";

/** DERIVED: Lucide's nearest to the board's drawings; it has no GIF glyph. */
export const KIND_ICONS: Record<ItemKind, LucideIcon> = {
  image: ImageIcon,
  gif: ImagePlay,
  video: SquarePlay,
  url: LinkIcon,
  post: MessageSquareText,
  note: NotebookText,
  file: FileIcon,
};
