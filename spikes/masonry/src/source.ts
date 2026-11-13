// Simulated core: the shape of `items.query` from plan section 5.1.
// A query returns { queryId, total, pageSize }; layout pages are compact
// [id, w, h] rows; full records are fetched only for ids on screen.
// Every response crosses a JSON string boundary, like the WKWebView bridge.
import type { Row } from './layout';

export interface ItemRecord {
  id: number;
  title: string;
  src: string;
  /** Placeholder colour while the thumbnail decodes. */
  color: string;
}

export interface QueryResult {
  queryId: string;
  total: number;
  pageSize: number;
}

export interface Source {
  query(text: string): Promise<QueryResult>;
  page(queryId: string, page: number): Promise<Row[]>;
  records(ids: number[]): Promise<ItemRecord[]>;
  latencyMs: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function createMockSource(total: number, opts: { latencyMs: number; pageSize?: number; uniqueUrls?: boolean }): Promise<Source> {
  const manifest: [number, number][] = await (await fetch('/img/manifest.json')).json();
  const M = manifest.length;
  const pageSize = opts.pageSize ?? 1000;
  const uniqueUrls = opts.uniqueUrls ?? true;
  const imgOf = (i: number) => (i * 7919) % M;
  const natW = (i: number) => 800 + ((i * 2654435761) >>> 0) % 2080;
  let qn = 0;

  const src: Source = {
    latencyMs: opts.latencyMs,
    async query() {
      await sleep(src.latencyMs);
      return JSON.parse(JSON.stringify({ queryId: `q${++qn}`, total, pageSize }));
    },
    async page(_queryId, p) {
      const start = p * pageSize;
      const end = Math.min(total, start + pageSize);
      const rows: Row[] = [];
      for (let i = start; i < end; i++) {
        const [iw, ih] = manifest[imgOf(i)];
        const w = natW(i);
        rows.push([i + 1, w, Math.round((w * ih) / iw)]);
      }
      const wire = JSON.stringify(rows);
      await sleep(src.latencyMs * (0.75 + Math.random() * 0.5));
      return JSON.parse(wire);
    },
    async records(ids) {
      const recs: ItemRecord[] = ids.map((id) => {
        const i = id - 1;
        const img = imgOf(i);
        const hue = (img * 47) % 360;
        return {
          id,
          title: `Item ${id}`,
          src: uniqueUrls ? `/img/${img}.jpg?i=${id}` : `/img/${img}.jpg`,
          color: `hsl(${hue} 30% 50%)`,
        };
      });
      const wire = JSON.stringify(recs);
      await sleep(src.latencyMs * (0.75 + Math.random() * 0.5));
      return JSON.parse(wire);
    },
  };
  return src;
}
