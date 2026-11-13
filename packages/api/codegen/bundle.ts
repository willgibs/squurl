// Zod -> JSON Schema, in two shapes:
//  - bundle(): every named type in one document under $defs (input to the Swift and TS emitters).
//  - commandSchemas(): one self-contained schema per command params and result (MCP tool schemas).
import { z } from "zod";
import { api, commands } from "../src/index.ts";

// biome-ignore lint/suspicious/noExplicitAny: JSON Schema is untyped data.
export type JsonSchema = Record<string, any>;

const TARGET = "draft-2020-12" as const;

/** Sorts object keys recursively so output is byte-stable. */
export function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = stable((value as Record<string, unknown>)[key]);
    }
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
    // Unknown keys are ignored everywhere, so no additionalProperties: false.
    io: "input",
    unrepresentable: "throw",
  });
  const defs: Record<string, JsonSchema> = {};
  for (const [id, schema] of Object.entries(out.schemas)) {
    if (id === "__shared") {
      throw new Error("Zod emitted a __shared document; a reused unnamed schema needs a name");
    }
    const { $schema: _s, $id: _i, ...rest } = schema as JsonSchema;
    defs[id] = rest;
  }
  return { $schema: "https://json-schema.org/draft/2020-12/schema", $defs: defs };
}

/** MCP wants `type: "object"` at the root of a tool's input schema, so the root $ref is hoisted. */
function hoistRoot(s: JsonSchema, where: string): JsonSchema {
  const { $ref, $defs = {}, ...rest } = s;
  if (!$ref) return s;
  const rootName = String($ref).split("/").pop() ?? "";
  const root = $defs[rootName];
  if (root?.type !== "object") throw new Error(`${where}: params and result must be objects`);
  const defs = { ...$defs };
  if (!JSON.stringify(defs).includes(`"#/$defs/${rootName}"`)) delete defs[rootName];
  return { ...rest, ...root, ...(Object.keys(defs).length ? { $defs: defs } : {}) };
}

export function commandSchemas(): Record<string, { params: JsonSchema; result: JsonSchema }> {
  const out: Record<string, { params: JsonSchema; result: JsonSchema }> = {};
  const opts = {
    target: TARGET,
    cycles: "ref",
    reused: "inline",
    metadata: api,
    unrepresentable: "throw",
    io: "input",
  } as const;
  for (const cmd of commands) {
    const params = hoistRoot(z.toJSONSchema(cmd.params, opts), cmd.name);
    out[cmd.name] = {
      params: {
        ...params,
        title: cmd.name,
        description: [cmd.summary, params.description].filter(Boolean).join(" "),
      },
      result: hoistRoot(z.toJSONSchema(cmd.result, opts), cmd.name),
    };
  }
  return out;
}
