// What the interface works out from the size of a box on the page.
import { flushSync } from "react-dom";

type Box = Element | null | undefined;

const heard = new Set<{ boxes: Box[]; measure(): void }>();
let watch: ResizeObserver | undefined;

/**
 * Runs `measure` now, and each time one of `boxes` changes size: before the frame at the new size is
 * drawn, and with the state it sets drawn in that frame. Set in an observer of its own, state is
 * drawn a frame later: the window then shows its new size once with what was laid out for the old
 * one. One observer serves everyone, so that what a new size changes is one drawing. What `measure`
 * sets must leave the size of `boxes` alone: it could not be observed in the same frame. Returns
 * what ends it, for an effect to return.
 */
export function onResize(boxes: Box[], measure: () => void): () => void {
  watch ??= new ResizeObserver((entries) => {
    const changed = entries.map((e) => e.target as Box);
    flushSync(() => {
      for (const one of heard) if (one.boxes.some((b) => changed.includes(b))) one.measure();
    });
  });
  measure();
  const one = { boxes, measure };
  heard.add(one);
  for (const b of boxes) if (b) watch.observe(b);
  return () => {
    heard.delete(one);
    const still = [...heard].flatMap((other) => other.boxes);
    for (const b of boxes) if (b && !still.includes(b)) watch?.unobserve(b);
  };
}
