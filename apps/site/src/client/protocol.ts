// Shared by the home page and the demo page it frames. Keep it free of side effects.

/** Screens that get the live app: a Mac's, or one like it. Keep in step with base.css
 * (`.for-mac`), which offers the others the page for later in its place. */
export const LIVE_QUERY = "(min-width: 768px) and (hover: hover) and (pointer: fine)";

/** The app's own least width. In less room it is shown smaller, never narrower. */
export const APP_WIDTH = 800;

/** Message the demo page posts to its parent once the app has drawn its library. */
export const READY = "squurl-demo-ready";

/** Message the demo page posts when Escape, with nothing open in the app, asks to leave it. */
export const RELEASE = "squurl-demo-release";
