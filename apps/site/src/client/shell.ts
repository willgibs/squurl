// The site's own script, on every content page (budget: 5 KB gzipped). The page works without it.
//
// - On a wide screen with a fine pointer it frames the live demo (/demo) beneath the still, once
//   the page has loaded, the browser is idle and the window is in view, and cross-fades to it.
//   The app takes no wheel, click or key until the visitor clicks into it (or presses Return on
//   the window); the pointer leaving, focus leaving, or Escape with nothing open hands it back.
// - On a phone, a narrow window or a touch screen it never does, so neither the demo page nor the
//   app bundle is requested; "Send This Page to Your Mac" opens the share sheet.
// - It marks the chapters whose heading may pin (docs/design/site.md §6).

import { DEMO_ROOM_QUERY, PHONE_QUERY, READY, RELEASE } from "./protocol.ts";

/** --site-pin-top in site-tokens.css. */
const PIN_TOP = 96;

function whenIdle(run: () => void): void {
  const idle = () => {
    if ("requestIdleCallback" in window) requestIdleCallback(run, { timeout: 2000 });
    else setTimeout(run, 200);
  };
  if (document.readyState === "complete") idle();
  else addEventListener("load", idle, { once: true });
}

function mountDemo(stage: HTMLElement, win: HTMLElement, src: string): void {
  const iframe = document.createElement("iframe");
  iframe.className = "demo-app";
  iframe.title = "Squurl, running with a sample library";
  iframe.tabIndex = -1;
  // Inert until handed over: no focus, pointer or screen-reader cursor wanders into the app on the
  // way down the page; the button over the window is the one way in.
  iframe.inert = true;
  // The app draws in the page's appearance when the page fixes one (site.config.ts).
  const scheme = document.documentElement.dataset.scheme;
  iframe.src = scheme ? `${src}?scheme=${scheme}` : src;

  const use = document.createElement("button");
  use.type = "button";
  use.className = "demo-use";
  // STAND-IN wording: the accessible name of the window before it is handed over.
  use.setAttribute("aria-label", "Use the live app. Press Escape inside it to leave.");
  use.setAttribute("aria-describedby", "live-hint");

  const activate = () => {
    win.dataset.active = "";
    stage.dataset.used = "";
    iframe.inert = false;
    iframe.tabIndex = 0;
    // The window is in view already (it was clicked, or its button has focus): no scroll jump.
    iframe.focus({ preventScroll: true });
    iframe.contentWindow?.focus();
  };
  const release = () => {
    if (!("active" in win.dataset)) return;
    delete win.dataset.active;
    iframe.tabIndex = -1;
    iframe.inert = true;
    // The keys come back with the wheel: focus left in the app would keep Space and the arrows.
    if (document.activeElement === iframe) iframe.blur();
  };
  use.addEventListener("click", activate);
  // The pointer leaving, focus leaving (Tab, a click on the page) or Escape hands the window back.
  win.addEventListener("pointerleave", release);
  iframe.addEventListener("blur", release);
  // Inert does not stop the app's own script: a focus() inside the frame takes the browser's focus
  // with it, in WebKit and Chromium alike. The app does that after the keys have come back (a view
  // closed with Escape hands focus to its grid when it settles, after the pointer may have left),
  // and Space, the arrows and PageDown would go to an app nobody handed them to. The page takes
  // them straight back, once the app's own script has finished (a microtask, before any key).
  // WebKit needs both halves: after a hand-back it leaves no frame focused, so only the frame's
  // window (this site's own page) hears the focus arrive; and the frame was never this page's
  // focused element, so blurring it does nothing, while focusing this page's own view works.
  iframe.addEventListener("load", () => {
    iframe.contentWindow?.addEventListener("focus", () => {
      if ("active" in win.dataset) return;
      queueMicrotask(() => {
        if (!("active" in win.dataset) && iframe.contentDocument?.hasFocus()) window.focus();
      });
    });
  });

  addEventListener("message", (e: MessageEvent) => {
    if (e.origin !== location.origin || e.source !== iframe.contentWindow) return;
    const type = (e.data as { type?: unknown } | null)?.type;
    if (type === READY && win.dataset.state !== "live") {
      win.dataset.state = "live";
      stage.dataset.live = "";
      win.querySelector(".poster")?.setAttribute("aria-hidden", "true");
      win.append(use);
    } else if (type === RELEASE) {
      release();
      use.focus({ preventScroll: true });
    }
  });
  win.dataset.state = "loading";
  win.append(iframe);
}

function scheduleDemo(stage: HTMLElement, win: HTMLElement): void {
  const src = win.dataset.demo;
  if (!src || matchMedia(PHONE_QUERY).matches || !matchMedia(DEMO_ROOM_QUERY).matches) return;
  whenIdle(() => {
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      mountDemo(stage, win, src);
    });
    seen.observe(win);
  });
}

function setupShare(button: HTMLButtonElement): void {
  const label = button.textContent;
  button.addEventListener("click", async () => {
    const url = location.href.split("#")[0] ?? location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: document.title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      button.textContent = "Link copied";
      setTimeout(() => {
        button.textContent = label;
      }, 2400);
    } catch {
      // Dismissed share sheet, or no clipboard access: nothing to undo.
    }
  });
}

/** As long as the app's Connect panel reads "Copied" (COPIED_MS in @squurl/ui's ConnectAppPanel). */
const COPIED_MS = 2000;

/** "Copy" beside a command line: the install line on /download, the command line on /agents. */
function setupCopy(button: HTMLButtonElement): void {
  const label = button.textContent;
  // Once per press: not again while a copy is on its way or the button reads "Copied".
  let busy = false;
  button.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    try {
      await navigator.clipboard.writeText(button.dataset.copy ?? "");
      button.textContent = "Copied";
      setTimeout(() => {
        button.textContent = label;
        busy = false;
      }, COPIED_MS);
    } catch {
      // No clipboard access: the line stays on the page to select.
      busy = false;
    }
  });
}

/** A heading pins only where its chapter's content is taller than it plus the pin offset. */
function markPins(): void {
  for (const chapter of document.querySelectorAll<HTMLElement>(".chapter")) {
    const head = chapter.querySelector<HTMLElement>(".chapter-pin");
    const body = chapter.querySelector<HTMLElement>(".chapter-body");
    if (head && body)
      chapter.toggleAttribute("data-pin", body.offsetHeight >= head.offsetHeight + PIN_TOP);
  }
}

const stage = document.querySelector<HTMLElement>("[data-stage]");
const win = stage?.querySelector<HTMLElement>("[data-demo]");
if (stage && win) scheduleDemo(stage, win);
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-share]")) setupShare(b);
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-copy]")) setupCopy(b);
markPins();
addEventListener("resize", markPins, { passive: true });
