// Evaluation only: wrap the JSON Schema bundle as an OpenAPI 3.1 document (components only) so
// apple/swift-openapi-generator can be tried on the same types. Adds `discriminator` to oneOf unions.
import { mkdirSync, writeFileSync } from "node:fs";
import { bundle } from "../gen/bundle.ts";

const b = bundle();
const text = JSON.stringify(b.$defs).replaceAll("#/$defs/", "#/components/schemas/");
const schemas = JSON.parse(text) as Record<string, any>;
for (const [name, s] of Object.entries(schemas)) {
  if (!Array.isArray(s.oneOf)) continue;
  const first = schemas[s.oneOf[0].$ref.split("/").pop()];
  const prop = Object.keys(first.properties).find((k) => first.properties[k].const !== undefined);
  if (prop) s.discriminator = { propertyName: prop, mapping: Object.fromEntries(s.oneOf.map((r: any) => [schemas[r.$ref.split("/").pop()].properties[prop].const, r.$ref])) };
  else console.warn("no discriminator for", name);
}
const doc = { openapi: "3.1.0", info: { title: "Squurl Core API (spike)", version: "0.0.0" }, paths: {}, components: { schemas } };
mkdirSync("eval/out", { recursive: true });
writeFileSync("eval/out/openapi.json", JSON.stringify(doc, null, 2));
console.log("wrote eval/out/openapi.json with", Object.keys(schemas).length, "schemas");
