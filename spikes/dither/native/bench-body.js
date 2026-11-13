// Async function body for wkprobe.swift on /demo/bench.html or /demo/dissolve.html.
// Returns frame stats as JSON. Same statistics as tests/cost.ts.
await new Promise((r) => {
  const c = () => (document.documentElement.dataset.ready ? r() : setTimeout(c, 50));
  c();
});
const stats = (d) => {
  const s = [...d].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))] ?? 0;
  const median = q(0.5);
  return {
    frames: s.length,
    mean: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(1),
    p50: +median.toFixed(1),
    p95: +q(0.95).toFixed(1),
    max: +(s[s.length - 1] ?? 0).toFixed(1),
    dropped: s.filter((x) => x > median * 1.5).length,
  };
};
if (window.__bench) {
  await window.__bench(1); // warm-up
  const r = await window.__bench(5);
  return JSON.stringify({ page: location.search, ...stats(r.deltas), wall: +(r.work.reduce((a, b) => a + b, 0) / r.work.length).toFixed(0) });
}
const mode = new URLSearchParams(location.search).get("mode") ?? "view-transition";
const deltas = [];
for (let i = 0; i < 6; i++) {
  const stamps = [];
  let on = true;
  const loop = (t) => {
    stamps.push(t);
    if (on) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  await new Promise((r) => setTimeout(r, 50));
  await window.__dissolve(mode).finished;
  await new Promise((r) => setTimeout(r, 50));
  on = false;
  await new Promise((r) => setTimeout(r, 50));
  if (i > 0) deltas.push(...stamps.slice(1).map((t, j) => t - stamps[j]));
}
return JSON.stringify({ page: location.search, ...stats(deltas) });
