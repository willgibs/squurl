// The library grid. The engine (layout, window, selection, keyboard, morph)
// has no React and reads only the layout model; MasonryGrid and
// FocusMorphLayer are the React views. Styles: `@squurl/app/grid.css`.
export {
  DEFAULT_OPTIONS,
  type GridCallbacks,
  GridController,
  type GridOptions,
  MAX_GRID_COLUMNS,
  MIN_COLUMNS,
} from "./controller.ts";
export { DragStack, type DragStackHandle, type DragStackStart } from "./DragStack.tsx";
export { type DropHandlers, dropTargetAt, followDrop, SCROLL_EDGE } from "./drop.ts";
export {
  type FocusMorphHandle,
  FocusMorphLayer,
  type FocusMorphLayerProps,
} from "./FocusMorphLayer.tsx";
export { type CardFace, cardFace, type GridWords } from "./face.ts";
export {
  commandForKey,
  type GridCommand,
  type KeyInput,
  type Move,
  moveFocus,
} from "./keyboard.ts";
export {
  appendRows,
  cardHeight,
  computeLayout,
  contentHeight,
  createLayout,
  type Direction,
  type GridColor,
  hitTest,
  type Layout,
  type LayoutRow,
  naturalSize,
  neighbor,
  type PageRule,
  type PictureRect,
  PLACEHOLDER_SIZE,
  type PlainRule,
  pageNeighbor,
  pictureOnPage,
  queryRect,
  type Rect,
  rectOf,
} from "./layout.ts";
export {
  type DragPicture,
  type GridHandle,
  type GridNote,
  type ItemDragSession,
  type ItemDragStart,
  MasonryGrid,
  type MasonryGridProps,
} from "./MasonryGrid.tsx";
export {
  FocusMorph,
  fitRect,
  type MorphElements,
  type MorphHost,
  type MorphOptions,
} from "./morph.ts";
export { cssColor, RowStore } from "./rows.ts";
export {
  clickSelect,
  dragSelection,
  keyboardSelect,
  lassoSelect,
  type Modifiers,
  rangeIds,
  Selection,
  type SelectionState,
} from "./selection.ts";
export { type GridSource, type LayoutPage, loadAllPages, RecordCache } from "./source.ts";
export type { Entrance } from "./travel.ts";
export {
  autoscrollVelocity,
  DEFAULT_MAX_SCROLL_HEIGHT,
  layerPlacement,
  type ScrollMapping,
  scrollMapping,
  visibleIndices,
} from "./window.ts";
