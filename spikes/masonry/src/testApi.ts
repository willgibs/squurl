// window.__spike: scripted scenarios driven by scripts/measure.mjs.
import type { RefObject } from 'react';
import { PAD, type GridController } from './controller';
import { computeLayout, contentHeight, queryRect, type Row } from './layout';
import type { Morph } from './morph';
import { probe } from './perf';
import type { Source } from './source';

const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function installTestApi(ctl: GridController, source: Source, morph: RefObject<Morph | null>, variant: string): void {
  const rows = () => (ctl as unknown as { rowsAll: Row[] }).rowsAll;

  /** Fraction of cards intersecting the viewport whose image has loaded. */
  const coverage = () => {
    const top = ctl.scrollTop - PAD;
    const hits = queryRect(ctl.layout, -1, top, ctl.width + 1, top + ctl.viewportH);
    if (!hits.length) return 1;
    let n = 0;
    for (const i of hits) if (ctl.imgLoaded.has(ctl.layout.ids[i])) n++;
    return n / hits.length;
  };

  async function drive(pos: (t: number) => number, durationMs: number) {
    const el = ctl.scroller!;
    const covs: number[] = [];
    await frame();
    await frame();
    probe.start();
    const t0 = performance.now();
    for (;;) {
      const t = (await frame()) - t0;
      if (t > durationMs) break;
      el.scrollTop = pos(t);
      covs.push(coverage());
    }
    const stats = probe.stop();
    await wait(300);
    return { ...stats, imageCoverageAvg: Math.round((covs.reduce((a, b) => a + b, 0) / Math.max(1, covs.length)) * 1000) / 1000 };
  }

  const api = {
    variant,
    ready: async () => {
      while (ctl.total === 0 || ctl.loaded < ctl.total) await wait(50);
      await wait(300);
      return { total: ctl.total, height: contentHeight(ctl.layout), cols: ctl.cols, width: ctl.width, scrollHeight: ctl.scroller!.scrollHeight, crossOriginIsolated: self.crossOriginIsolated };
    },
    info: () => ({
      total: ctl.total,
      loaded: ctl.loaded,
      mounted: ctl.visible.length,
      domCards: document.querySelectorAll('.card').length,
      domImgs: document.querySelectorAll('.card img').length,
      scrollTop: ctl.scrollTop,
      scrollHeight: ctl.scroller!.scrollHeight,
      layoutHeight: contentHeight(ctl.layout),
      pinned: [...ctl.pinned],
      hiddenId: ctl.hiddenId,
      selected: ctl.selection.size(ctl.total),
      focusIdx: ctl.focusIdx,
      cols: ctl.cols,
      jsHeapMB: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
        ? Math.round((performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize / 1e5) / 10
        : null,
    }),
    /** Constant-velocity scroll (a fast flick held for durationMs). */
    scroll: (pxPerSec: number, durationMs = 5000) => {
      const max = ctl.scroller!.scrollHeight - ctl.viewportH;
      const start = ctl.scrollTop;
      return drive((t) => {
        const p = start + (pxPerSec * t) / 1000;
        const m = p % (2 * max);
        return m < max ? m : 2 * max - m; // bounce
      }, durationMs);
    },
    /** Drag the scrollbar from top to bottom of all 50k in durationMs. */
    sweep: (durationMs = 5000) => {
      const max = ctl.scroller!.scrollHeight - ctl.viewportH;
      return drive((t) => (max * t) / durationMs, durationMs);
    },
    scrollTo: async (y: number) => {
      ctl.scroller!.scrollTop = y;
      await frame();
      await wait(600);
    },
    morph: async () => {
      const m = morph.current!;
      // choose cards near the middle of the viewport
      const mid = ctl.scrollTop + ctl.viewportH / 2 - PAD;
      const ids = queryRect(ctl.layout, -1, mid - 200, ctl.width + 1, mid + 200)
        .slice(0, 4)
        .map((i) => ctl.layout.ids[i]);
      await frame();
      probe.start();
      const t0 = performance.now();
      for (const id of ids) {
        m.open(id);
        await wait(650);
        m.close();
        await wait(650);
      }
      // interruptions: reverse mid-flight both ways
      const id = ids[0];
      m.open(id);
      await wait(120);
      m.close();
      await wait(90);
      m.open(id);
      await wait(650);
      m.close();
      await wait(150);
      m.open(id);
      await wait(650);
      // navigate while focused, then close onto a card that had to be revealed
      const i0 = ctl.layout.ids.indexOf(id);
      for (let k = 1; k <= 3; k++) {
        m.go(ctl.layout.ids[i0 + k * 40]);
        await wait(250);
      }
      m.close();
      await wait(900);
      const stats = probe.stop();
      return {
        ...stats,
        scenarioMs: Math.round(performance.now() - t0),
        settled: { pinned: [...ctl.pinned], hiddenId: ctl.hiddenId, openId: m.openId, busy: m.busy },
      };
    },
    relayout: async () => {
      const seq = [3, 8, 2, 6, 4, 7, 5];
      const sync: number[] = [];
      const breakdown: Record<string, number>[] = [];
      await frame();
      probe.start();
      for (const c of seq) {
        const t = performance.now();
        ctl.relayout(c, true);
        sync.push(Math.round((performance.now() - t) * 100) / 100);
        breakdown.push(Object.fromEntries(Object.entries(ctl.lastRelayout).map(([k, v]) => [k, Math.round(v * 100) / 100])));
        await wait(500);
      }
      // interrupt: change again 80 ms into an animation
      ctl.relayout(3, true);
      await wait(80);
      ctl.relayout(5, true);
      await wait(600);
      const stats = probe.stop();
      return { ...stats, relayoutCallMs: sync, breakdown };
    },
    /** Re-query with the given latency while scrolling, as pages arrive. */
    load: async (latencyMs: number, pxPerSec = 3000) => {
      source.latencyMs = latencyMs;
      ctl.scroller!.scrollTop = 0;
      await wait(200);
      const t0 = performance.now();
      const prevQuery = ctl.queryId;
      const p = ctl.load();
      while (ctl.queryId === prevQuery) await frame();
      let firstPage = 0;
      const el = ctl.scroller!;
      await frame();
      probe.start();
      while (ctl.loaded < ctl.total || ctl.total === 0) {
        const now = await frame();
        if (!firstPage && ctl.loaded > 0) firstPage = now - t0;
        if (ctl.loaded > 0) el.scrollTop = Math.min(el.scrollHeight - ctl.viewportH, el.scrollTop + pxPerSec / 120);
      }
      const all = performance.now() - t0;
      const stats = probe.stop();
      await p;
      return { ...stats, latencyMs, firstPageMs: Math.round(firstPage), allPagesMs: Math.round(all), mountedAtEnd: ctl.visible.length };
    },
    layoutBench: () => {
      const r = rows();
      const out: Record<string, number> = {};
      for (const cols of [2, 5, 8]) {
        for (let w = 0; w < 3; w++) computeLayout(r, cols, 12, 1400);
        const t: number[] = [];
        for (let k = 0; k < 15; k++) {
          const a = performance.now();
          computeLayout(r, cols, 12, 1400);
          t.push(performance.now() - a);
        }
        t.sort((a, b) => a - b);
        out[`cols${cols}_median`] = Math.round(t[7] * 100) / 100;
        out[`cols${cols}_worst`] = Math.round(t[14] * 100) / 100;
      }
      const json = JSON.stringify(r);
      const a = performance.now();
      JSON.parse(json);
      out.jsonParse50kRows = Math.round((performance.now() - a) * 100) / 100;
      out.rows = r.length;
      return out;
    },
    setCols: (n: number) => ctl.relayout(n, false),
  };
  (window as unknown as { __spike: typeof api }).__spike = api;
}
