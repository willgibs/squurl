// A mock data source shaped like the Core API: `items.query` pages of compact
// rows with a cursor, and `items.get` for full records. Every response crosses
// a JSON string boundary, like the WKWebView bridge, after an adjustable delay.

import { artColour, artSize, poolOf } from "../sample/art.ts";
import type { GridSource, LayoutPage, LayoutRow } from "../src/grid/index.ts";

export interface DemoRecord {
  id: string;
  title: string;
  thumb: string;
}

export const idOf = (i: number): string => `itm_${i.toString(36).padStart(8, "0")}`;
export const indexOfId = (id: string): number => Number.parseInt(id.slice(4), 36);

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

export class DemoSource implements GridSource<string, DemoRecord> {
  pageCalls = 0;
  recordCalls = 0;
  /** Time the first page was delivered, ms since construction. */
  firstPageMs = -1;
  lastPageMs = -1;
  private readonly t0 = performance.now();

  constructor(
    readonly total: number,
    /** Per call; adjustable while loading. */
    public latencyMs = 0,
    readonly pageSize = 1000,
  ) {}

  private delay(signal: AbortSignal): Promise<void> {
    return sleep(this.latencyMs * (0.75 + Math.random() * 0.5), signal);
  }

  async page(cursor: string | null, signal: AbortSignal): Promise<LayoutPage<string>> {
    this.pageCalls++;
    const start = cursor === null ? 0 : Number(cursor);
    const end = Math.min(this.total, start + this.pageSize);
    const rows: LayoutRow<string>[] = [];
    for (let i = start; i < end; i++) {
      const k = poolOf(i);
      const [w, h] = artSize(k);
      rows.push([idOf(i), w, h, artColour(k)]);
    }
    const wire = JSON.stringify({
      total: this.total,
      rows,
      nextCursor: end < this.total ? String(end) : null,
    });
    await this.delay(signal);
    const page = JSON.parse(wire) as LayoutPage<string>;
    const t = performance.now() - this.t0;
    if (this.firstPageMs < 0) this.firstPageMs = t;
    if (page.nextCursor === null) this.lastPageMs = t;
    return page;
  }

  async records(ids: readonly string[], signal: AbortSignal): Promise<Map<string, DemoRecord>> {
    this.recordCalls++;
    const recs: DemoRecord[] = ids.map((id) => {
      const i = indexOfId(id);
      return { id, title: `Item ${i + 1}`, thumb: `/img/${poolOf(i)}.png?i=${id}` };
    });
    const wire = JSON.stringify(recs);
    await this.delay(signal);
    return new Map((JSON.parse(wire) as DemoRecord[]).map((r) => [r.id, r]));
  }
}
