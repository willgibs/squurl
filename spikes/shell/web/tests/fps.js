import { call, stats } from '../bridge.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Records requestAnimationFrame deltas for `ms` and buckets them.
export function recordRaf(ms) {
  return new Promise((resolve) => {
    const deltas = []; let last; let t0;
    const tick = (t) => {
      if (t0 === undefined) t0 = t;
      if (last !== undefined) deltas.push(t - last);
      last = t;
      if (t - t0 < ms) requestAnimationFrame(tick); else resolve(deltas);
    };
    requestAnimationFrame(tick);
  });
}

export function histogram(deltas) {
  // rAF timestamps are clamped to whole milliseconds, so 8.33 ms frames read as 8 or 9 (7 with jitter).
  const buckets = [
    ['<6', 0, 6], ['6-11 (~120Hz)', 6, 11], ['11-15 (between)', 11, 15],
    ['15-19 (~60Hz)', 15, 19], ['19-30', 19, 30], ['30-50', 30, 50], ['>=50', 50, Infinity],
  ];
  const h = {};
  for (const [name, lo, hi] of buckets) h[name] = deltas.filter((d) => d >= lo && d < hi).length;
  const total = deltas.reduce((a, b) => a + b, 0);
  return { frames: deltas.length, seconds: total / 1000, avgFps: deltas.length / (total / 1000), buckets: h, ms: stats(deltas) };
}

export default async function ({ params, main }) {
  const anim = params.get('test') === 'fps-anim';
  await sleep(600); // let the window settle and become frontmost
  const info = await call('native.info');
  const nativeBaseline = await call('native.displayLinkSample', { seconds: 1 });
  const out = { info, nativeDisplayLink: nativeBaseline };

  if (!anim) {
    out.raf = histogram(await recordRaf(5000));
    out.windowAfter = (await call('native.info')).window;
    return out;
  }

  // Animations: CSS keyframes on transform, Web Animations on transform (both compositor-eligible),
  // and Web Animations on `left` (main-thread, so it can only update per rendering update).
  main.innerHTML = '<div class="panel" style="height:300px;position:relative">' +
    '<div class="box spin" id="css"></div><div class="box" id="waapi" style="left:200px;top:40px;background:#3a3"></div>' +
    '<div class="box" id="waLeft" style="left:360px;top:40px;background:#33e"></div></div>';
  const wa = document.getElementById('waapi').animate([{ transform: 'translateY(0)' }, { transform: 'translateY(150px)' }],
    { duration: 1000, iterations: Infinity, direction: 'alternate' });
  const left = document.getElementById('waLeft');
  left.animate([{ left: '360px' }, { left: '600px' }], { duration: 1000, iterations: Infinity, direction: 'alternate' });

  // Main-thread `left` animation: count distinct offsetLeft values per rAF tick.
  const rafPromise = recordRaf(4000);
  let distinctLeft = 0, lastLeft = null, leftSamples = 0;
  const sampler = () => {
    const v = getComputedStyle(left).left;
    leftSamples++; if (v !== lastLeft) { distinctLeft++; lastLeft = v; }
    if (leftSamples < 10000) requestAnimationFrame(sampler);
  };
  requestAnimationFrame(sampler);
  await sleep(1000);
  out.layers = await call('layers.sample', { seconds: 1.5 });
  out.raf = histogram(await rafPromise);
  out.windowAfter = (await call('native.info')).window;
  out.leftAnimation = { rafSamples: leftSamples, distinctValues: distinctLeft };
  return out;
}
