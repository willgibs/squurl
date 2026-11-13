// Round-trip payloads: random values from the schemas (checked by Zod), plus hand-picked edge cases, written
// as `<type>\t<json>` lines for the Swift round-trip test (GeneratedRoundTripTests). `just test`
// runs this first. Usage: node packages/api/codegen/payloads.ts <out.jsonl> [samplesPerType] [seed]
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { z } from "zod";
import { commands, nameOf, requestFor, responseFor, schemasByName } from "../src/index.ts";
import { bundle } from "./bundle.ts";
import { buildIR } from "./ir.ts";
import { roundTripTypes } from "./main.ts";
import { Sampler } from "./sample.ts";

export function schemaFor(type: string): z.ZodType {
  const [kind, name] = type.includes(":") ? type.split(":") : ["type", type];
  if (kind === "type") {
    const s = schemasByName.get(name ?? "");
    if (!s) throw new Error(`no schema named ${name}`);
    return s;
  }
  const cmd = commands.find((c) => c.name === name);
  if (!cmd) throw new Error(`no command ${name}`);
  return kind === "request" ? requestFor(cmd.params) : responseFor(cmd.result);
}

const ITM = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E";
const T0 = "2026-11-13T09:30:00.000Z";

/** Cases random sampling may miss: the patch states, null colours, emoji, old dates. */
export const EDGE_CASES: { type: string; value: unknown }[] = [
  { type: "ItemsUpdateParams", value: { id: ITM } },
  { type: "ItemsUpdateParams", value: { id: ITM, title: null, note: "😀".repeat(20000) } },
  {
    type: "ItemsUpdateParams",
    value: { id: ITM, title: "t", capturedAt: "0870-05-26T00:00:00.000Z" },
  },
  { type: "ItemsUpdateParams", value: { id: ITM, capturedAt: null, expectedRev: 0 } },
  {
    type: "CollectionsUpdateParams",
    value: { id: "col_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", parentId: null },
  },
  {
    type: "ItemsQueryResult",
    value: {
      total: 2,
      rows: [
        [ITM, 1, 2, null],
        [ITM, 0, 0, 16777215],
      ],
      cursor: null,
    },
  },
  { type: "ItemsQueryResult", value: { total: 0, rows: [], cursor: "c" } },
  {
    type: "response:items.get",
    value: { status: "error", id: null, error: { code: "INTERNAL", message: "" } },
  },
  {
    type: "Event",
    value: {
      event: "job.progress",
      at: T0,
      jobId: 0,
      kind: "thumbnails",
      state: "done",
      done: 1,
      total: 1,
    },
  },
  {
    type: "ApiError",
    value: { code: "NOT_FOUND", message: "x", details: { a: [1, "b", null, { c: true }] } },
  },
];

/** The Sampler call for a round-trip type name. */
function sampleOf(sampler: Sampler, type: string): unknown {
  const [kind, name] = type.includes(":") ? type.split(":") : ["type", type];
  if (kind === "type") return sampler.named(name ?? "");
  const cmd = commands.find((c) => c.name === name);
  if (!cmd) throw new Error(`no command ${name}`);
  return kind === "request"
    ? sampler.named("RequestEnvelope", { Params: nameOf(cmd.params) })
    : sampler.named("ResponseEnvelope", { Result: nameOf(cmd.result) });
}

export function payloads(samples: number, seed: number): { type: string; json: string }[] {
  const sampler = new Sampler(buildIR(bundle().$defs), seed);
  const out: { type: string; json: string }[] = [];
  for (const { type } of roundTripTypes()) {
    const schema = schemaFor(type);
    for (let i = 0; i < samples; i++) {
      const value = sampleOf(sampler, type);
      const parsed = schema.safeParse(value);
      if (!parsed.success) {
        throw new Error(`sample.ts made an invalid ${type}: ${parsed.error.message.slice(0, 500)}`);
      }
      out.push({ type, json: JSON.stringify(value) });
    }
  }
  for (const e of EDGE_CASES) {
    const parsed = schemaFor(e.type).safeParse(e.value);
    if (!parsed.success) throw new Error(`edge case for ${e.type} is invalid: ${parsed.error}`);
    out.push({ type: e.type, json: JSON.stringify(e.value) });
  }
  return out;
}

function main(): void {
  const file = resolve(process.argv[2] ?? "native/.build/api-roundtrip/payloads.jsonl");
  const samples = Number(process.argv[3] ?? 25);
  const seed = Number(process.argv[4] ?? 20261113);
  const lines = payloads(samples, seed);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, lines.map((l) => `${l.type}\t${l.json}\n`).join(""));
  const mb = (lines.reduce((n, l) => n + l.json.length, 0) / 1e6).toFixed(1);
  console.error(`api: wrote ${lines.length} round-trip payloads (${mb} MB) to ${file}`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop() ?? "")) main();
