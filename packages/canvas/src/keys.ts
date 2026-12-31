/** The board's keys (plan, "Keys"): what a press means, apart from doing it. */

import type { OrderStep } from "./edit.ts";
import type { Point } from "./model.ts";
import type { Tool } from "./stage.ts";

export type KeyAction =
  | { do: "focus"; by: 1 | -1 }
  | { do: "space" }
  | { do: "all" | "duplicate" | "remove" | "bold" | "escape" | "actual" }
  | { do: "fit" | "fitSelection" | "menu" }
  | { do: "order"; step: OrderStep }
  | { do: "zoom"; by: 1 | -1 }
  | { do: "enter"; crop: boolean }
  | { do: "take" | "lift" }
  | { do: "arrow"; by: Point; far: boolean; size: boolean }
  | { do: "tool"; tool: Tool };

const ARROWS: Record<string, Point | undefined> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
const TOOLS: Record<string, Tool | undefined> = {
  v: "select",
  t: "text",
  l: "arrow",
  f: "frame",
  c: "color",
};

type Press = Pick<KeyboardEvent, "key" | "code" | "shiftKey" | "altKey" | "metaKey" | "ctrlKey">;

/** Null for a key that is not the board's and is left to the app, Command Z among them. */
export function keyAction(e: Press): KeyAction | null {
  const { key, shiftKey: shift, altKey: alt } = e;
  // Control Return is the Mac's own key for a menu.
  if (key === "ContextMenu" || (key === "Enter" && e.ctrlKey && !e.metaKey)) return { do: "menu" };
  if (e.metaKey || e.ctrlKey) return withCommand(key, shift, alt);
  const by = ARROWS[key];
  if (by) return { do: "arrow", by, far: shift, size: alt };
  // By the key's place as well: with Shift, what a digit types depends on the keyboard.
  if (shift && (key === "!" || e.code === "Digit1")) return { do: "fit" };
  if (shift && (key === "@" || e.code === "Digit2")) return { do: "fitSelection" };
  if (shift && key === "F10") return { do: "menu" };
  if (alt) return null;
  switch (key) {
    case "Tab":
      return { do: "focus", by: shift ? -1 : 1 };
    case " ":
      return { do: "space" };
    case "Escape":
      return { do: "escape" };
    case "Delete":
    case "Backspace":
      return { do: "remove" };
    case "Enter":
      return { do: "enter", crop: shift };
  }
  if (!shift && key.toLowerCase() === "w") return { do: "take" };
  if (!shift && key.toLowerCase() === "x") return { do: "lift" };
  const tool = shift ? undefined : TOOLS[key.toLowerCase()];
  return tool ? { do: "tool", tool } : null;
}

function withCommand(key: string, shift: boolean, alt: boolean): KeyAction | null {
  const most = shift || alt;
  switch (key) {
    case "]":
    case "}":
      return { do: "order", step: most ? "front" : "forward" };
    case "[":
    case "{":
      return { do: "order", step: most ? "back" : "backward" };
    case "=":
    case "+":
      return { do: "zoom", by: 1 };
    case "-":
      return { do: "zoom", by: -1 };
    case "0":
      return { do: "actual" };
    case "a":
      return { do: "all" };
    case "b":
      return { do: "bold" };
    case "d":
      return { do: "duplicate" };
    default:
      return null;
  }
}
