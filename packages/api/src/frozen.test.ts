// The Core API of 1.0.0 is frozen in `frozen/1.0.0/`; within 1.x the contract only grows
// (README, "Versions"). This test compares the schema `just gen` leaves in `generated/json-schema/`
// with the frozen copy and prints one line per break, naming the command and the property.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, test } from "vitest";
import { ROOT } from "../codegen/main.ts";
import { commandTable } from "../generated/commands.gen.ts";

const FROZEN = join(ROOT, "packages/api/frozen/1.0.0");
const GENERATED = join(ROOT, "packages/api/generated/json-schema");

/** SHA-256 over the frozen folder: for each file, by ascending relative path, the path, one zero byte, its bytes. */
const FROZEN_SHA256 = "4a17e73dcb6a0d44653252faa5d9dbba177174cb3f8dfe93b2dc37766db58e58";

// biome-ignore lint/suspicious/noExplicitAny: JSON Schema documents are walked untyped.
type Json = any;
interface CommandRow {
  name: string;
  scope: string;
  mutates: boolean;
  layer: string;
  mcp: boolean;
}
interface Surface {
  schema: Json;
  /** `<command>.params` or `<command>.result` to its hoisted schema. */
  files: Map<string, Json>;
  commands: CommandRow[];
}
type Side = "params" | "result";

const UPPER_LIMITS = ["maxLength", "maxItems", "maximum", "exclusiveMaximum"];
const LOWER_LIMITS = ["minLength", "minItems", "minimum", "exclusiveMinimum"];

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
}

export function folderDigest(files: Map<string, Buffer>): string {
  const hash = createHash("sha256");
  for (const path of [...files.keys()].sort()) {
    hash.update(path);
    hash.update(Buffer.from([0]));
    hash.update(files.get(path) as Buffer);
  }
  return hash.digest("hex");
}

function readSchemaFolder(dir: string): Pick<Surface, "schema" | "files"> {
  const files = new Map<string, Json>();
  for (const name of readdirSync(join(dir, "commands"))) {
    files.set(
      name.replace(/\.json$/, ""),
      JSON.parse(readFileSync(join(dir, "commands", name), "utf8")),
    );
  }
  return { schema: JSON.parse(readFileSync(join(dir, "api.schema.json"), "utf8")), files };
}

function frozenSurface(): Surface {
  return {
    ...readSchemaFolder(FROZEN),
    commands: JSON.parse(readFileSync(join(FROZEN, "commands.json"), "utf8")),
  };
}

function currentSurface(): Surface {
  return {
    ...readSchemaFolder(GENERATED),
    commands: Object.values(commandTable).map(({ name, scope, mutates, layer, mcp }) => ({
      name,
      scope,
      mutates,
      layer,
      mcp,
    })),
  };
}

/** A node with its document, so a `$ref` resolves in the file it came from. */
interface At {
  node: Json;
  root: Json;
}

function refName(node: Json): string | undefined {
  return typeof node?.$ref === "string" ? node.$ref.replace("#/$defs/", "") : undefined;
}

function deref(at: At): At {
  let { node } = at;
  for (let hops = 0; refName(node) !== undefined && refName(node) !== "JsonValue"; hops++) {
    if (hops > 50) throw new Error(`unresolvable $ref ${node.$ref}`);
    node = at.root.$defs?.[refName(node) as string];
    if (node === undefined) throw new Error(`missing $ref ${at.node.$ref}`);
  }
  return { node, root: at.root };
}

/** A value or null, as Zod writes a nullable field. */
function unwrapNull(at: At): { at: At; nullable: boolean } {
  const options = at.node?.anyOf;
  if (Array.isArray(options) && options.length === 2) {
    const other = options.filter((option: Json) => option?.type !== "null");
    if (other.length === 1) return { at: deref({ node: other[0], root: at.root }), nullable: true };
  }
  return { at, nullable: false };
}

function kind(node: Json): string {
  if (refName(node) === "JsonValue") return "JsonValue";
  if (node.oneOf) return "union";
  if (node.anyOf) return "anyOf";
  if (node.type === undefined) return "any";
  return Array.isArray(node.type) ? node.type.join("|") : String(node.type);
}

