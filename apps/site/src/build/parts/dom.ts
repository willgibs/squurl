// A document to draw in while the site is built, in the worker's own globals: enough of a browser
// for React and the app's parts to stand in. It has no layout, so nothing in it has a size but what
// is given here.
import { parseHTML } from "linkedom";

/** The window the parts are drawn in: the panel the home page shows the open board in. */
export const SIZE = { width: 1260, height: 480 };

export function installDocument(): void {
  const window = parseHTML("<!doctype html><html lang='en'><head></head><body></body></html>");
  const nothing = () => {};
  const watcher = class {
    observe = nothing;
    unobserve = nothing;
    disconnect = nothing;
  };
  const given: Record<string, unknown> = {
    window: globalThis,
    document: window.document,
    ResizeObserver: watcher,
    matchMedia: () => ({
      matches: false,
      addEventListener: nothing,
      removeEventListener: nothing,
    }),
    getComputedStyle: () => ({ getPropertyValue: () => "", color: "rgb(0, 0, 0)" }),
    requestAnimationFrame: (fn: (t: number) => void) => setTimeout(() => fn(performance.now()), 0),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    CSS: { supports: () => true },
    // A picture the app reads the colors under its words from: none is read here.
    Image: class {
      decode = () => new Promise<never>(nothing);
    },
    addEventListener: nothing,
    removeEventListener: nothing,
    innerWidth: SIZE.width,
    innerHeight: SIZE.height,
    devicePixelRatio: 2,
  };
  for (const name of [
    "Node",
    "Element",
    "HTMLElement",
    "SVGElement",
    "HTMLInputElement",
    "HTMLIFrameElement",
    "DocumentFragment",
    "Text",
    "Event",
    "CustomEvent",
    "MutationObserver",
    "NodeFilter",
  ])
    given[name] = (window as unknown as Record<string, unknown>)[name];
  for (const [name, value] of Object.entries(given))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

  const { prototype } = (window as unknown as { HTMLElement: { prototype: HTMLElement } })
    .HTMLElement;
  const is = (name: string, value: unknown) =>
    Object.defineProperty(prototype, name, { value, configurable: true, writable: true });
  is("clientWidth", SIZE.width);
  is("clientHeight", SIZE.height);
  for (const none of ["offsetWidth", "offsetHeight", "scrollTop", "scrollHeight"]) is(none, 0);
  is("focus", nothing);
  is("blur", nothing);
  is("getAnimations", () => []);
  is("getBoundingClientRect", () => ({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: SIZE.width,
    bottom: SIZE.height,
    ...SIZE,
  }));
}
