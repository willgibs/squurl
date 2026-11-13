// JSON Schema bundle -> a small intermediate representation that both emitters walk.
// The generator reads JSON Schema (Zod's documented output), not Zod internals, so a Zod upgrade
// that keeps its JSON Schema stable cannot break Swift generation.
import type { JsonSchema } from "./bundle.ts";

export interface StringRules { minLength?: number; maxLength?: number; pattern?: string; format?: string }
export interface NumberRules { minimum?: number; maximum?: number; exclusiveMinimum?: number; exclusiveMaximum?: number }

export type TypeRef =
  | { k: "ref"; name: string }
  | ({ k: "string" } & StringRules)
  | ({ k: "int" } & NumberRules)
  | ({ k: "number" } & NumberRules)
  | { k: "bool" }
  | { k: "const"; value: string | number | boolean }
  | { k: "array"; items: TypeRef; minItems?: number; maxItems?: number }
  | { k: "record"; values: TypeRef }
  | { k: "nullable"; inner: TypeRef };

export interface Prop { name: string; type: TypeRef; optional: boolean; description?: string }

export type Def =
  | { kind: "id"; name: string; prefix: string; description?: string }
  | { kind: "timestamp"; name: string; description?: string }
  | { kind: "alias"; name: string; target: TypeRef; description?: string }
  | { kind: "enum"; name: string; values: string[]; description?: string }
  | { kind: "object"; name: string; props: Prop[]; description?: string; variantOf?: string }
  | { kind: "union"; name: string; discriminator: string; variants: { value: string; type: string }[]; description?: string }
  | { kind: "tuple"; name: string; fields: { name: string; type: TypeRef }[]; description?: string }
  | { kind: "json"; name: string; description?: string }
  | { kind: "generic"; name: string };

export interface IR { defs: Map<string, Def>; generics: Map<string, string[]> }

const refName = (ref: string) => {
  const m = /^#\/\$defs\/([A-Za-z0-9]+)$/.exec(ref);
  if (!m) throw new Error(`unsupported $ref ${ref}`);
  return m[1];
};

function isJsonValue(s: JsonSchema): boolean {
  if (!Array.isArray(s.anyOf)) return false;
  const types = new Set(s.anyOf.map((b: JsonSchema) => b.type));
  return ["string", "number", "boolean", "null", "array", "object"].every((t) => types.has(t));
}

function typeRef(s: JsonSchema, where: string): TypeRef {
  if (s.$ref) return { k: "ref", name: refName(s.$ref) };
  if (Array.isArray(s.anyOf)) {
    const nonNull = s.anyOf.filter((b: JsonSchema) => b.type !== "null");
    if (s.anyOf.length === 2 && nonNull.length === 1) return { k: "nullable", inner: typeRef(nonNull[0], where) };
    throw new Error(`${where}: inline union. Register it with named() so both languages get a type name.`);
  }
  if (s.const !== undefined) return { k: "const", value: s.const };
  if (s.enum) throw new Error(`${where}: inline enum. Register it with named().`);
  switch (s.type) {
    case "string":
      return { k: "string", minLength: s.minLength, maxLength: s.maxLength, pattern: s.pattern, format: s.format };
    case "integer":
      return { k: "int", minimum: s.minimum, maximum: s.maximum, exclusiveMinimum: s.exclusiveMinimum, exclusiveMaximum: s.exclusiveMaximum };
    case "number":
      return { k: "number", minimum: s.minimum, maximum: s.maximum, exclusiveMinimum: s.exclusiveMinimum, exclusiveMaximum: s.exclusiveMaximum };
    case "boolean":
      return { k: "bool" };
    case "array":
      if (s.prefixItems) throw new Error(`${where}: inline tuple. Register it with named().`);
      return { k: "array", items: typeRef(s.items, `${where}[]`), minItems: s.minItems, maxItems: s.maxItems };
    case "object":
      if (s.properties) throw new Error(`${where}: inline object. Register it with named().`);
      if (s.additionalProperties && typeof s.additionalProperties === "object")
        return { k: "record", values: typeRef(s.additionalProperties, `${where}{}`) };
  }
  throw new Error(`${where}: unsupported schema ${JSON.stringify(s)}`);
}

