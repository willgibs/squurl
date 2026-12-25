import { type RefObject, useLayoutEffect } from "react";
import { onResize } from "../resize.ts";

/**
 * Tells a scroller how much of what it holds is past its top and its foot, so that it fades out
 * there instead of being cut (`data-fades`, shell.css). The fade grows with what is past the edge,
 * up to `most`: the last line, scrolled to or short of it by its margin, is never dimmed.
 */
export function useFades(
  ref: RefObject<HTMLElement | null>,
  most: { readonly above: number; readonly below: number },
): void {
  const { above, below } = most;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mark = () => {
      const rest = el.scrollHeight - el.clientHeight - el.scrollTop;
      const set = (edge: string, past: number, to: number) =>
        el.style.setProperty(`--sq-fade-${edge}`, `${Math.max(0, Math.min(to, past))}px`);
      el.toggleAttribute("data-fades", el.scrollTop > 0 || rest > 1);
      set("above", el.scrollTop, above);
      set("below", rest, below);
    };
    el.addEventListener("scroll", mark, { passive: true });
    let ends = () => {};
    // Anew with whatever comes or goes in it: a line that has left is let go, and none is watched, or
    // still watched as it grows, while sizes are being told (resize.ts).
    const watchLines = () => {
      ends();
      ends = onResize([el, ...el.children], mark);
    };
    watchLines();
    const lines = new MutationObserver(watchLines);
    lines.observe(el, { childList: true, subtree: true });
    return () => {
      el.removeEventListener("scroll", mark);
      lines.disconnect();
      ends();
    };
  }, [ref, above, below]);
}
