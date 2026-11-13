// Realistic large payloads, timed in Swift (decode, validate, encode) and in Zod (parse).
// Usage: tsx test/bench.ts
import { spawnSync } from "node:child_process";
import { buildSwift, schemaFor } from "./harness.ts";

const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
let n = 0;
const ulid = () => {
  let s = "0";
  let x = ++n;
  for (let i = 0; i < 25; i++) {
    s += B32[(x * 7 + i * 13) % 32];
    x = Math.floor(x / 3) + i;
  }
  return s;
};
const id = (p: string) => `${p}_${ulid()}`;
const ts = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 61_001).toISOString();

const item = (i: number) => ({
  id: id("itm"), kind: "image", title: `Poster ${i}`, sourceUrl: `https://example.com/p/${i}`, width: 1200, height: 800 + (i % 400),
  mime: "image/jpeg", byteSize: 345_678, addedAt: ts(i), updatedAt: ts(i + 1), rev: i, inInbox: false,
  collectionIds: [id("col"), id("col")], tagIds: [id("tag"), id("tag"), id("tag")], palette: ["#112233", "#aabbcc", "#ffffff", "#000000"],
  externalRefs: [{ system: "raindrop", externalId: String(i) }], provenance: { by: "agent", clientId: id("cli"), clientName: "Claude Code" },
  attributes: { author: "someone", license: "cc0" },
});

const payloads: { type: string; value: unknown }[] = [
  { type: "response:items.query", value: { status: "ok", id: id("req"), result: { queryId: id("qry"), total: 50_000, rows: Array.from({ length: 50_000 }, (_, i) => [id("itm"), 1200, 800 + (i % 400)]), nextCursor: null } } },
  { type: "response:items.get", value: { status: "ok", id: id("req"), result: { items: Array.from({ length: 500 }, (_, i) => item(i)), missing: [] } } },
  { type: "request:canvas.applyOps", value: { v: 1, id: id("req"), command: "canvas.applyOps", params: { canvasId: id("cnv"), baseRev: 3, ops: Array.from({ length: 1000 }, (_, i) => (i % 2 ? { op: "move_nodes", ids: [id("nod"), id("nod")], dx: 1.5, dy: -2 } : { op: "add_node", node: { type: "image", id: id("nod"), itemId: id("itm"), frame: { x: i, y: i * 2, w: 300, h: 200 }, z: i } })) } } },
  { type: "response:sync.changes", value: { status: "ok", id: id("req"), result: { changes: Array.from({ length: 1000 }, (_, i) => ({ type: "item.upserted", seq: i, at: ts(i), item: item(i) })), cursor: "c1", hasMore: true } } },
];

console.log("Zod parse (median of 9):");
for (const p of payloads) {
  const schema = schemaFor(p.type);
  const json = JSON.stringify(p.value);
  const runs: number[] = [];
  for (let i = 0; i < 9; i++) {
    const t0 = performance.now();
    const ok = schema.safeParse(JSON.parse(json)).success;
    runs.push(performance.now() - t0);
    if (!ok) throw new Error(`${p.type} bench payload is invalid: ${schema.safeParse(JSON.parse(json)).error?.message}`);
  }
  console.log(`  ${p.type}  ${(json.length / 1000).toFixed(1)} KB  JSON.parse+parse ${runs.sort((a, b) => a - b)[4].toFixed(2)} ms`);
}

const { binary } = buildSwift("release");
console.log("Swift, release build (median of 9):");
const res = spawnSync(binary, ["--bench"], { input: payloads.map((p) => `${p.type}\t${JSON.stringify(p.value)}\n`).join(""), encoding: "utf8" });
process.stdout.write(res.stdout.replace(/^/gm, "  "));
if (res.status !== 0) {
  process.stderr.write(res.stderr);
  process.exit(1);
}
