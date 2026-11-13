// The infinite canvas feature. Its product name is undecided ("boards" or "spaces"), so every
// identifier here says "canvas". Renaming later means renaming this file's ids and the command prefix.
import { z } from "zod";
import { named } from "./registry.ts";
import { CanvasId, CanvasNodeId, HexColor, ItemId, Rect } from "./primitives.ts";

const nodeCommon = {
  id: CanvasNodeId,
  frame: Rect,
  z: z.number(),
  rotation: z.number().min(-360).max(360).optional(),
  locked: z.boolean().optional(),
};

export const CanvasNode = named(
  "CanvasNode",
  z.discriminatedUnion("type", [
    named("CanvasImageNode", z.object({ type: z.literal("image"), itemId: ItemId, ...nodeCommon })),
    named(
      "CanvasNoteNode",
      z.object({
        type: z.literal("note"),
        text: z.string().max(10000),
        color: HexColor.optional(),
        style: z.record(z.string(), z.string()).optional(),
        ...nodeCommon,
      }),
    ),
    named(
      "CanvasGroupNode",
      z.object({ type: z.literal("group"), title: z.string().max(200).optional(), childIds: z.array(CanvasNodeId), ...nodeCommon }),
    ),
  ]),
);

export const ConnectorEnd = named(
  "ConnectorEnd",
  z.enum(["none", "arrow", "dot"]),
);

export const CanvasOp = named(
  "CanvasOp",
  z.discriminatedUnion("op", [
    named("CanvasAddNodeOp", z.object({ op: z.literal("add_node"), node: CanvasNode })),
    named(
      "CanvasMoveNodesOp",
      z.object({ op: z.literal("move_nodes"), ids: z.array(CanvasNodeId).min(1), dx: z.number(), dy: z.number() }),
    ),
    named("CanvasSetFrameOp", z.object({ op: z.literal("set_frame"), id: CanvasNodeId, frame: Rect })),
    named("CanvasSetTextOp", z.object({ op: z.literal("set_text"), id: CanvasNodeId, text: z.string().max(10000) })),
    named("CanvasRemoveNodesOp", z.object({ op: z.literal("remove_nodes"), ids: z.array(CanvasNodeId).min(1) })),
    named(
      "CanvasConnectOp",
      z.object({
        op: z.literal("connect"),
        from: CanvasNodeId,
        to: CanvasNodeId,
        head: ConnectorEnd.optional(),
        tail: ConnectorEnd.optional(),
      }),
    ),
  ]),
);

export const CanvasApplyOpsParams = named(
  "CanvasApplyOpsParams",
  z.object({
    canvasId: CanvasId,
    /** Optimistic concurrency: the revision the client edited against. */
    baseRev: z.int().nonnegative(),
    ops: z.array(CanvasOp).min(1).max(1000),
  }),
);

export const CanvasApplyOpsResult = named(
  "CanvasApplyOpsResult",
  z.object({ rev: z.int().nonnegative(), applied: z.int().nonnegative() }),
);
