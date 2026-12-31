// The app's window grows out of the page until it fills the browser's, and goes back to its place: on
// the spring by which the app opens a picture. The app is laid out for the larger window at once, and
// the window opens over it, so that nothing in it is drawn at a size it does not have.
import { SPRING_MORPH, springEasing } from "@squurl/tokens";
import { hold, quiet } from "./scenes.ts";

export interface Growing {
  /** Grown, or on its way to be. */
  readonly grown: boolean;
  /** `back` is called once the window is on its way to its place again. */
  grow(back: () => void): void;
  putBack(): void;
}

const { easing, duration } = springEasing(SPRING_MORPH);

/** `size` lays the app out for the window as it is now. */
export function growing(win: HTMLElement, size: () => void): Growing {
  const place = win.parentElement as HTMLElement;
  let left: (() => void) | null = null;
  const others: HTMLElement[] = [];
  let way: Animation | null = null;

  const shape = (
    box: { left: number; top: number; width: number; height: number },
    corner: string,
  ) => ({
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    borderRadius: corner,
  });
  /** Where it stands in the page. */
  const small = () => shape(place.getBoundingClientRect(), "16px");
  const large = () => shape({ left: 0, top: 0, width: innerWidth, height: innerHeight }, "0px");
  /** From where it is now, also from halfway. */
  const go = (from: Keyframe, to: Keyframe) => {
    way?.cancel();
    way = win.animate([from, to], quiet ? { duration: 0 } : { duration, easing });
    return way.finished;
  };

  const putBack = () => {
    if (!left) return;
    const back = left;
    left = null;
    const from = shape(win.getBoundingClientRect(), getComputedStyle(win).borderRadius);
    delete win.dataset.full;
    win.dataset.shrinks = "";
    for (const el of others.splice(0)) el.inert = false;
    back();
    go(from, small()).then(
      () => {
        delete win.dataset.shrinks;
        delete document.documentElement.dataset.app;
        size();
        hold(false);
      },
      // Taken up again on its way.
      () => {},
    );
  };

  win.addEventListener("keydown", (e) => {
    if (e.key === "Escape") putBack();
  });
  for (const el of win.querySelectorAll(".back, .lights")) el.addEventListener("click", putBack);

  return {
    get grown() {
      return left !== null;
    },
    grow(back) {
      if (left) return;
      left = back;
      const from = shape(win.getBoundingClientRect(), getComputedStyle(win).borderRadius);
      delete win.dataset.shrinks;
      win.dataset.full = "";
      document.documentElement.dataset.app = "";
      hold(true);
      // Nothing else is there while the app is all there is.
      for (let el: HTMLElement = win; el !== document.body; el = el.parentElement as HTMLElement)
        for (const other of (el.parentElement as HTMLElement).children)
          if (
            other !== el &&
            other instanceof HTMLElement &&
            !other.inert &&
            !win.contains(other)
          ) {
            other.inert = true;
            others.push(other);
          }
      size();
      go(from, large()).catch(() => {});
    },
    putBack,
  };
}
