// Scripted measurements in headless WebKit and Chromium.
// Usage: node scripts/measure.mjs [webkit|chromium|chromium-uncapped ...] (preview server on :4317)
// Writes results/<engine>.json and prints a compact summary.
import { chromium, webkit } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';

const base = 'http://localhost:4317/';
const engines = process.argv.slice(2).length ? process.argv.slice(2) : ['webkit', 'chromium'];
const RUNS = Number(process.env.RUNS ?? 3);

/** RSS (MB) of the browser process tree. WebKit's XPC helpers are re-parented, so also match by install path. */
function rssMB(rootPid, pathHint) {
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,command='], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((l) => {
      const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
      return m && { pid: +m[1], ppid: +m[2], rss: +m[3], cmd: m[4] };
    })
    .filter(Boolean);
  const tree = new Set([rootPid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of rows) if (tree.has(r.ppid) && !tree.has(r.pid)) (tree.add(r.pid), (grew = true));
  }
  let kb = 0;
  const by = {};
  for (const r of rows) {
    if (tree.has(r.pid) || (pathHint && r.cmd.includes(pathHint) && r.cmd.includes('WebKit.'))) {
      kb += r.rss;
      const name = (r.cmd.match(/(WebKit\.\w+|--type=[\w-]+)/) ?? ['browser'])[0].replace('--type=', '');
      by[name] = (by[name] ?? 0) + Math.round(r.rss / 1024);
    }
  }
  return { mb: Math.round(kb / 1024), byProcess: by };
}

const median = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
function summarize(runs) {
  // median across runs of each headline number, plus worst-of-worst
  const pick = (f) => median(runs.map(f));
  return {
    runs: runs.length,
    frames: pick((r) => r.frames),
    intervalP50: pick((r) => r.intervals.p50),
    intervalP95: pick((r) => r.intervals.p95),
    intervalP99: pick((r) => r.intervals.p99),
    intervalWorst: Math.max(...runs.map((r) => r.intervals.worst)),
    over16_7: pick((r) => r.intervals.over16_7),
    dropped: pick((r) => r.intervals.dropped),
    workP50: pick((r) => r.work.p50),
    workP95: pick((r) => r.work.p95),
    workWorst: Math.max(...runs.map((r) => r.work.worst)),
    mountsPerFrameP50: pick((r) => r.mounts.perFrameP50),
    mountsPerFrameP95: pick((r) => r.mounts.perFrameP95),
    mountsPerFrameWorst: Math.max(...runs.map((r) => r.mounts.perFrameWorst)),
    longTasks: r0(runs, (r) => (r.longTasks.supported ? `${r.longTasks.count} (worst ${r.longTasks.worst} ms)` : 'n/a')),
    imageCoverageAvg: runs[0].imageCoverageAvg,
  };
}
const r0 = (runs, f) => runs.map(f).join(', ');

await mkdir('results', { recursive: true });

