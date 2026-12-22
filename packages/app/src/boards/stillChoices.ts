// What a picture of a board can be of, and at which sizes.
import { BOARD_PICTURE_MAX_SIDE } from "@squurl/api/limits";
import type { BoardNode, NodeID } from "@squurl/api/types";
import { type Still, still } from "@squurl/canvas";
import { cleanUntrustedText } from "@squurl/ui";

export interface FrameChoice {
  id: NodeID;
  title: string;
  /** What its picture is called: its title, or for one without, the board's name and its number. */
  fileName: string;
}

/** The board's frames from the top left. Those without a title are told apart by a number. */
export function frameChoices(nodes: readonly BoardNode[], board: string): FrameChoice[] {
  const frames = nodes.filter((n) => n.frame).sort((a, b) => a.y - b.y || a.x - b.x);
  return frames.map((n, i) => {
    const title = cleanUntrustedText(n.frame?.title ?? "").trim();
    const named = title || (frames.length > 1 ? `Frame ${i + 1}` : "Frame");
    return { id: n.id, title: named, fileName: title || `${board} ${named}` };
  });
}

export interface PictureSize {
  size: number;
  still: Still;
  /** Larger than the size before it: at its longest side a picture grows no more. */
  offered: boolean;
}

export function pictureSizes(
  nodes: readonly BoardNode[],
  frameId: NodeID | undefined,
  tall: ReadonlyMap<NodeID, number>,
): PictureSize[] {
  let before = 0;
  return [1, 2, 3].flatMap((size) => {
    const laid = still(nodes, { frameId, scale: size, maxSide: BOARD_PICTURE_MAX_SIDE, tall });
    if (!laid) return [];
    const offered = laid.scale > before * 1.001;
    before = Math.max(before, laid.scale);
    return [{ size, still: laid, offered }];
  });
}
