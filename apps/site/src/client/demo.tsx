// The live demo: the real interface (@squurl/app) against the in-browser mock core, full frame.
// The home page shows this page in an iframe, so the app's window-level keys, focus, styles and
// scrolling stay inside its own document.
import "./zod-jitless.ts";
import "@squurl/app/styles.css";
import "./demo.css";
import type { Event, RequestEnvelope, ResponseEnvelope } from "@squurl/api/types";
import { App, type HostServices } from "@squurl/app";
import { sampleHost } from "@squurl/app/sample";
import sampleLibrary from "@squurl/app/sample-library";
import { createCoreClient, type Transport } from "@squurl/core-client";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { FromWorker, ToWorker } from "./demo-worker.ts";

/** protocol.ts READY, written out: importing it would split it into a chunk the shell then has
 * to fetch as a second script. The tests fail if the two drift apart (the demo never goes live). */
const READY = "squurl-demo-ready";
/** protocol.ts RELEASE, written out for the same reason. */
const RELEASE = "squurl-demo-release";

/** Each sample's picture by its source address (the object's page at its museum). */
const PICTURES = new Map(sampleLibrary.items.map((item) => [item.sourceUrl, item.file]));

function workerTransport(worker: Worker): Transport {
  const pending = new Map<string, (res: ResponseEnvelope) => void>();
  const handlers = new Set<(event: Event) => void>();
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const parsed = JSON.parse(e.data.json);
    if (e.data.type === "event") {
      for (const h of handlers) h(parsed as Event);
      return;
    }
    const res = parsed as ResponseEnvelope;
    const id = res.id ?? "";
    pending.get(id)?.(res);
    pending.delete(id);
  };
  return {
    send: (request: RequestEnvelope) =>
      new Promise((resolve) => {
        pending.set(request.id, resolve);
        worker.postMessage({ type: "req", json: JSON.stringify(request) } satisfies ToWorker);
      }),
    subscribe: (handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
}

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

// The framing page fixes the appearance when the site does (site.config.ts); otherwise the app
// follows the system, as the tokens do with no data-scheme.
const scheme = new URLSearchParams(location.search).get("scheme");
if (scheme === "light" || scheme === "dark") document.documentElement.dataset.scheme = scheme;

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
 * leaves at once. */
addEventListener(
  "keydown",
  (e: KeyboardEvent) => {
    if (e.key !== "Escape" || window.parent === window) return;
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

const worker = new Worker(new URL("./demo-worker.ts", import.meta.url), { type: "module" });
worker.postMessage({ type: "init" } satisfies ToWorker);
// noArt: the site ships no generated art, so an address saved in this visit shows the placeholder.
const sample = sampleHost(createCoreClient(workerTransport(worker)), { noArt: true });
const client = sample.client;
/** A sample's card shows its grid picture, the focused view its full one; anything added in this
 * visit keeps what the sample host gives it. */
const host: HostServices = {
  ...sample.host,
  mediaUrl(item, use) {
    const file = item.sourceUrl === undefined ? undefined : PICTURES.get(item.sourceUrl);
    if (file === undefined) return sample.host.mediaUrl(item, use);
    return `/samples/${use === "focus" ? "full" : "grid"}/${file}.webp`;
  },
};

createRoot(root).render(
  <StrictMode>
    <App client={client} host={host} />
  </StrictMode>,
);
announceWhenSettled();
