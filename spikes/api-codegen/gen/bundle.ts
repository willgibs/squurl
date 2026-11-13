// Zod -> JSON Schema. Two shapes:
//  - bundle(): every named type in one document under $defs (input to the Swift/TS generators and quicktype).
//  - commandSchemas(): one self-contained schema per command params/result (MCP tool input/output schemas).
import { z } from "zod";
import { api, commands } from "../src/index.ts";

export type JsonSchema = Record<string, any>;

const TARGET = "draft-2020-12" as const;

/** Sort object keys recursively so output is byte-stable across runs and Zod patch versions that reorder keys. */
export function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) out[key] = stable((value as Record<string, unknown>)[key]);
    return out;
  }
  return value;
}

export function bundle(): { $schema: string; $defs: Record<string, JsonSchema> } {
  const out = z.toJSONSchema(api, {
    target: TARGET,
    uri: (id) => `#/$defs/${id}`,
    cycles: "ref",
    reused: "inline",
    metadata: api,
    io: "input", // unknown keys are ignored everywhere (Zod strips them, Swift skips them), so no additionalProperties: false
    unrepresentable: "throw",
  });
  const defs: Record<string, JsonSchema> = {};
  for (const [id, schema] of Object.entries(out.schemas)) {
    if (id === "__shared") throw new Error("Zod emitted a __shared document; a reused unnamed schema needs a name");
    const { $schema: _s, $id: _i, ...rest } = schema as JsonSchema;
    defs[id] = rest;
  }
  return { $schema: "https://json-schema.org/draft/2020-12/schema", $defs: defs };
}

export function commandSchemas(): Record<string, { params: JsonSchema; result: JsonSchema }> {
  const out: Record<string, { params: JsonSchema; result: JsonSchema }> = {};
  for (const cmd of commands) {
    const opts = { target: TARGET, cycles: "ref", reused: "inline", metadata: api, unrepresentable: "throw" } as const;
    out[cmd.name] = {
      params: { title: cmd.name, description: cmd.summary, ...z.toJSONSchema(cmd.params, { ...opts, io: "input" }) },
      result: z.toJSONSchema(cmd.result, { ...opts, io: "input" }),
    };
  }
  return out;
}