/** The property every alternative of a union fixes with `const`. */
function discriminator(alternatives: At[]): string | undefined {
  const [first] = alternatives;
  return Object.keys(first?.node.properties ?? {}).find((key) =>
    alternatives.every((alt) => alt.node.properties?.[key]?.const !== undefined),
  );
}

function compareNode(
  was: At,
  now: At,
  side: Side,
  path: string,
  breaks: string[],
  seen: Set<string>,
) {
  const pair = `${side}|${path}|${was.node?.$ref}|${now.node?.$ref}`;
  if (was.node?.$ref && seen.has(pair)) return;
  if (was.node?.$ref) seen.add(pair);
  const wasNull = unwrapNull(deref(was));
  const nowNull = unwrapNull(deref(now));
  const a = wasNull.at.node;
  const b = nowNull.at.node;
  const at = path === "" ? "" : `${path}: `;
  if (side === "params" && wasNull.nullable && !nowNull.nullable)
    breaks.push(`${at}no longer accepts null`);
  if (side === "result" && !wasNull.nullable && nowNull.nullable)
    breaks.push(`${at}may now be null`);
  if (kind(a) !== kind(b)) {
    breaks.push(`${at}type ${kind(a)} -> ${kind(b)}`);
    return;
  }
  switch (kind(a)) {
    case "JsonValue":
    case "any":
      return;
    case "anyOf":
      if (JSON.stringify(a.anyOf) !== JSON.stringify(b.anyOf)) breaks.push(`${at}anyOf changed`);
      return;
    case "union":
      return compareUnion(wasNull.at, nowNull.at, side, path, breaks, seen);
  }
  if (a.const !== undefined && a.const !== b.const)
    breaks.push(`${at}const ${a.const} -> ${b.const}`);
  if (Array.isArray(a.enum)) {
    const kept = new Set(Array.isArray(b.enum) ? b.enum : []);
    if (!Array.isArray(b.enum) && b.const === undefined) {
      // An enum that became any value of its type widens: allowed in params, not in results.
      if (side === "result") breaks.push(`${at}is no longer an enum`);
    } else {
      for (const value of a.enum)
        if (!kept.has(value)) breaks.push(`${at}enum value ${value} is gone`);
    }
  }
  if (side === "params") {
    for (const key of UPPER_LIMITS) {
      if (b[key] !== undefined && (a[key] === undefined || b[key] < a[key])) {
        breaks.push(`${at}${key} ${a[key] ?? "none"} -> ${b[key]}`);
      }
    }
    for (const key of LOWER_LIMITS) {
      if (b[key] !== undefined && (a[key] === undefined || b[key] > a[key])) {
        breaks.push(`${at}${key} ${a[key] ?? "none"} -> ${b[key]}`);
      }
    }
    for (const key of ["pattern", "format"]) {
      if (b[key] !== a[key]) breaks.push(`${at}${key} changed`);
    }
    if (a.const === undefined && b.const !== undefined) breaks.push(`${at}now only ${b.const}`);
    if (!Array.isArray(a.enum) && Array.isArray(b.enum)) breaks.push(`${at}is now an enum`);
  }
  const wasAt = wasNull.at;
  const nowAt = nowNull.at;
  if (kind(a) === "object") compareObject(wasAt, nowAt, side, path, breaks, seen);
  if (kind(a) === "array") {
    const child = path === "" ? "[]" : `${path}[]`;
    if (a.items !== undefined) {
      if (b.items === undefined) breaks.push(`${at}items changed`);
      else
        compareNode(
          { node: a.items, root: wasAt.root },
          { node: b.items, root: nowAt.root },
          side,
          child,
          breaks,
          seen,
        );
    }
    // A client reads a list of fixed positions whole and refuses a longer one, so in an answer it
    // never grows: what is new goes beside the list (`distances`, `textAmounts`).
    const positions = a.prefixItems?.length ?? 0;
    const added = (b.prefixItems?.length ?? 0) - positions;
    if (side === "result" && positions > 0 && added > 0)
      breaks.push(`${at}a list of ${positions} positions has ${added} more`);
    (a.prefixItems ?? []).forEach((item: Json, index: number) => {
      const position = `${path}[${index}]`;
      if (b.prefixItems?.[index] === undefined) breaks.push(`${position}: position is gone`);
      else
        compareNode(
          { node: item, root: wasAt.root },
          { node: b.prefixItems[index], root: nowAt.root },
          side,
          position,
          breaks,
          seen,
        );
    });
  }
}

