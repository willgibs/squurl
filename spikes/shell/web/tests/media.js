// Plays and seeks a generated MP4 served by squurl-media:// (Range/206), and checks each seek
// by reading pixels: the test video's colour changes every second (see AssetGen.secondColor).
const COLORS = [[230, 30, 30], [30, 200, 30], [30, 30, 230], [230, 230, 30], [30, 230, 230],
  [230, 30, 230], [240, 140, 20], [120, 40, 200], [250, 250, 250], [20, 20, 20]];

const once = (el, ev, ms = 5000) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error(`timeout waiting for ${ev}`)), ms);
  el.addEventListener(ev, () => { clearTimeout(t); res(); }, { once: true });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Nearest palette entry (H.264's YUV round trip shifts colours a little).
const nearest = (rgb) => COLORS.reduce((best, c, i) => {
  const d = c.reduce((s, v, k) => s + (v - rgb[k]) ** 2, 0);
  return d < best.d ? { i, d } : best;
}, { i: -1, d: Infinity }).i;

export default async function ({ main }) {
  const out = { seeks: [] };
  main.innerHTML = '<div class="panel"><video id="v" muted playsinline crossorigin="anonymous" width="640" height="360"></video>' +
    '<canvas id="c" width="64" height="36" style="display:none"></canvas></div>';
  const v = document.getElementById('v');
  const ctx = document.getElementById('c').getContext('2d', { willReadFrequently: true });
  const src = 'squurl-media://media/video/test.mp4';

  // fetch() with a Range header against the media scheme (cross-scheme request from squurl-app://).
  try {
    const r = await fetch(src, { headers: { Range: 'bytes=100-199' } });
    out.fetchRange = { status: r.status, contentRange: r.headers.get('content-range'), bytes: (await r.arrayBuffer()).byteLength };
  } catch (e) { out.fetchRange = { error: String(e) }; }

  v.src = src;
  const t0 = performance.now();
  await once(v, 'loadeddata', 8000);
  out.loadedDataMs = performance.now() - t0;
  out.duration = v.duration;

  // Playback advances?
  await v.play();
  const p0 = v.currentTime; await sleep(700); const p1 = v.currentTime;
  v.pause();
  out.playback = { from: p0, to: p1, advanced: p1 - p0 > 0.4 };

  const readColor = () => {
    ctx.drawImage(v, 0, 0, 64, 36);
    // Sample left and right edges and take whichever is not the black moving bar.
    const a = [...ctx.getImageData(2, 27, 1, 1).data.slice(0, 3)];
    const b = [...ctx.getImageData(61, 27, 1, 1).data.slice(0, 3)];
    return a.every((x) => x < 10) ? b : a;
  };

  for (const target of [2.5, 17.5, 0.5, 19.2, 4.1, 11.6, 8.3]) {
    const s0 = performance.now();
    v.currentTime = target;
    await once(v, 'seeked', 5000);
    const seekedMs = performance.now() - s0;
    // Wait for the frame to be presented before reading it.
    if (v.requestVideoFrameCallback) await new Promise((r) => { v.requestVideoFrameCallback(() => r()); setTimeout(r, 300); });
    const entry = { target, currentTime: v.currentTime, seekedMs };
    try {
      const rgb = readColor();
      const expected = Math.floor(target) % COLORS.length;
      entry.rgb = rgb; entry.expectedIndex = expected; entry.frameMatches = nearest(rgb) === expected;
    } catch (e) { entry.canvasError = String(e); }
    out.seeks.push(entry);
  }
  out.allSeeksCorrect = out.seeks.every((s) => s.frameMatches);
  return out;
}
