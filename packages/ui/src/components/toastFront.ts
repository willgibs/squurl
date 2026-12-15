/**
 * The toast in front, for tests that pick a toast. Toasts have `limit={1}` (Toast.tsx): a toast
 * that another replaces stays in the DOM, `inert` and `data-limited`, and one on its way out keeps
 * `data-ending-style` until its exit ends, so `.sq-toast` alone can match two. Free of imports, so
 * a Playwright spec can import it without loading React.
 */
export const FRONT_TOAST = ".sq-toast:not([data-limited]):not([data-ending-style])";
