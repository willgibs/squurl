// The board's commands as rows: what the bar at the foot and the menu of a secondary click share.
import type { BoardFace, BoardLayout, BoardTextAlign, BoardTextSize } from "@squurl/api/types";
import type { AlignEdge, OrderStep, Tool } from "@squurl/canvas";
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceBetween,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceBetween,
  Columns3,
  Frame,
  Grid2x2,
  type LucideIcon,
  MousePointer2,
  MoveUpRight,
  Palette,
  Rows3,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart,
  Type,
} from "lucide-react";

type Rows<T extends unknown[]> = readonly (readonly [...T])[];

export const TOOL_ROWS: Rows<[Tool, string, string, LucideIcon]> = [
  ["select", "Select", "V", MousePointer2],
  ["text", "Text", "T", Type],
  ["arrow", "Arrow", "L", MoveUpRight],
  ["frame", "Frame", "F", Frame],
  ["color", "Color", "C", Palette],
];
export const TIDY_ROWS: Rows<[BoardLayout, string, string | undefined, LucideIcon]> = [
  ["rows", "Rows", "⌃T", Rows3],
  ["columns", "Columns", undefined, Columns3],
  ["grid", "Grid", undefined, Grid2x2],
];
export const ALIGN_ROWS: Rows<[AlignEdge, string, LucideIcon]> = [
  ["left", "Left", AlignStartVertical],
  ["center", "Center", AlignCenterVertical],
  ["right", "Right", AlignEndVertical],
  ["top", "Top", AlignStartHorizontal],
  ["middle", "Middle", AlignCenterHorizontal],
  ["bottom", "Bottom", AlignEndHorizontal],
];
export const SPACE_ROWS: Rows<["x" | "y", string, LucideIcon]> = [
  ["x", "Space Evenly Across", AlignHorizontalSpaceBetween],
  ["y", "Space Evenly Down", AlignVerticalSpaceBetween],
];
export const ORDER_ROWS: Rows<[OrderStep, string, string]> = [
  ["front", "Bring to Front", "⇧⌘]"],
  ["forward", "Bring Forward", "⌘]"],
  ["backward", "Send Backward", "⌘["],
  ["back", "Send to Back", "⇧⌘["],
];
export const FACE_ROWS: Rows<[BoardFace, string]> = [
  ["sans", "Sans"],
  ["serif", "Serif"],
  ["mono", "Mono"],
];
export const SIZE_ROWS: Rows<[BoardTextSize, string, string]> = [
  ["s", "Small", "S"],
  ["m", "Medium", "M"],
  ["l", "Large", "L"],
  ["xl", "Extra Large", "XL"],
];
export const TEXT_ALIGN_ROWS: Rows<[BoardTextAlign, string, LucideIcon]> = [
  ["left", "Left", TextAlignStart],
  ["center", "Center", TextAlignCenter],
  ["right", "Right", TextAlignEnd],
];
