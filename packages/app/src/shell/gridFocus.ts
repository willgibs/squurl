import type { RefObject } from "react";

/**
 * Moves the focus to the grid as the control that held it goes with its own action (Undo on a
 * collection's line). Watched for a second, as the items undone leave the grid and the focus may
 * land on one of them first; a Return still held from that press opens no card.
 */
export function focusGridAfter(grid: RefObject<{ focus(): void } | null>): void {
  const held = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || !e.repeat) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const released = (e: KeyboardEvent) => {
    if (e.key !== "Enter") return;
    window.removeEventListener("keydown", held, true);
    window.removeEventListener("keyup", released, true);
  };
  window.addEventListener("keydown", held, true);
  window.addEventListener("keyup", released, true);
  const until = performance.now() + 1000;
  const keep = () => {
    const a = document.activeElement;
    if (!a || a === document.body) grid.current?.focus();
    if (performance.now() < until) requestAnimationFrame(keep);
  };
  requestAnimationFrame(keep);
}
