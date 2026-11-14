// Shared by the shell (the framing page) and the demo page. Keep it free of side effects.

/** Screens that get the still and never the demo: phones, narrow windows and touch screens.
 * Keep in step with site.css (767/768 and `pointer: coarse`). */
export const PHONE_QUERY = "(max-width: 767px), (pointer: coarse)";

/** Message the demo page posts to its parent once the app has drawn its library. */
export const READY = "squurl-demo-ready";

/** Message the demo page posts when Escape, with nothing open in the app, asks to leave it. */
export const RELEASE = "squurl-demo-release";
