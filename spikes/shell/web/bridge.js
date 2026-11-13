// Page side of the native bridge. One message handler ("squurl") with replies.
export function call(cmd, args = {}) {
  return window.webkit.messageHandlers.squurl.postMessage({ cmd, args });
}

export function log(msg) { return call('log', { msg: String(msg) }); }

export function stats(values) {
  const s = [...values].sort((a, b) => a - b);
  const pct = (p) => s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0;
  const mean = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length);
  return { n: s.length, p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), max: s[s.length - 1] ?? 0, mean };
}

// Native -> page events arrive through callAsyncJavaScript calling this.
const pushes = [];
window.__squurlPush = (e) => {
  pushes.push({ i: e.i, burst: !!e.burst, at: performance.now() });
  window.dispatchEvent(new CustomEvent('squurl', { detail: e }));
  return true;
};
window.__squurlPushStats = () => {
  const seq = pushes.filter((p) => !p.burst), burst = pushes.filter((p) => p.burst);
  return {
    received: pushes.length,
    burstArrivalSpanMs: burst.length ? burst[burst.length - 1].at - burst[0].at : 0,
    burstInOrder: burst.every((p, i) => p.i === i),
  };
};

// Window drag regions: report rects of [data-drag-region] and [data-no-drag] whenever layout changes.
export function trackDragRegions() {
  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
  let pending = false;
  const send = () => {
    pending = false;
    call('chrome.setDragRegions', {
      drag: [...document.querySelectorAll('[data-drag-region]')].map(rect),
      noDrag: [...document.querySelectorAll('[data-no-drag]')].map(rect),
    });
  };
  const schedule = () => { if (!pending) { pending = true; requestAnimationFrame(send); } };
  new ResizeObserver(schedule).observe(document.documentElement);
  new MutationObserver(schedule).observe(document.body, { subtree: true, childList: true, attributes: true });
  send();
  return send;
}