for (const engine of engines) {
  const type = engine.startsWith('webkit') ? webkit : chromium;
  const args = engine === 'chromium-uncapped' ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : [];
  const server = await type.launchServer({ args });
  const pid = server.process().pid;
  const browser = await type.connect(server.wsEndpoint());
  const hint = engine.startsWith('webkit') ? 'ms-playwright/webkit' : null;
  const out = { engine, version: browser.version(), date: new Date().toISOString().slice(0, 10), viewport: '1440x900 @2x', scenarios: {} };
  console.log(`\n== ${engine} ${out.version}`);

  async function page(query = '') {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    await p.goto(`${base}?${query}`);
    await p.waitForFunction(() => window.__spike);
    const ready = await p.evaluate(() => window.__spike.ready());
    return { p, ctx, ready, errors };
  }
  const record = (name, value) => {
    out.scenarios[name] = value;
    const v = value.intervalP50 !== undefined ? value : null;
    if (v)
      console.log(
        `${name.padEnd(28)} rAF p50 ${v.intervalP50} p95 ${v.intervalP95} worst ${v.intervalWorst} ms | work p50 ${v.workP50} p95 ${v.workP95} worst ${v.workWorst} ms | mounts/frame p95 ${v.mountsPerFrameP95} worst ${v.mountsPerFrameWorst} | dropped ${v.dropped}/${v.frames} | long tasks ${v.longTasks}${v.imageCoverageAvg !== undefined ? ` | img coverage ${v.imageCoverageAvg}` : ''}`,
      );
    else console.log(name.padEnd(28), JSON.stringify(value));
  };

  // ---- grid with defaults ----
  {
    const { p, ctx, ready, errors } = await page();
    record('ready', ready);
    record('layoutBench', await p.evaluate(() => window.__spike.layoutBench()));
    await p.waitForTimeout(500);
    record('memoryIdle', { rss: rssMB(pid, hint), info: await p.evaluate(() => window.__spike.info().jsHeapMB) });

    for (const [name, fn] of [
      ['scrollFlick6000', () => p.evaluate(() => window.__spike.scroll(6000, 5000))],
      ['scrollFlick2000', () => p.evaluate(() => window.__spike.scroll(2000, 5000))],
      ['sweepAll50k5s', async () => {
        await p.evaluate(() => window.__spike.scrollTo(0));
        return p.evaluate(() => window.__spike.sweep(5000));
      }],
    ]) {
      const runs = [];
      for (let i = 0; i < RUNS; i++) runs.push(await fn());
      record(name, summarize(runs));
      out.scenarios[name].raw = runs;
    }
    record('memoryAfterScroll', { rss: rssMB(pid, hint), jsHeapMB: await p.evaluate(() => window.__spike.info().jsHeapMB), dom: await p.evaluate(() => window.__spike.info().domCards) });

    await p.evaluate(() => window.__spike.scrollTo(20000));
    {
      const runs = [];
      for (let i = 0; i < RUNS; i++) runs.push(await p.evaluate(() => window.__spike.relayout()));
      record('relayoutAnimated', { ...summarize(runs), relayoutCallMs: runs[0].relayoutCallMs });
      console.log('  relayout() synchronous cost per call (ms):', runs[0].relayoutCallMs.join(', '));
    }
    {
      const runs = [];
      for (let i = 0; i < RUNS; i++) {
        await p.evaluate(() => window.__spike.scrollTo(30000 + Math.random() * 5000));
        runs.push(await p.evaluate(() => window.__spike.morph()));
      }
      record('morphWaapi', { ...summarize(runs), settled: runs.map((r) => r.settled) });
    }
    for (const lat of [40, 400]) {
      const r = await p.evaluate((l) => window.__spike.load(l, 3000), lat);
      record(`loadWhileScrolling${lat}ms`, { ...summarize([r]), firstPageMs: r.firstPageMs, allPagesMs: r.allPagesMs });
    }
    record('errors', errors);
    await ctx.close();
  }

  // ---- no fast-scroll gate (every card tries to load its image) ----
  {
    const { p, ctx } = await page('gate=0');
    const runs = [];
    for (let i = 0; i < RUNS; i++) runs.push(await p.evaluate(() => window.__spike.scroll(6000, 5000)));
    record('scrollFlick6000_noGate', summarize(runs));
    out.scenarios.scrollFlick6000_noGate.raw = runs;
    record('memoryAfterScroll_noGate', { rss: rssMB(pid, hint), jsHeapMB: await p.evaluate(() => window.__spike.info().jsHeapMB) });
    await ctx.close();
  }

  // ---- Motion variant of the morph ----
  {
    const { p, ctx, errors } = await page('morph=motion');
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      await p.evaluate(() => window.__spike.scrollTo(30000 + Math.random() * 5000));
      runs.push(await p.evaluate(() => window.__spike.morph()));
    }
    record('morphMotion', { ...summarize(runs), settled: runs.map((r) => r.settled) });
    record('errorsMotion', errors);
    await ctx.close();
  }

  await browser.close();
  await server.close();
  await writeFile(`results/${engine}.json`, JSON.stringify(out, null, 2));
}