function compareObject(
  was: At,
  now: At,
  side: Side,
  path: string,
  breaks: string[],
  seen: Set<string>,
) {
  const a = was.node;
  const b = now.node;
  const name = (key: string) => (path === "" ? key : `${path}.${key}`);
  const wasRequired = new Set<string>(a.required ?? []);
  const nowRequired = new Set<string>(b.required ?? []);
  for (const [key, property] of Object.entries(a.properties ?? {})) {
    if (b.properties?.[key] === undefined) {
      breaks.push(`${name(key)}: is gone`);
      continue;
    }
    if (side === "result" && wasRequired.has(key) && !nowRequired.has(key)) {
      breaks.push(`${name(key)}: is no longer always present`);
    }
    compareNode(
      { node: property, root: was.root },
      { node: b.properties[key], root: now.root },
      side,
      name(key),
      breaks,
      seen,
    );
  }
  if (side === "params") {
    for (const key of nowRequired)
      if (!wasRequired.has(key)) breaks.push(`${name(key)}: is now required`);
  }
  if (typeof a.additionalProperties === "object") {
    if (typeof b.additionalProperties !== "object") breaks.push(`${name("*")}: is gone`);
    else
      compareNode(
        { node: a.additionalProperties, root: was.root },
        { node: b.additionalProperties, root: now.root },
        side,
        name("*"),
        breaks,
        seen,
      );
  }
}

function compareUnion(
  was: At,
  now: At,
  side: Side,
  path: string,
  breaks: string[],
  seen: Set<string>,
) {
  const wasAlts: At[] = was.node.oneOf.map((node: Json) => deref({ node, root: was.root }));
  const nowAlts: At[] = now.node.oneOf.map((node: Json) => deref({ node, root: now.root }));
  const key = discriminator(wasAlts);
  const at = path === "" ? "" : `${path}: `;
  if (key === undefined || discriminator(nowAlts) !== key) {
    if (JSON.stringify(was.node.oneOf) !== JSON.stringify(now.node.oneOf))
      breaks.push(`${at}union changed`);
    return;
  }
  for (const alt of wasAlts) {
    const value = alt.node.properties[key].const;
    const match = nowAlts.find((other) => other.node.properties[key].const === value);
    const child = path === "" ? `<${key}=${value}>` : `${path}.<${key}=${value}>`;
    if (match === undefined) breaks.push(`${at}${key} ${value} is gone`);
    else compareNode(alt, match, side, child, breaks, seen);
  }
}

/** Every break of the rule between the frozen surface and the current one, one line each. */
export function breaksBetween(was: Surface, now: Surface): string[] {
  const breaks: string[] = [];
  const nowRows = new Map(now.commands.map((row) => [row.name, row]));
  for (const row of was.commands) {
    const current = nowRows.get(row.name);
    if (current === undefined) {
      breaks.push(`${row.name}: command is gone`);
      continue;
    }
    if (current.scope !== row.scope) {
      breaks.push(`${row.name}: scope ${row.scope} -> ${current.scope}`);
    }
    if (row.mcp && !current.mcp) breaks.push(`${row.name}: no longer offered over MCP`);
  }
  for (const [file, schema] of was.files) {
    const [, command, side] = /^(.*)\.(params|result)$/.exec(file) ?? [];
    const current = now.files.get(file);
    if (current === undefined) {
      breaks.push(`${command} ${side}: schema file is gone`);
      continue;
    }
    const lines: string[] = [];
    compareNode(
      { node: schema, root: schema },
      { node: current, root: current },
      side as Side,
      "",
      lines,
      new Set(),
    );
    for (const line of lines) breaks.push(`${command} ${side}: ${line}`);
  }
  for (const [name, side] of [
    ["Event", "result"],
    ["ErrorCode", "result"],
  ] as const) {
    const lines: string[] = [];
    const ref = { $ref: `#/$defs/${name}` };
    compareNode(
      { node: ref, root: was.schema },
      { node: ref, root: now.schema },
      side,
      "",
      lines,
      new Set(),
    );
    for (const line of lines) breaks.push(`${name}: ${line}`);
  }
  return breaks;
}

