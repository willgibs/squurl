// Invalid payloads must fail cleanly on both sides: Zod returns an issue, Swift throws a decoding or
// validation error (never a crash), and both agree. Edge cases that are valid are included to catch
// over-strict Swift validation. Usage: tsx test/invalid.ts
import { buildSwift, jsonSchemaValidator, runSwift, schemaFor } from "./harness.ts";

const jsonSchema = jsonSchemaValidator();

const ITM = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E";
const COL = "col_01JD3R5V8Q2W6Y9Z0A1B2C3D4E";
const QRY = "qry_01JD3R5V8Q2W6Y9Z0A1B2C3D4E";
const NOD = "nod_01JD3R5V8Q2W6Y9Z0A1B2C3D4E";
const REQ = "req_01JD3R5V8Q2W6Y9Z0A1B2C3D4E";
const T0 = "2026-11-13T09:30:00.000Z";
const item = {
  id: ITM, kind: "image", width: 10, height: 10, mime: "image/png", byteSize: 1, addedAt: T0, updatedAt: T0, rev: 0,
  inInbox: false, collectionIds: [], tagIds: [], externalRefs: [], provenance: { by: "user" },
};
const without = <T extends object>(o: T, k: keyof T) => Object.fromEntries(Object.entries(o).filter(([key]) => key !== k));

