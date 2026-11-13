// Property test: random valid payloads from the Zod schemas -> Swift decode, validate, encode ->
// Zod parse of Swift's output -> deep equality with the original. Usage: tsx test/roundtrip.ts [samplesPerType] [seed]
import { faker } from "@faker-js/faker";
import { fake, setFaker } from "zod-schema-faker/v4";
import { buildSwift, jsonEqual, jsonSchemaValidator, runSwift, schemaFor, swiftTypeNames } from "./harness.ts";

const jsonSchema = jsonSchemaValidator();

const SAMPLES = Number(process.argv[2] ?? 300);
const SEED = Number(process.argv[3] ?? 20261113);
faker.seed(SEED);
setFaker(faker);

const { binary, ms: buildMs } = buildSwift();
console.log(`swift build (release, incremental): ${(buildMs / 1000).toFixed(1)} s`);
const types = swiftTypeNames(binary);

const inputs: { type: string; json: string; value: unknown }[] = [];
let fakerInvalid = 0;
for (const type of types) {
  const schema = schemaFor(type);
  for (let i = 0; i < SAMPLES; i++) {
    const value = fake(schema);
    // The faker is a separate implementation; keep only samples Zod itself accepts.
    if (!schema.safeParse(value).success) {
      fakerInvalid++;
      continue;
    }
    inputs.push({ type, json: JSON.stringify(value), value: JSON.parse(JSON.stringify(value)) });
  }
}

const t0 = performance.now();
const replies = runSwift(binary, inputs);
const swiftMs = performance.now() - t0;

const failures: string[] = [];
const perType = new Map<string, number>();
replies.forEach((r, i) => {
  const { type, json, value } = inputs[i];
  perType.set(type, (perType.get(type) ?? 0) + 1);
  if (!r.ok) return void failures.push(`${type}: Swift rejected a valid payload: ${r.error}\n    ${json.slice(0, 400)}`);
  const back = JSON.parse(r.json);
  const parsed = schemaFor(type).safeParse(back);
  if (!parsed.success) return void failures.push(`${type}: Zod rejected Swift's output: ${parsed.error.message.slice(0, 300)}\n    ${r.json.slice(0, 400)}`);
  const diff = jsonEqual(value, back);
  if (diff) return void failures.push(`${type}: changed in the round trip at ${diff}`);
  const schemaErr = jsonSchema(type, back);
  if (schemaErr) failures.push(`${type}: generated JSON Schema rejected a valid payload: ${schemaErr}\n    ${r.json.slice(0, 400)}`);
});

console.log(`types: ${types.length}, payloads: ${inputs.length} (${SAMPLES} per type requested, ${fakerInvalid} faker outputs Zod rejected and were skipped)`);
console.log(`swift decode+validate+encode: ${swiftMs.toFixed(0)} ms for ${inputs.length} payloads, ${(Buffer.byteLength(inputs.map((i) => i.json).join("")) / 1e6).toFixed(1)} MB`);
const missing = types.filter((t) => !perType.has(t));
if (missing.length) failures.push(`no valid samples for: ${missing.join(", ")}`);
if (failures.length) {
  console.log(`FAIL: ${failures.length} failures`);
  for (const f of failures.slice(0, 25)) console.log(`  ${f}`);
  process.exit(1);
}
console.log("PASS: every payload survived Swift decode -> validate -> encode, matched the original exactly, and passed Zod and the generated JSON Schema");
