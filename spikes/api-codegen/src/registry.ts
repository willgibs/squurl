// The API registry: every named type in the Core API is registered here with a stable id.
// The id becomes the type name in TypeScript and Swift and the $defs key in JSON Schema.
import { z } from "zod";

export interface ApiMeta {
  /** PascalCase type name, shared by TypeScript and Swift. */
  id: string;
  description?: string;
  /** For prefixed ULID ids: the wire prefix without the underscore, e.g. "itm". */
  "x-id-prefix"?: string;
  /** For generic envelope slots: the generic parameter name, e.g. "Params". */
  "x-generic"?: string;
  /** For tuples: field names used by the Swift struct (TypeScript keeps the tuple). */
  "x-fields"?: string[];
  [key: string]: unknown;
}

export const api = z.registry<ApiMeta>();

/** Every named schema by type name (tests and tools look schemas up by the name Swift reports). */
export const schemasByName = new Map<string, z.ZodType>();

/** Register a schema under a type name and return it, so definitions stay one expression. */
export function named<T extends z.ZodType>(id: string, schema: T, extra: Omit<ApiMeta, "id"> = {}): T {
  if (schemasByName.has(id)) throw new Error(`duplicate API type name ${id}`);
  (schema as z.ZodType).register(api, { ...extra, id } as ApiMeta);
  schemasByName.set(id, schema);
  return schema;
}

/** The registered name of a schema, or throws: generators only deal in named types. */
export function nameOf(schema: unknown): string {
  const id = api.get(schema as z.ZodType)?.id;
  if (!id) throw new Error("schema is not registered with named()");
  return id;
}