type Expect = "reject" | "accept" | "swift-lenient";
const cases: { name: string; type: string; value: unknown; raw?: string; expect: Expect }[] = [
  // Shape and type errors: caught by Swift decoding.
  { name: "unknown union discriminator", type: "AddInput", value: { kind: "fax", number: "1" }, expect: "reject" },
  { name: "discriminator of the wrong type", type: "AddInput", value: { kind: 5, url: "https://a.b" }, expect: "reject" },
  { name: "variant missing a field", type: "CanvasOp", value: { op: "move_nodes", ids: [NOD], dx: 1 }, expect: "reject" },
  { name: "missing required field", type: "Item", value: without(item, "id"), expect: "reject" },
  { name: "string where int expected", type: "ItemsQueryParams", value: { pageSize: "10" }, expect: "reject" },
  { name: "fractional int", type: "ItemsQueryResult", value: { queryId: QRY, total: 1.5, rows: [], nextCursor: null }, expect: "reject" },
  { name: "collection id where item id expected", type: "ItemsGetParams", value: { ids: [COL] }, expect: "reject" },
  { name: "id with a non-Crockford character", type: "ItemsGetParams", value: { ids: ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4I"] }, expect: "reject" },
  { name: "unknown enum value", type: "ItemsQueryParams", value: { sort: "newest" }, expect: "reject" },
  { name: "unknown event type", type: "Event", value: { type: "items.exploded", ids: [] }, expect: "reject" },
  { name: "tuple too long", type: "LayoutRow", value: [ITM, 1, 2, 3], expect: "reject" },
  { name: "tuple too short", type: "LayoutRow", value: [ITM, 1], expect: "reject" },
  { name: "required nullable field missing", type: "ItemsQueryResult", value: { queryId: QRY, total: 0, rows: [] }, expect: "reject" },
  { name: "required nullable field null", type: "ItemsQueryResult", value: { queryId: QRY, total: 0, rows: [], nextCursor: null }, expect: "accept" },
  { name: "malformed JSON", type: "Item", value: undefined, raw: '{"id": "itm_', expect: "reject" },
  { name: "envelope with the wrong version", type: "request:items.get", value: { v: 2, id: REQ, command: "items.get", params: { ids: [ITM] } }, expect: "reject" },
  { name: "envelope with invalid params", type: "request:items.get", value: { v: 1, id: REQ, command: "items.get", params: { ids: [] } }, expect: "reject" },
  // Timestamps: one canonical spelling.
  { name: "timestamp without milliseconds", type: "Collection", value: { id: COL, name: "a", itemCount: 0, rev: 0, updatedAt: "2026-11-13T09:30:00Z" }, expect: "reject" },
  { name: "timestamp with an offset", type: "Collection", value: { id: COL, name: "a", itemCount: 0, rev: 0, updatedAt: "2026-11-13T09:30:00.000+01:00" }, expect: "reject" },
  { name: "impossible date (Feb 30)", type: "Collection", value: { id: COL, name: "a", itemCount: 0, rev: 0, updatedAt: "2026-02-30T09:30:00.000Z" }, expect: "reject" },
  { name: "leap day 2000", type: "Collection", value: { id: COL, name: "a", itemCount: 0, rev: 0, updatedAt: "2000-02-29T00:00:00.000Z" }, expect: "accept" },
  { name: "pre-Gregorian date (year 0870)", type: "Collection", value: { id: COL, name: "a", itemCount: 0, rev: 0, updatedAt: "0870-05-26T15:06:40.000Z" }, expect: "accept" },
  // Rules decoding cannot see: caught by generated validate().
  { name: "int below minimum", type: "ItemsQueryParams", value: { pageSize: 0 }, expect: "reject" },
  { name: "int above maximum", type: "ItemsQueryParams", value: { pageSize: 5001 }, expect: "reject" },
  { name: "int beyond 2^53", type: "ItemsQueryResult", value: { queryId: QRY, total: 9007199254740993, rows: [], nextCursor: null }, raw: `{"queryId":"${QRY}","total":9007199254740993,"rows":[],"nextCursor":null}`, expect: "reject" },
  { name: "empty array below minItems", type: "ItemsGetParams", value: { ids: [] }, expect: "reject" },
  { name: "string over maxLength", type: "AddInput", value: { kind: "url", url: "https://a.b", title: "x".repeat(501) }, expect: "reject" },
  // Zod 4 counts code points: 500 emoji (1000 UTF-16 units) fit in max(500); 300 "e + combining accent"
  // (300 graphemes, 600 code points) do not.
  { name: "500 emoji = 500 code points (valid)", type: "AddInput", value: { kind: "url", url: "https://a.b", title: "😀".repeat(500) }, expect: "accept" },
  { name: "501 emoji = 501 code points", type: "AddInput", value: { kind: "url", url: "https://a.b", title: "😀".repeat(501) }, expect: "reject" },
  { name: "300 graphemes but 600 code points", type: "AddInput", value: { kind: "url", url: "https://a.b", title: "é".repeat(300) }, expect: "reject" },
  { name: "pattern: uppercase hex", type: "ColorFilter", value: { hex: "#FFF000" }, expect: "reject" },
  { name: "format: not a URL", type: "AddInput", value: { kind: "url", url: "not a url" }, expect: "reject" },
  { name: "format: not base64", type: "AddInput", value: { kind: "data", mime: "image/png", base64: "not base64!" }, expect: "reject" },
  { name: "nested rule inside a union inside an array", type: "CanvasApplyOpsParams", value: { canvasId: "cnv_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", baseRev: 0, ops: [{ op: "set_frame", id: NOD, frame: { x: 0, y: 0, w: -1, h: 1 } }] }, expect: "reject" },
  // Known, documented leniency: Swift's synthesized Codable treats an explicit null on an optional field as absent.
  { name: "null on an optional field", type: "AddInput", value: { kind: "url", url: "https://a.b", title: null }, expect: "swift-lenient" },
  // Unknown keys: Zod strips them, Swift ignores them. Both accept.
  { name: "unknown extra key", type: "ExternalRef", value: { system: "raindrop", externalId: "1", extra: true }, expect: "accept" },
];

const { binary } = buildSwift();
const replies = runSwift(binary, cases.map((c) => ({ type: c.type, json: c.raw ?? JSON.stringify(c.value) })));

let bad = 0;
const rows: string[] = [];
cases.forEach((c, i) => {
  let zodOk: boolean, zodMsg = "";
  try {
    const r = schemaFor(c.type).safeParse(JSON.parse(c.raw ?? JSON.stringify(c.value)));
    zodOk = r.success;
    if (!r.success) zodMsg = r.error.issues.map((x) => `${x.path.join(".") || "$"}: ${x.message}`).join("; ");
  } catch (e) {
    zodOk = false;
    zodMsg = `JSON.parse: ${(e as Error).message}`;
  }
  const swift = replies[i];
  const schemaMsg = c.raw && c.value === undefined ? "invalid JSON" : jsonSchema(c.type, c.value);
  const want = { reject: [false, false], accept: [true, true], "swift-lenient": [false, true] }[c.expect];
  // JSON Schema must always agree with Zod; it is what MCP clients validate against.
  const pass = zodOk === want[0] && swift.ok === want[1] && !schemaMsg === zodOk;
  if (!pass) bad++;
  rows.push(
    `${pass ? "ok  " : "FAIL"} ${c.name} [${c.expect}]\n       zod:    ${zodOk ? "accepted" : zodMsg.slice(0, 150)}\n       schema: ${schemaMsg ? schemaMsg.slice(0, 150) : "accepted"}\n       swift:  ${swift.ok ? "accepted" : swift.error.slice(0, 150)}`,
  );
});
console.log(rows.join("\n"));
console.log(bad ? `FAIL: ${bad} of ${cases.length} cases disagree with expectations` : `PASS: all ${cases.length} cases behave as expected on both sides`);
process.exit(bad ? 1 : 0);
