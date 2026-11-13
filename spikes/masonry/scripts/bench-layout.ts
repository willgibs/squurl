// Node benchmark and sanity checks for the pure layout function.
// Run: node --experimental-strip-types scripts/bench-layout.ts
import { computeLayout, createLayout, appendRows, queryRect, neighbor, contentHeight, type Row } from '../src/layout.ts';

let s = 42;
const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
function makeRows(n: number): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < n; i++) {
    const w = 800 + Math.floor(rand() * 2000);
    const ratio = [0.6, 2.1, 1.4, 1, 3, 0.4, 0.75][Math.floor(rand() * 7)];
    rows.push([i + 1, w, Math.round(w * ratio)]);
  }
  return rows;
}

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(`check failed: ${msg}`);
}

const N = 50_000;
const rows = makeRows(N);
const json = JSON.stringify(rows);

// ---- correctness ----
{
  const l = computeLayout(rows, 5, 12, 1400);
  assert(l.count === N, 'count');
  // no overlaps within a column, columns monotonic
  for (let c = 0; c < l.cols; c++) {
    let prevBottom = -Infinity;
    for (let p = 0; p < l.colLen[c]; p++) {
      const i = l.columns[c][p];
      const y = l.rects[i * 4 + 1];
      assert(y >= prevBottom, 'monotonic column');
      prevBottom = y + l.rects[i * 4 + 3] + l.gap;
    }
  }
  // incremental append equals one-shot
  const inc = createLayout(5, 12, 1400, 16);
  for (let i = 0; i < N; i += 1000) appendRows(inc, rows.slice(i, i + 1000));
  for (let i = 0; i < N * 4; i++) assert(inc.rects[i] === l.rects[i], 'incremental == batch');
  // queryRect matches brute force
  for (let t = 0; t < 50; t++) {
    const top = rand() * contentHeight(l);
    const bottom = top + 900;
    const got = queryRect(l, 0, top, 1400, bottom).sort((a, b) => a - b);
    const want: number[] = [];
    for (let i = 0; i < N; i++) {
      const y = l.rects[i * 4 + 1];
      const h = l.rects[i * 4 + 3];
      if (y < bottom && y + h > top) want.push(i);
    }
    assert(got.length === want.length && got.every((v, k) => v === want[k]), 'queryRect == brute force');
  }
  // neighbours stay in bounds and down/up are inverse within a column
  for (let t = 0; t < 1000; t++) {
    const i = Math.floor(rand() * N);
    const d = neighbor(l, i, 'down');
    if (d !== i) assert(neighbor(l, d, 'up') === i, 'up(down(i)) == i');
    const r = neighbor(l, i, 'right');
    assert(r >= 0 && r < N, 'right in range');
  }
  console.log('checks: ok (no overlaps, incremental == batch, queryRect == brute force, neighbours)');
}

// ---- timing ----
function time(label: string, fn: () => void, reps = 30): void {
  for (let i = 0; i < 5; i++) fn(); // warm up
  const t: number[] = [];
  for (let i = 0; i < reps; i++) {
    const a = performance.now();
    fn();
    t.push(performance.now() - a);
  }
  t.sort((a, b) => a - b);
  console.log(`${label.padEnd(44)} median ${t[t.length >> 1].toFixed(2)} ms   worst ${t[t.length - 1].toFixed(2)} ms`);
}

time('JSON.parse 50k compact rows (~1 MB)', () => JSON.parse(json));
for (const cols of [2, 5, 8]) time(`computeLayout 50k, ${cols} cols`, () => computeLayout(rows, cols, 12, 1400));
{
  const t: number[] = [];
  const tail = rows.slice(49_000);
  for (let i = 0; i < 20; i++) {
    const l = computeLayout(rows.slice(0, 49_000), 5, 12, 1400);
    const a = performance.now();
    appendRows(l, tail);
    t.push(performance.now() - a);
  }
  t.sort((a, b) => a - b);
  console.log(`${'append 1 page of 1000 rows to 49k'.padEnd(44)} median ${t[10].toFixed(3)} ms   worst ${t[19].toFixed(3)} ms`);
}
{
  const l = computeLayout(rows, 5, 12, 1400);
  time('queryRect viewport (1 000 px tall)', () => {
    for (let k = 0; k < 1000; k++) queryRect(l, 0, (k * 3001) % 3_000_000, 1400, ((k * 3001) % 3_000_000) + 1000);
  });
  console.log('  (above is for 1 000 queries)');
  console.log(`content height at 5 cols / 1400 px: ${contentHeight(l)} px`);
  for (const cols of [2, 8]) {
    const l2 = computeLayout(rows, cols, 12, 1400);
    console.log(`content height at ${cols} cols / 1400 px: ${contentHeight(l2)} px`);
  }
}
