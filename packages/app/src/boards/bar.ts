// Which face the one bar at the foot of a board shows, worked out apart from drawing it.
import type { NodeID } from "@squurl/api/types";
import type { BoardDoc, BoardViewState } from "@squurl/canvas";

/**
 * Tools with nothing chosen, what is chosen, words that are typed or chosen, a picture's crop, and the
 * things in a picture to choose from.
 */
export type BarFace = "tools" | "chosen" | "words" | "crop" | "lift";

export function faceOf(
  state: Pick<BoardViewState, "tool" | "editing" | "cropping" | "lifting">,
  doc: BoardDoc,
  selection: ReadonlySet<NodeID>,
): BarFace {
  if (state.cropping !== null) return "crop";
  if (state.lifting !== null) return "lift";
  // Words not on the board yet are nowhere in it; a frame's title is typed with the frame chosen.
  if (state.editing !== null) return doc.get(state.editing)?.frame ? "chosen" : "words";
  // A tool in hand is what the next press does, whatever is still chosen.
  if (state.tool !== "select" || selection.size === 0) return "tools";
  for (const id of selection) if (!doc.get(id)?.text) return "chosen";
  return "words";
}
