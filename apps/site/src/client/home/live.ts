// The live app in the first screen: the demo page (/demo) in a frame of this origin, over a still of
// its first frame. A short film plays on it (film.ts). The first click makes the app the visitor's,
// where the film stood, and lands where it was made; Try It Here does the same and grows the window
// until the app is all there is (grow.ts). With Reduce Motion the app is live and nothing plays.
//
// Until then the app takes no wheel, click or key. In its place it gives them back when the pointer
// leaves or on Escape with nothing open in it; grown, Escape puts it back.
import { APP_WIDTH, READY, RELEASE, SHOWS, type Shows } from "../protocol.ts";
import { click, playFilm } from "./film.ts";
import { growing } from "./grow.ts";
import { quiet, scene } from "./scenes.ts";
import type { Everything } from "./wall.ts";
import { runYours } from "./yours.ts";

export interface Live {
  /** The app is the visitor's, as large as the browser's window. `from`: what was pressed. */
  grow(from: HTMLElement): void;
  /** Says something to the demo, as soon as it can hear it. */
  post(message: { type: string }): void;
  /** Hears which library is open in it, each time that another is. */
  onShows: (shows: Shows) => void;
}

export function runLive(win: HTMLElement, everything: Everything): Live {
  const take = win.querySelector(".take") as HTMLButtonElement;
  const pointer = win.querySelector(".hand") as SVGElement;
  const frame = document.createElement("iframe");
  frame.title = "Squurl, running with a sample library";
  frame.tabIndex = -1;
  // Out of reach until it is handed over: no focus, pointer or screen reader wanders into it.
  frame.inert = true;
  frame.src = win.dataset.demo ?? "";

  let zoom = 1;
  const size = () => {
    zoom = Math.min(1, win.clientWidth / APP_WIDTH);
    win.style.setProperty("--zoom", String(zoom));
    frame.style.width = `${win.clientWidth / zoom}px`;
    frame.style.height = `${win.clientHeight / zoom}px`;
    frame.style.transform = zoom === 1 ? "" : `scale(${zoom})`;
  };
  size();
  addEventListener("resize", size, { passive: true });
  const growth = growing(win, size);
  pointer.before(frame);

  let taken = false;
  let looked = () => false;
  scene(win, async ({ mine }) => {
    looked = mine;
  });

  const handOver = () => {
    taken = true;
    delete win.dataset.playing;
    win.dataset.yours = "";
    frame.inert = false;
    frame.tabIndex = 0;
    // The window is in view already (it was clicked, or its button has focus): no scroll jump.
    frame.focus({ preventScroll: true });
    frame.contentWindow?.focus();
  };
  take.addEventListener("click", (e) => {
    handOver();
    const view = frame.contentWindow;
    // From the keyboard there is nothing under a pointer to press.
    if (e.detail === 0 || !view) return;
    const box = win.getBoundingClientRect();
    const at = { x: (e.clientX - box.left) / zoom, y: (e.clientY - box.top) / zoom };
    const el = frame.contentDocument?.elementFromPoint(at.x, at.y);
    if (el) click(view, el, at);
  });

  const give = () => {
    if (!("yours" in win.dataset)) return;
    delete win.dataset.yours;
    frame.inert = true;
    frame.tabIndex = -1;
    // The keys come back with the wheel: focus left in the app would keep Space and the arrows.
    if (document.activeElement === frame) frame.blur();
  };
  // Grown, it is all there is: nothing else could have the keys.
  const left = () => {
    if (!growth.grown) give();
  };
  win.addEventListener("pointerleave", left);
  frame.addEventListener("blur", left);

  // Inert does not stop the app's own script: a focus() inside the frame takes the browser's focus
  // with it, in WebKit and Chromium alike, and Space, the arrows and Page Down would go to an app
  // nobody handed them to. The page takes them straight back, once the app's script has finished (a
  // microtask, before any key). Only the frame's own window hears the focus arrive in WebKit, and
  // blurring the frame does nothing there: focusing this page's window works in both.
  frame.addEventListener("load", () => {
    frame.contentWindow?.addEventListener("focus", () => {
      if ("yours" in win.dataset) return;
      queueMicrotask(() => {
        if (!("yours" in win.dataset) && frame.contentDocument?.hasFocus()) window.focus();
      });
    });
  });

  /** What was said before the demo could hear it. */
  const early: { type: string }[] = [];
  addEventListener("message", (e: MessageEvent) => {
    if (e.origin !== location.origin || e.source !== frame.contentWindow) return;
    const type = (e.data as { type?: unknown } | null)?.type;
    if (type === RELEASE) {
      if (growth.grown) return growth.putBack();
      give();
      take.focus({ preventScroll: true });
    } else if (type === SHOWS) live.onShows(e.data as Shows);
    else if (type === READY && !("live" in win.dataset)) {
      win.dataset.live = "";
      for (const message of early.splice(0)) live.post(message);
      if (taken) return frame.contentWindow?.focus();
      if (quiet) return;
      const now = { zoom: () => zoom, looked: () => looked(), taken: () => taken };
      void playFilm({ win, frame, pointer, everything, ...now });
    }
  });

  const live: Live = {
    grow(from) {
      growth.grow(() => {
        give();
        from.focus({ preventScroll: true });
      });
      handOver();
    },
    post(message) {
      if ("live" in win.dataset) frame.contentWindow?.postMessage(message, location.origin);
      else early.push(message);
    },
    onShows: () => {},
  };
  runYours(win, document.getElementById("yours") as HTMLElement, live);
  return live;
}