describe("the Core API of 1.0.0 is frozen and only grows within 1.x", () => {
  test("the frozen copy is unchanged", () => {
    const files = new Map(
      filesUnder(FROZEN).map((path) => [path, readFileSync(join(FROZEN, path))]),
    );
    expect(folderDigest(files), "packages/api/frozen/1.0.0 was edited; it never is").toBe(
      FROZEN_SHA256,
    );
    const changed = new Map(files);
    changed.set(
      "commands.json",
      Buffer.concat([files.get("commands.json") as Buffer, Buffer.from(" ")]),
    );
    expect(folderDigest(changed)).not.toBe(FROZEN_SHA256);
    changed.delete("commands.json");
    expect(folderDigest(changed)).not.toBe(FROZEN_SHA256);
  });

  test("the generated schema keeps every promise of 1.0.0", () => {
    expect(breaksBetween(frozenSurface(), currentSurface())).toEqual([]);
  });

  test("the frozen copy against itself has no break", () => {
    expect(breaksBetween(frozenSurface(), frozenSurface())).toEqual([]);
  });

  /** The frozen surface, changed in memory by `change`; never written anywhere. */
  function broken(change: (surface: Surface) => void): string[] {
    const was = frozenSurface();
    const now = frozenSurface();
    change(now);
    return breaksBetween(was, now);
  }
  const file = (surface: Surface, name: string) => surface.files.get(name);

  test.each([
    [
      "a property removed",
      (s: Surface) => delete file(s, "items.query.params").properties.filter,
      "items.query params: filter: is gone",
    ],
    [
      "a type changed",
      (s: Surface) => {
        file(s, "items.query.result").properties.total = { type: "string" };
      },
      "items.query result: total: type integer -> string",
    ],
    [
      "a required parameter added",
      (s: Surface) => {
        const params = file(s, "items.get.params");
        params.properties.extra = { type: "string" };
        params.required.push("extra");
      },
      "items.get params: extra: is now required",
    ],
    [
      "an enum value removed",
      (s: Surface) => file(s, "clients.list.result").$defs.Scope.enum.pop(),
      [
        "clients.list result: clients[].scopes[]: enum value destroy is gone",
        "clients.list result: pending[].scopes[]: enum value destroy is gone",
      ],
    ],
    [
      "a union alternative removed",
      (s: Surface) => file(s, "items.add.params").$defs.AddInput.oneOf.pop(),
      "items.add params: inputs[]: kind note is gone",
    ],
    [
      "a command's file removed",
      (s: Surface) => s.files.delete("tags.list.result"),
      "tags.list result: schema file is gone",
    ],
    [
      "an event removed",
      (s: Surface) => s.schema.$defs.Event.oneOf.shift(),
      "Event: event changes is gone",
    ],
    [
      "an error code removed",
      (s: Surface) =>
        s.schema.$defs.ErrorCode.enum.splice(s.schema.$defs.ErrorCode.enum.indexOf("CONFLICT"), 1),
      "ErrorCode: enum value CONFLICT is gone",
    ],
    [
      "a command removed",
      (s: Surface) => {
        s.commands = s.commands.filter((row) => row.name !== "tags.list");
      },
      "tags.list: command is gone",
    ],
    [
      "a scope changed",
      (s: Surface) => {
        (s.commands.find((row) => row.name === "items.query") as CommandRow).scope = "organize";
      },
      "items.query: scope read -> organize",
    ],
    [
      "a scope changed, add to read",
      (s: Surface) => {
        (s.commands.find((row) => row.name === "items.add") as CommandRow).scope = "read";
      },
      "items.add: scope add -> read",
    ],
    [
      "a command taken out of MCP",
      (s: Surface) => {
        (s.commands.find((row) => row.name === "items.query") as CommandRow).mcp = false;
      },
      "items.query: no longer offered over MCP",
    ],
    [
      "a parameter's maximum lowered",
      (s: Surface) => {
        file(s, "items.query.params").properties.limit.maximum = 10;
      },
      "items.query params: limit: maximum 5000 -> 10",
    ],
    [
      "a result field that may now be null",
      (s: Surface) => {
        const result = file(s, "items.query.result");
        result.properties.total = { anyOf: [result.properties.total, { type: "null" }] };
      },
      "items.query result: total: may now be null",
    ],
    [
      "a result field no longer always present",
      (s: Surface) => {
        const result = file(s, "items.query.result");
        result.required = result.required.filter((key: string) => key !== "total");
      },
      "items.query result: total: is no longer always present",
    ],
    [
      "a parameter that no longer accepts null",
      (s: Surface) => {
        const params = file(s, "collections.update.params");
        params.properties.color = params.properties.color.anyOf[0];
      },
      "collections.update params: color: no longer accepts null",
    ],
    [
      "a parameter's minimum length raised",
      (s: Surface) => {
        file(s, "tags.add.params").properties.name.minLength = 2;
      },
      "tags.add params: name: minLength 1 -> 2",
    ],
    [
      "a parameter's pattern changed",
      (s: Surface) => {
        file(s, "items.get.params").$defs.ItemID.pattern = "^itm_.+$";
      },
      "items.get params: ids[]: pattern changed",
    ],
    [
      "a field of an event's payload removed",
      (s: Surface) => delete s.schema.$defs.MediaReadyEvent.properties.variants,
      "Event: <event=media.ready>.variants: is gone",
    ],
    [
      "a position of a tuple removed",
      (s: Surface) => file(s, "items.similar.result").$defs.LayoutRow.prefixItems.pop(),
      "items.similar result: rows[][3]: position is gone",
    ],
    [
      "a position added to a tuple",
      (s: Surface) => {
        const row = file(s, "items.query.result").$defs.LayoutRow;
        row.prefixItems.push({ type: "integer" });
        row.maxItems = 5;
      },
      "items.query result: rows[]: a list of 4 positions has 1 more",
    ],
    [
      "an outcome removed",
      (s: Surface) => file(s, "items.add.result").$defs.AddOutcome.oneOf.pop(),
      "items.add result: outcomes[]: status failed is gone",
    ],
  ])("%s is one line naming the command and the property", (_, change, lines) => {
    expect(broken(change)).toEqual([lines].flat());
  });

  test("growth is allowed: a command, an optional parameter, a result field, an enum value, an outcome, an event, a wider parameter", () => {
    const lines = broken((s) => {
      s.commands.push({
        name: "items.newThing",
        scope: "read",
        mutates: false,
        layer: "core",
        mcp: true,
      });
      file(s, "items.query.params").properties.extra = { type: "string" };
      file(s, "items.query.result").properties.extra = { type: "string" };
      file(s, "items.query.result").required.push("extra");
      file(s, "clients.list.result").$defs.Scope.enum.push("newScope");
      s.schema.$defs.ErrorCode.enum.push("NEW_CODE");
      const outcomes = file(s, "items.add.result").$defs.AddOutcome.oneOf;
      outcomes.push({ type: "object", properties: { status: { const: "postponed" } } });
      s.schema.$defs.Event.oneOf.push({ type: "object", properties: { event: { const: "new" } } });
      file(s, "items.query.params").properties.limit.maximum = 10000;
      const params = file(s, "tags.add.params");
      params.properties.name = { anyOf: [params.properties.name, { type: "null" }] };
    });
    expect(lines).toEqual([]);
  });
});
