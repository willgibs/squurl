// What the interface works out from the size of a box on the page.
import { flushSync } from "react-dom";

type Box = Element | null | undefined;

const heard = new Set<{ boxes: Box[]; measure(): void; first: boolean }>();
let watch: ResizeObserver | undefined;
/** Boxes to watch from the next frame on. */
const waiting = new Set<Element>();

const isHeard = (box: Element) => [...heard].some((one) => one.boxes.includes(box));

/** Tells everyone whose boxes changed size, and has what they set drawn. */
function tell(changed: Box[]): void {
  for (const first of [true, false])
    flushSync(() => {
      for (const one of heard)
        if (one.first === first && one.boxes.some((b) => changed.includes(b))) one.measure();
    });
}

/**
 * Watches `box` from the next frame on. A frame tells a size only of what lies deeper than the
 * shallowest box it has told, and leaves the rest for the next one with an error ("ResizeObserver
 * loop completed with undelivered notifications"). Two things keep to that:
 * - Drawing what was measured also draws what else was waiting to be drawn, which can be a whole new
 *   page. So no box is watched anew while sizes are told, only as a frame begins. Nothing is missed:
 *   it was just measured, and is told of in the first frame that it is watched in.
 * - The page itself is watched too. As the window changes size it is told first, and whatever comes
 *   up in that frame lies deeper: a tooltip, which stands at the end of the page, say.
 */
function look(box: Element): void {
  if (waiting.size === 0) requestAnimationFrame(watchWaiting);
  waiting.add(box);
}

function watchWaiting(): void {
  if (!watch) {
    watch = new ResizeObserver((entries) => tell(entries.map((e) => e.target)));
    watch.observe(document.documentElement);
  }
  for (const box of waiting) if (isHeard(box)) watch.observe(box);
  waiting.clear();
}

/**
 * Runs `measure` now, and each time one of `boxes` changes size: before the frame at the new size is
 * drawn, and with the state it sets drawn in that frame. Set in an observer of its own, state is
 * drawn a frame later: the window then shows its new size once with what was laid out for the old
 * one. One observer serves everyone, so that what a new size changes is one drawing. What `measure`
 * sets must leave the size of `boxes` alone: it could not be observed in the same frame. Returns
 * what ends it, for an effect to return.
 *
 * `first`: what it sets changes the room others measure, such as a sidebar that folds. It is drawn
 * before they measure, or they would lay out for a room that is gone, and then again.
 */
export function onResize(boxes: Box[], measure: () => void, first = false): () => void {
  measure();
  const one = { boxes, measure, first };
  heard.add(one);
  for (const b of boxes) if (b) look(b);
  return () => {
    heard.delete(one);
    for (const b of boxes) if (b && !isHeard(b)) watch?.unobserve(b);
  };
}
