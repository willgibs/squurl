// Evaluation only: feed the same JSON Schema bundle to quicktype and keep its Swift and TypeScript output
// for comparison with our own generator. Not part of the pipeline.
import { mkdirSync, writeFileSync } from "node:fs";
import { InputData, JSONSchemaInput, FetchingJSONSchemaStore, quicktype } from "quicktype-core";
import { bundle } from "../gen/bundle.ts";

const roots = ["ItemsQueryParams", "ItemsQueryResult", "ItemsAddParams", "ItemsAddResult", "SyncChangesResult", "CanvasApplyOpsParams", "EventEnvelope", "ApiError"];

async function run(lang: "swift" | "typescript") {
  const b = bundle();
  const input = new JSONSchemaInput(new FetchingJSONSchemaStore());
  for (const root of roots) {
    await input.addSource({ name: root, schema: JSON.stringify({ ...b, $ref: `#/$defs/${root}` }) });
  }
  const data = new InputData();
  data.addInput(input);
  const t0 = performance.now();
  const res = await quicktype({
    inputData: data,
    lang,
    rendererOptions: lang === "swift" ? { "struct-or-class": "struct", "swift-5-support": "true", sendable: "true", "access-level": "public" } : { "just-types": "true" },
  });
  const ms = performance.now() - t0;
  mkdirSync("eval/out", { recursive: true });
  const file = lang === "swift" ? "eval/out/QuicktypeModels.swift" : "eval/out/quicktype-types.ts";
  writeFileSync(file, res.lines.join("\n"));
  console.log(`${lang}: ${res.lines.length} lines in ${ms.toFixed(0)} ms -> ${file}`);
}

await run("swift");
await run("typescript");
