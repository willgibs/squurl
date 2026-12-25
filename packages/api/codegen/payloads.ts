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

/** Cases random sampling may miss: the patch states, null colors, emoji, old dates. */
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

/** Plain line breaks, and the line terminators ICU's `$` matched before (fixed in 0.3.1). */
const LINE_BREAKS = ["\n", "\r", "\r\n", "\v", "\f"].concat(
  [0x85, 0x2028, 0x2029].map((c) => String.fromCharCode(c)),
);

/** A valid request for each pattern-checked request field, given the field's value. */
export const PATTERN_FIELDS: [command: string, params: (v: string) => object, valid: string][] = [
  ["collections.create", (v) => ({ name: "c", color: v }), "#a1b2c3"],
  ["tags.update", (v) => ({ id: "tag_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", color: v }), "#a1b2c3"],
  [
    "sync.upsert",
    (v) => ({ system: v, records: [{ externalId: "1", input: { kind: "note", text: "n" } }] }),
    "raindrop",
  ],
  ["items.add", (v) => ({ inputs: [{ kind: "url", url: v }] }), "https://example.com/a"],
  ["items.update", (v) => ({ id: ITM, sourceUrl: v }), "https://example.com/a"],
  [
    "clients.create",
    (v) => ({ kind: "agent", label: v, name: "A", scopes: ["read"], setup: "manual" }),
    "cursor",
  ],
  [
    "descriptions.write",
    (v) => ({ descriptions: [{ id: ITM, words: "A lamp" }], language: v }),
    "pt-BR",
  ],
  ["clients.answerPairing", (v) => ({ requestId: v, allow: false }), "req_1"],
  ["inbox.retry", (v) => ({ id: v }), "abcdefgh1"],
];

/** Each pattern field with a line break after, before or inside its valid value. */
export function lineBreakCases(): { type: string; value: unknown }[] {
  return PATTERN_FIELDS.flatMap(([command, params, valid]) =>
    [
      ...LINE_BREAKS.map((b) => valid + b),
      `\n${valid}`,
      `${valid.slice(0, 3)}\n${valid.slice(3)}`,
    ].map((v) => ({
      type: `request:${command}`,
      value: { v: 1, id: "r", command, params: params(v) },
    })),
  );
}

/** Payloads Zod rejects that random mutation would rarely produce. */
export const REJECT_CASES: { type: string; value: unknown }[] = [
  { type: "AddInput", value: { kind: "url", url: "file:///etc/passwd" } },
  { type: "AddInput", value: { kind: "file", path: "relative/x.png" } },
  { type: "AddInput", value: { kind: "folder", path: "/tmp" } },
  { type: "AddInput", value: { kind: "note", text: "n", sourceUrl: "data:text/html,x" } },
  { type: "ItemsUpdateParams", value: { id: ITM, sourceUrl: "javascript:alert(1)" } },
  // URL parsers read a backslash in the host as "/" (WHATWG) or as part of the host (Swift).
  { type: "AddInput", value: { kind: "url", url: "https://a.test\\evil.test/x" } },
  {
    type: "Item",
    value: {
      id: ITM,
      kind: "note",
      sourceUrl: "file:///etc/hosts",
      width: 1,
      height: 1,
      addedAt: T0,
      updatedAt: T0,
      viewCount: 0,
      rev: 1,
      tags: [],
      collectionIds: [],
    },
  },
  { type: "LayoutRow", value: [ITM, 1, 2, null, 5] },
  { type: "LayoutRow", value: [ITM, 1, 2] },
  { type: "LayoutRow", value: [ITM, -1, 2, null] },
  { type: "ItemsUpdateParams", value: { id: ITM, capturedAt: "2026-11-13T09:30:00Z" } },
  { type: "ItemsUpdateParams", value: { id: ITM, title: "x".repeat(501) } },
  { type: "ItemsUpdateParams", value: { id: ITM, expectedRev: null } },
  { type: "CollectionsUpdateParams", value: { id: "col_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", name: null } },
  { type: "ItemsQueryParams", value: { limit: 2.5 } },
  { type: "ItemsQueryResult", value: { total: 0, rows: [] } },
  {
    type: "request:items.get",
    value: { v: 1, id: "r", command: "items.get", params: { ids: [ITM] }, batchId: null },
  },
];

/**
 * Payloads every implementation must refuse (decoding fails or validate() reports an issue): for
 * each object, and each variant of each union, one sample with an optional key set to null and
 * one with a required key removed, plus REJECT_CASES. Each is checked to be rejected by Zod.
 */
export function rejects(seed: number): { type: string; json: string }[] {
  const ir = buildIR(bundle().$defs);
  const sampler = new Sampler(ir, seed);
  const out: { type: string; json: string }[] = [];
  const push = (type: string, value: unknown) => {
    if (schemaFor(type).safeParse(value).success) {
      throw new Error(`reject case for ${type} is accepted by Zod: ${JSON.stringify(value)}`);
    }
    out.push({ type, json: JSON.stringify(value) });
  };
  const mutate = (type: string, objectDef: string, skip?: string) => {
    const d = ir.defs.get(objectDef);
    if (d?.kind !== "object") return;
    for (const p of d.props) {
      if (p.name === skip) continue;
      const base = sampler.named(objectDef) as Record<string, unknown>;
      if (p.optional && p.type.k !== "nullable") push(type, { ...base, [p.name]: null });
      if (p.type.k === "nullable" && p.type.inner.k === "nothing") {
        push(type, { ...base, [p.name]: true });
      }
      if (!p.optional) {
        const { [p.name]: _gone, ...rest } = base;
        push(type, rest);
      }
    }
  };
  for (const { type } of roundTripTypes()) {
    if (type.includes(":")) continue;
    const d = ir.defs.get(type);
    if (d?.kind === "object") mutate(type, type);
    if (d?.kind === "union") for (const v of d.variants) mutate(type, v.type, d.discriminator);
  }
  for (const e of [...REJECT_CASES, ...lineBreakCases()]) push(e.type, e.value);
  return out;
}

/** One sample of every variant of every union, typed as the union, so no case goes untested. */
export function everyVariant(seed: number): { type: string; json: string }[] {
  const ir = buildIR(bundle().$defs);
  const sampler = new Sampler(ir, seed);
  const out: { type: string; json: string }[] = [];
  for (const { type } of roundTripTypes()) {
    const d = ir.defs.get(type);
    if (d?.kind !== "union") continue;
    for (const v of d.variants) {
      const value = sampler.named(v.type);
      const parsed = schemaFor(type).safeParse(value);
      if (!parsed.success) throw new Error(`sample.ts made an invalid ${v.type}`);
      out.push({ type, json: JSON.stringify(value) });
    }
  }
  return out;
}

function main(): void {
  const file = resolve(process.argv[2] ?? "native/.build/api-roundtrip/payloads.jsonl");
  const samples = Number(process.argv[3] ?? 25);
  const seed = Number(process.argv[4] ?? 20261113);
  const lines = [...payloads(samples, seed), ...everyVariant(seed)];
  // Lines starting with "!" must be refused by Swift (decoding throws or validate() objects).
  const refused = rejects(seed).map((l) => ({ type: `!${l.type}`, json: l.json }));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, [...lines, ...refused].map((l) => `${l.type}\t${l.json}\n`).join(""));
  const mb = (lines.reduce((n, l) => n + l.json.length, 0) / 1e6).toFixed(1);
  console.error(
    `api: wrote ${lines.length} round-trip and ${refused.length} refused payloads (${mb} MB) to ${file}`,
  );
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop() ?? "")) main();
