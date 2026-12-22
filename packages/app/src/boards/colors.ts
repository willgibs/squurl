// Colors on a board and of its pictures, as the contract writes each: a number in an item's
// palette, "#rrggbb" on a board.
import type { HexColor } from "@squurl/api/types";

export const hexOf = (rgb: number): HexColor => `#${rgb.toString(16).padStart(6, "0")}` as HexColor;
