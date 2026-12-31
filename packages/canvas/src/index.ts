/**
 * @squurl/canvas: a board. `BoardEngine` holds what the core said, the person's own changes on
 * their way to it and the selection, without a DOM. `BoardView` draws a board and is worked on
 * with the hand and the keyboard; `BoardPicture` only draws one, for a cover or a picture of it.
 * edit.ts turns what a hand means into the contract's operations. How items are drawn is the
 * host's (`DrawItem`). Hosts import `@squurl/canvas/canvas.css` after the tokens.
 */

export * from "./arrow.ts";
export type { Carried, Landing } from "./carry.ts";
export * from "./colors.ts";
export * from "./crop.ts";
export * from "./edit.ts";
export {
  type BoardAnswer,
  type BoardCommand,
  BoardEngine,
  type BoardEvent,
  type BoardRead,
  type CommandKind,
  type EngineChange,
  type EngineOptions,
  GATHER_MS,
} from "./engine.ts";
export {
  type DrawItem,
  type ItemFace,
  type ItemPlace,
  type PictureOptions,
  pictures,
  placeCrop,
} from "./faces.ts";
export * from "./film.ts";
export * from "./geometry.ts";
export type { Kept } from "./keep.ts";
export * from "./lift.ts";
export { Light } from "./lifting.ts";
export * from "./model.ts";
export * from "./movie.ts";
export { pixelsFor } from "./nodes.ts";
export { applied, type BoardOp, frontZ, MIN_SIDE, setOp } from "./ops.ts";
export { type BoardPageOf, type BoardPages, pagesOf } from "./pages.ts";
export { BoardPicture, type BoardPictureOptions, pictureViewport } from "./picture.ts";
export type { Presenting, PresentingState, PresentStep } from "./present.ts";
export * from "./snap.ts";
export type { LiftedOf } from "./solids.ts";
export type { Tool } from "./stage.ts";
export { type Still, type StillWanted, shownOn, still, wordHeights, wordWidths } from "./still.ts";
export { canPresent } from "./stops.ts";
export { FACES, SIZES } from "./text.ts";
export {
  BoardView,
  type BoardViewOptions,
  type BoardViewState,
  type WordsStyle,
} from "./view.ts";
