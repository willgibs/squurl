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

/** Message the page posts to the demo with somebody's own pictures, to be opened as a library. */
export const OWN = "squurl-demo-own";
export interface OwnPictures {
  type: typeof OWN;
  /** What their folder is called. */
  name: string;
  files: File[];
  /** So many there were: more than `files` holds where that is all it takes. */
  of: number;
}

/** Message the page posts to have the sample library back. */
export const SAMPLES = "squurl-demo-samples";

/** Message the page posts to have everything drawn as one picture, as the app's own command does. */
export const KEEP = "squurl-demo-keep";

/** Message the demo posts once another library is open in it. */
export const SHOWS = "squurl-demo-shows";
export interface Shows {
  type: typeof SHOWS;
  /** Somebody's own pictures: how many are there, of how many, and how many could not be read. */
  own: { count: number; of: number; unread: number } | null;
}
