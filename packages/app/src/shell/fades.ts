import { type RefObject, useLayoutEffect } from "react";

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
    mark();
    el.addEventListener("scroll", mark, { passive: true });
    if (typeof ResizeObserver === "undefined") return () => el.removeEventListener("scroll", mark);
    const watch = new ResizeObserver(mark);
    watch.observe(el);
    const watchLines = () => {
      for (const line of el.children) watch.observe(line);
      mark();
    };
    watchLines();
    const lines = new MutationObserver((changes) => {
      // One that has left counts as of no size, high up in the page, where a frame cannot tell of it.
      for (const { removedNodes } of changes)
        for (const gone of removedNodes) if (gone instanceof Element) watch.unobserve(gone);
      watchLines();
    });
    lines.observe(el, { childList: true });
    return () => {
      el.removeEventListener("scroll", mark);
      watch.disconnect();
      lines.disconnect();
    };
  }, [ref, above, below]);
}
