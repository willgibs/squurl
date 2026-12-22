/**
 * @squurl/canvas: a board. `BoardEngine` holds what the core said, the person's own changes on
 * their way to it and the selection, without a DOM; edit.ts turns what a hand means into the
 * contract's operations. The view comes next, on top of both.
 */

export * from "./arrow.ts";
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
export * from "./geometry.ts";
export * from "./model.ts";
export { applied, type BoardOp, frontZ, MIN_SIDE, setOp } from "./ops.ts";
export * from "./snap.ts";
