import { stats } from '../bridge.js';
// Loads ~500 thumbnails through squurl-media:// into an absolutely positioned grid and times
// how long until every image has decoded, while recording rAF gaps (jank) during the load.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async function ({ params, main }) {
  const format = params.get('format') || 'jpeg';
  const ext = format === 'heic' ? 'heic' : 'jpg';
  const manifest = await (await fetch('squurl-media://media/thumbs/manifest.json')).json();
  await sleep(500);

  const frames = []; let last, running = true;
  const tick = (t) => { if (last !== undefined) frames.push(t - last); last = t; if (running) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  await sleep(300);
  frames.length = 0;

  const grid = document.createElement('div');
  grid.className = 'grid';
  main.appendChild(grid);
  const cols = 9, colW = 104, colH = new Array(cols).fill(0);
  const t0 = performance.now();
  const batch = Number(params.get('batch') || 0); // 0 = all at once; N = N images per frame
  const imgs = [];
  const add = (m, i) => {
    const img = new Image();
    img.decoding = 'async';
    img.src = `squurl-media://media/thumbs/${format}/${String(i).padStart(4, '0')}.${ext}`;
    const c = colH.indexOf(Math.min(...colH));
    const h = Math.round(100 * m.h / m.w);
    img.style.transform = `translate(${c * colW}px, ${colH[c]}px)`;
    img.style.height = `${h}px`;
    colH[c] += h + 4;
    grid.appendChild(img);
    imgs.push(img);
  };
  if (!batch) manifest.forEach(add);
  const createMs = performance.now() - t0;
  const waitLoad = params.get('wait') === 'load';
  const ready = (img) => waitLoad
    ? new Promise((res, rej) => { if (img.complete && img.naturalWidth) res(); else { img.onload = res; img.onerror = rej; } })
    : img.decode();
  const decodes = [];
  if (!batch) decodes.push(...imgs.map(ready));
  else {
    for (let i = 0; i < manifest.length; i += batch) {
      const start = imgs.length;
      manifest.slice(i, i + batch).forEach((m, k) => add(m, i + k));
      decodes.push(...imgs.slice(start).map(ready));
      await new Promise((r) => requestAnimationFrame(r));
    }
  }
  grid.style.height = `${Math.max(...colH)}px`;
  const settled = await Promise.allSettled(decodes);
  const decodedMs = performance.now() - t0;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const paintedMs = performance.now() - t0;
  running = false;
  const failed = settled.filter((s) => s.status === 'rejected');
  return {
    format,
    batch,
    wait: waitLoad ? 'load' : 'decode',
    createMs,
    count: imgs.length,
    decodedMs,
    paintedMs,
    failed: failed.length,
    firstError: failed[0] ? String(failed[0].reason) : null,
    naturalSizeOk: imgs.filter((i) => i.naturalWidth === 400).length,
    framesDuringLoad: { ...stats(frames), over20ms: frames.filter((f) => f > 20).length, over50ms: frames.filter((f) => f > 50).length },
  };
}
