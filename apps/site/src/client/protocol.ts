// Shared by the shell (the framing page) and the demo page. Keep it free of side effects.

/** Screens that get the still and never the demo. Keep in step with site.css. */
export const PHONE_QUERY = "(max-width: 767px), (pointer: coarse)";

/** Message the demo page posts to its parent once the app has drawn its library. */
export const READY = "squurl-demo-ready";

/** The demo's own size in CSS px; it is scaled to the frame, so its layout never reflows. */
export const DEMO_WIDTH = 1280;
export const DEMO_HEIGHT = 800;