export function buildIR(defsIn: Record<string, JsonSchema>): IR {
  const defs = new Map<string, Def>();
  for (const name of Object.keys(defsIn).sort()) {
    const s = defsIn[name];
    const description = s.description as string | undefined;
    if (s["x-generic"]) defs.set(name, { kind: "generic", name });
    else if (s["x-id-prefix"]) defs.set(name, { kind: "id", name, prefix: s["x-id-prefix"], description });
    else if (s.type === "string" && s.format === "date-time") defs.set(name, { kind: "timestamp", name, description });
    else if (s.type === "string" && Array.isArray(s.enum)) defs.set(name, { kind: "enum", name, values: s.enum, description });
    else if (isJsonValue(s)) defs.set(name, { kind: "json", name, description });
    else if (Array.isArray(s.oneOf)) {
      const variants = s.oneOf.map((b: JsonSchema) => refName(b.$ref ?? fail(`${name}: union variants must be named`)));
      const first = defsIn[variants[0]];
      const disc = Object.keys(first.properties ?? {}).find((k) => typeof first.properties[k].const === "string");
      if (!disc) throw new Error(`${name}: union without a string discriminator`);
      defs.set(name, {
        kind: "union",
        name,
        discriminator: disc,
        description,
        variants: variants.map((v: string) => {
          const c = defsIn[v].properties?.[disc]?.const;
          if (typeof c !== "string") throw new Error(`${name}: variant ${v} lacks a string "${disc}"`);
          return { value: c, type: v };
        }),
      });
    } else if (s.type === "array" && Array.isArray(s.prefixItems)) {
      const names: string[] = s["x-fields"] ?? s.prefixItems.map((_: unknown, i: number) => `item${i}`);
      defs.set(name, { kind: "tuple", name, description, fields: s.prefixItems.map((p: JsonSchema, i: number) => ({ name: names[i], type: typeRef(p, `${name}.${i}`) })) });
    } else if (s.type === "object" && s.properties) {
      const required = new Set<string>(s.required ?? []);
      defs.set(name, {
        kind: "object",
        name,
        description,
        props: Object.entries(s.properties as Record<string, JsonSchema>).map(([p, ps]) => ({
          name: p,
          type: typeRef(ps, `${name}.${p}`),
          optional: !required.has(p),
          description: ps.description,
        })),
      });
    } else defs.set(name, { kind: "alias", name, target: typeRef(s, name), description });
  }

  // Mark union variants and check each variant belongs to exactly one union (Swift variants drop the discriminator).
  for (const d of defs.values()) {
    if (d.kind !== "union") continue;
    for (const v of d.variants) {
      const vd = defs.get(v.type);
      if (vd?.kind !== "object") throw new Error(`${d.name}: variant ${v.type} is not an object`);
      if (vd.variantOf) throw new Error(`${v.type} is a variant of both ${vd.variantOf} and ${d.name}`);
      vd.variantOf = d.name;
    }
  }

  // Generic parameters, transitively: a def is generic in every slot it reaches.
  const generics = new Map<string, string[]>();
  const visiting = new Set<string>();
  const refsOf = (t: TypeRef): string[] =>
    t.k === "ref" ? [t.name] : t.k === "array" ? refsOf(t.items) : t.k === "record" ? refsOf(t.values) : t.k === "nullable" ? refsOf(t.inner) : [];
  const directRefs = (d: Def): string[] =>
    d.kind === "object" ? d.props.flatMap((p) => refsOf(p.type))
      : d.kind === "union" ? d.variants.map((v) => v.type)
        : d.kind === "tuple" ? d.fields.flatMap((f) => refsOf(f.type))
          : d.kind === "alias" ? refsOf(d.target) : [];
  const genericsOf = (name: string): string[] => {
    if (generics.has(name)) return generics.get(name)!;
    const d = defs.get(name);
    if (!d) throw new Error(`unknown type ${name}`);
    if (d.kind === "generic") return [name];
    if (visiting.has(name)) return [];
    visiting.add(name);
    const out = [...new Set(directRefs(d).flatMap(genericsOf))].sort();
    visiting.delete(name);
    generics.set(name, out);
    return out;
  };
  for (const name of defs.keys()) genericsOf(name);
  return { defs, generics };
}

function fail(msg: string): never {
  throw new Error(msg);
}

/** "item.upserted" -> "itemUpserted", "add_node" -> "addNode", "AddUrlInput" stays. */
export function lowerCamel(value: string): string {
  const parts = value.split(/[._\-\s]+/).filter(Boolean);
  return parts.map((p, i) => (i === 0 ? p[0].toLowerCase() + p.slice(1) : p[0].toUpperCase() + p.slice(1))).join("");
}

/** "items.query" -> "ItemsQuery". */
export function upperCamel(value: string): string {
  const c = lowerCamel(value);
  return c[0].toUpperCase() + c.slice(1);
}
