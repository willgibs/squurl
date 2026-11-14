// The site's own script, on every content page (budget: 5 KB gzipped). The page works without it.
//
// On a Mac-sized screen it frames the live demo (/demo) over the still once the page has loaded,
// the browser is idle and the hero is in view. On a phone (narrow or coarse pointer) it never
// does, so neither the demo page nor the app bundle is requested; it shows "send to your Mac".

import { DEMO_WIDTH, PHONE_QUERY, READY } from "./protocol.ts";

function whenIdle(run: () => void): void {
  const idle = () => {
    if ("requestIdleCallback" in window) requestIdleCallback(run, { timeout: 2000 });
    else setTimeout(run, 200);
  };
  if (document.readyState === "complete") idle();
  else addEventListener("load", idle, { once: true });
}

function mountDemo(frame: HTMLElement, src: string): void {
  const iframe = document.createElement("iframe");
  iframe.className = "demo-app";
  iframe.title = "Squurl, running with a sample library";
  // Out of the tab order and the pointer's way until the visitor chooses to use it, so the page's
  // own keys, scrolling and text selection are never taken.
  iframe.tabIndex = -1;
  iframe.src = src;

  const fit = () => frame.style.setProperty("--demo-scale", String(frame.clientWidth / DEMO_WIDTH));
  fit();
  new ResizeObserver(fit).observe(frame);

  const use = document.createElement("button");
  use.type = "button";
  use.className = "demo-use";
  // STAND-IN wording.
  use.textContent = "Try it";

  const activate = () => {
    frame.dataset.active = "";
    iframe.tabIndex = 0;
    iframe.focus();
    iframe.contentWindow?.focus();
  };
  const release = () => {
    if (!("active" in frame.dataset)) return;
    delete frame.dataset.active;
    iframe.tabIndex = -1;
  };
  use.addEventListener("click", activate);
  // The pointer leaving hands wheel and clicks back to the page; keys stay with the app until
  // focus moves (a click on the page, Tab).
  frame.addEventListener("pointerleave", release);
  iframe.addEventListener("blur", release);

  addEventListener("message", (e: MessageEvent) => {
    if (e.origin !== location.origin || e.source !== iframe.contentWindow) return;
    if ((e.data as { type?: unknown } | null)?.type !== READY) return;
    frame.dataset.state = "live";
    frame.append(use);
  });
  frame.dataset.state = "loading";
  frame.append(iframe);
}

function scheduleDemo(frame: HTMLElement): void {
  const src = frame.dataset.demo;
  if (!src || matchMedia(PHONE_QUERY).matches) return;
  whenIdle(() => {
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      mountDemo(frame, src);
    });
    seen.observe(frame);
  });
}

function setupShare(button: HTMLButtonElement): void {
  if (!matchMedia(PHONE_QUERY).matches) return;
  button.hidden = false;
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

const frame = document.querySelector<HTMLElement>("[data-demo]");
if (frame) scheduleDemo(frame);
const share = document.querySelector<HTMLButtonElement>("[data-share]");
if (share) setupShare(share);
