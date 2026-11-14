/**
 * @squurl/canvas: the Boards engine. The document and its operations are plain data
 * (model.ts, ops.ts) so the Core API and agents can carry them; CanvasEngine holds the state
 * and undo history without a DOM; CanvasView draws and drives a board in the page.
 * Hosts import `@squurl/canvas/canvas.css` after the tokens.
 */

export {
  dropTarget,
  duplicateOps,
  membershipOps,
  moveOps,
  OpBuilder,
  removeOps,
  stepOrderOps,
  withChildren,
} from "./edit.ts";
export {
  type ApplyOptions,
  CanvasEngine,
  type ChangeEvent,
  type ChangeKind,
  type HistoryEntry,
} from "./engine.ts";
export {
  clampZoom,
  fitBox,
  type Guide,
  type Handle,
  MAX_ZOOM,
  MIN_ZOOM,
  resizeBox,
  snapBox,
  toScreen,
  toWorld,
  type Viewport,
  zoomAt,
} from "./geometry.ts";
export {
  type BoardDoc,
  type Box,
  type CanvasNode,
  childrenOf,
  emptyDoc,
  type FrameNode,
  type ImageNode,
  MAX_COORD,
  MAX_ID,
  MAX_NODES,
  MAX_TEXT,
  MIN_SIZE,
  type NodeId,
  type NodeKind,
  nodeOf,
  paintOrder,
  type TextNode,
  type TextStyle,
} from "./model.ts";
export {
  type Applied,
  applyOp,
  applyOps,
  checkDoc,
  normalizeNode,
  type Op,
  OpError,
  type OpErrorCode,
  type OpName,
  type Point,
  parseOp,
} from "./ops.ts";
export { CanvasView, type CanvasViewOptions, type ImageInfo, readingOrder } from "./view.ts";
