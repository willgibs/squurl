// The live demo: the real interface (@squurl/app) on the sample library, full frame. The library
// is in memory only: a reload or a new visit starts from the same one.
// The home page shows this page in an iframe, so the app's window-level keys, focus, styles and
// scrolling stay inside its own document.
import "@squurl/app/styles.css";
import "./demo.css";
import { App } from "@squurl/app";
import { memoryPreferences, sampleHost } from "@squurl/app/sample";
import { openSampleCore } from "@squurl/core-mock/sample";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

/** protocol.ts READY, written out: importing it would split it into a chunk the shell then has
 * to fetch as a second script. The tests fail if the two drift apart (the demo never goes live). */
const READY = "squurl-demo-ready";
/** protocol.ts RELEASE, written out for the same reason. */
const RELEASE = "squurl-demo-release";

/** Tells the framing page the app has drawn its library (or given up waiting, after 5 s). */
function announceWhenSettled(): void {
  const started = performance.now();
  const check = () => {
    const shell = document.querySelector(".sq-shell");
    if ((shell && !shell.hasAttribute("data-settling")) || performance.now() - started > 5000) {
      // Two frames later the grid's images have had a frame to start; the parent cross-fades.
      requestAnimationFrame(() => {
        if (window.parent !== window) {
          window.parent.postMessage({ type: READY }, location.origin);
        }
      });
      return;
    }
    requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
}

/** What the app may have open. First, word for word, `MODAL_SELECTOR.surface` from `modalOpen` in
 * @squurl/ui (packages/ui/src/modal.ts: the pairing panel, Settings, the palette, the focused
 * view); the site depends on @squurl/app, not @squurl/ui, so it cannot import it (the tests fail if
 * the two drift apart). Then what else takes Escape: popovers, menus, an open select, the inspector. */
const OPEN = [
  "[role='alertdialog'], [data-sq-modal], [aria-modal='true']",
  "[role='dialog'], [role='menu'], [role='listbox'][data-state='open'], aside[aria-label='Inspector']",
].join(", ");
/** Up, by modalOpen's rule: not inside anything inert or hidden (the palette stays mounted while
 * closed, inert, and fades out after closing). And drawn, which modalOpen does not ask: the focused
 * view's layer stays a modal dialog while closed, only invisible. */
const showing = (el: Element) =>
  el.closest("[inert], [hidden]") === null &&
  el.getClientRects().length > 0 &&
  getComputedStyle(el).visibility !== "hidden";

/** Escape with nothing open in the app (no modal surface, popup, inspector or typed search) asks
 * the page to take the keyboard back. Captured before the app sees it, so it never closes and
 * leaves at once; nor does a key held a moment too long, whose repeats close nothing in the app. */
addEventListener(
  "keydown",
  (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.repeat || window.parent === window) return;
    const open = [...document.querySelectorAll(OPEN)].some(showing);
    const field = document.activeElement;
    const typed = field instanceof HTMLInputElement && field.value !== "";
    if (open || typed) return;
    window.parent.postMessage({ type: RELEASE }, location.origin);
  },
  { capture: true },
);

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");

const samples = openSampleCore();
const { client, host } = sampleHost(samples.client, { pictureOf: samples.pictureOf });

/** The size its cards start at, for a window smaller than a Mac's: `/demo?cards=small`. */
const cards = new URLSearchParams(location.search).get("cards");
if (cards) host.preferences = memoryPreferences({ "grid.cardSize": JSON.stringify(cards) });

// A browser's window has no buttons of its own over the page. The home page draws a Mac's over the
// frame (`.lights`), and the app leaves them their corner.
host.windowControls = window.parent !== window;

createRoot(root).render(
  <StrictMode>
    <App client={client} host={host} />
  </StrictMode>,
);
announceWhenSettled();
