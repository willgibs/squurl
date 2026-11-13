// Shared helpers: build and drive the Swift round-trip binary, map its type names to Zod schemas.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import { fileURLToPath } from "node:url";
import type { z } from "zod";
import { commands, requestFor, responseFor, schemasByName } from "../src/index.ts";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// ajv-formats ships CommonJS with a default export.
const addFormats = addFormatsModule as unknown as (ajv: Ajv2020) => Ajv2020;
const SWIFT = join(ROOT, "swift");

export function buildSwift(config: "debug" | "release" = "release"): { binary: string; ms: number } {
  const t0 = performance.now();
  // Warnings are errors, so any Swift 6 concurrency (Sendable) diagnostic fails the run.
  execFileSync("swift", ["build", "-c", config, "--product", "RoundTrip", "-Xswiftc", "-warnings-as-errors"], { cwd: SWIFT, stdio: ["ignore", "ignore", "inherit"] });
  const bin = execFileSync("swift", ["build", "-c", config, "--show-bin-path"], { cwd: SWIFT, encoding: "utf8" }).trim();
  return { binary: join(bin, "RoundTrip"), ms: performance.now() - t0 };
}

export function swiftTypeNames(binary: string): string[] {
  return execFileSync(binary, ["--list"], { encoding: "utf8" }).trim().split("\n");
}

export type SwiftReply = { ok: true; json: string } | { ok: false; error: string };

export function runSwift(binary: string, inputs: { type: string; json: string }[]): SwiftReply[] {
  const res = spawnSync(binary, [], {
    input: inputs.map((i) => `${i.type}\t${i.json}\n`).join(""),
    encoding: "utf8",
    maxBuffer: 1 << 30,
  });
  if (res.status !== 0) throw new Error(`RoundTrip exited ${res.status}: ${res.stderr}`);
  process.stdout.write(res.stderr);
  const lines = res.stdout.split("\n").filter(Boolean);
  if (lines.length !== inputs.length) throw new Error(`expected ${inputs.length} replies, got ${lines.length}`);
  return lines.map((l) => {
    const tab = l.indexOf("\t");
    const tag = l.slice(0, tab);
    const rest = l.slice(tab + 1);
    return tag === "ok" ? { ok: true, json: rest } : { ok: false, error: rest };
  });
}

export function schemaFor(type: string): z.ZodType {
  const [kind, name] = type.includes(":") ? type.split(":") : ["type", type];
  if (kind === "type") {
    const s = schemasByName.get(name);
    if (!s) throw new Error(`no schema named ${name}`);
    return s;
  }
  const cmd = commands.find((c) => c.name === name);
  if (!cmd) throw new Error(`no command ${name}`);
  return kind === "request" ? requestFor(cmd.params) : responseFor(cmd.result);
}

/**
 * JSON Schema validators built from the generated files (what MCP and other non-Zod consumers see):
 * named types from api.schema.json, command params/results from the per-command schemas.
 */
export function jsonSchemaValidator(): (type: string, value: unknown) => string | undefined {
  const ajv = new Ajv2020({ strict: false, allErrors: false });
  addFormats(ajv);
  const read = (p: string) => JSON.parse(readFileSync(join(ROOT, "generated/json-schema", p), "utf8"));
  ajv.addSchema(read("api.schema.json"), "api");
  const cache = new Map<string, ValidateFunction>();
  const get = (key: string, make: () => ValidateFunction) => cache.get(key) ?? cache.set(key, make()).get(key)!;
  return (type, value) => {
    let v: ValidateFunction;
    let data = value;
    if (type.includes(":")) {
      const [kind, name] = type.split(":");
      // Validate the envelope's payload with the command schema, the way the MCP shim would.
      const env = value as { params?: unknown; result?: unknown; status?: string };
      const envelope = ajv.getSchema(`api#/$defs/${kind === "request" ? "RequestEnvelope" : "ResponseEnvelope"}`)!;
      if (!envelope(value)) return ajv.errorsText(envelope.errors);
      if (kind === "response" && env.status !== "ok") return undefined;
      data = kind === "request" ? env.params : env.result;
      v = get(type, () => ajv.compile(read(`commands/${name}.${kind === "request" ? "params" : "result"}.json`)));
    } else v = get(type, () => ajv.getSchema(`api#/$defs/${type}`)!);
    return v(data) ? undefined : ajv.errorsText(v.errors);
  };
}

/** Structural JSON equality. Numbers compare with ===, so -0 equals 0 (JSON cannot tell them apart anyway). */
export function jsonEqual(a: unknown, b: unknown, path = "$"): string | undefined {
  if (a === b) return undefined;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return `${path}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`;
  if (Array.isArray(a) !== Array.isArray(b)) return `${path}: array vs object`;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    if (a.length !== bb.length) return `${path}: length ${a.length} != ${bb.length}`;
    for (let i = 0; i < a.length; i++) {
      const d = jsonEqual(a[i], bb[i], `${path}[${i}]`);
      if (d) return d;
    }
    return undefined;
  }
  const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
  for (const k of keys) {
    if (!(k in ao)) return `${path}.${k}: missing on the left`;
    if (!(k in bo)) return `${path}.${k}: missing on the right`;
    const d = jsonEqual(ao[k], bo[k], `${path}.${k}`);
    if (d) return d;
  }
  return undefined;
}
