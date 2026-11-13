// Scale experiment: synthesize a full-size API (~80 commands) from the slice at the JSON Schema level,
// generate Swift for it, and time clean debug and release builds. Usage: tsx gen/scale.ts
// Two shapes:
//  - realistic: 80 commands, each with its own params/result types; inner types (Item, filters, unions) shared.
//  - pessimistic: every non-shared type in the slice cloned 13 times (~80 commands, ~1000 types).
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CommandDef } from "../src/commands.ts";
import { commands, nameOf } from "../src/index.ts";
import { bundle, type JsonSchema } from "./bundle.ts";
import { buildIR } from "./ir.ts";
import { SwiftEmitter } from "./swift.ts";
import { ROOT } from "../test/harness.ts";

const base = bundle().$defs;
const SHARED_NAMES = new Set([
  "RequestEnvelope", "ResponseEnvelope", "ResponseOk", "ResponseError", "EventEnvelope", "ApiError", "ErrorCode",
  "Scope", "ExternalRef", "Rect", "Event", ...((base.Event.oneOf as JsonSchema[]).map((r) => r.$ref.split("/").pop())),
]);
const isShared = (name: string) => {
  const s = base[name];
  return SHARED_NAMES.has(name) || s["x-generic"] || s["x-id-prefix"] || (s.type === "string" && !s.enum) || s.anyOf;
};
const rename = (s: JsonSchema, map: (ref: string) => string): JsonSchema =>
  JSON.parse(JSON.stringify(s).replace(/#\/\$defs\/([A-Za-z0-9]+)/g, (_m, r) => `#/$defs/${map(r)}`));

type FakeCommand = Omit<CommandDef, "params" | "result"> & { params: string; result: string };

function realistic(count: number) {
  const defs: Record<string, JsonSchema> = { ...base };
  const cmds: FakeCommand[] = [];
  for (let i = 0; i < count; i++) {
    const src = commands[i % commands.length];
    const p = `Cmd${i}Params`, r = `Cmd${i}Result`;
    defs[p] = base[nameOf(src.params)];
    defs[r] = base[nameOf(src.result)];
    cmds.push({ ...src, name: `area${i}.verb`, params: p, result: r });
  }
  return { defs, cmds };
}

function pessimistic(copies: number) {
  const defs: Record<string, JsonSchema> = { ...base };
  const cmds: FakeCommand[] = commands.map((c) => ({ ...c, params: nameOf(c.params), result: nameOf(c.result) }));
  for (let k = 1; k <= copies; k++) {
    const map = (n: string) => (isShared(n) ? n : `${n}V${k}`);
    for (const [name, s] of Object.entries(base)) if (!isShared(name)) defs[map(name)] = rename(s, map);
    for (const c of commands) cmds.push({ ...c, name: `${c.name.split(".")[0]}${k}.${c.name.split(".")[1]}`, params: map(nameOf(c.params)), result: map(nameOf(c.result)) });
  }
  return { defs, cmds };
}

function timeBuild(dir: string, config: string): number {
  rmSync(join(dir, ".build"), { recursive: true, force: true });
  const t0 = performance.now();
  execFileSync("swift", ["build", "-c", config, "-Xswiftc", "-warnings-as-errors"], { cwd: dir, stdio: ["ignore", "ignore", "inherit"] });
  return (performance.now() - t0) / 1000;
}

for (const [label, { defs, cmds }] of [["realistic", realistic(80)], ["pessimistic", pessimistic(13)]] as const) {
  const t0 = performance.now();
  const ir = buildIR(defs);
  const swift = new SwiftEmitter(ir);
  const models = swift.models();
  const table = swift.commands(cmds as unknown as CommandDef[], (s) => s as string);
  const genMs = performance.now() - t0;
  const dir = join(ROOT, ".scale", label);
  mkdirSync(join(dir, "Sources/SquurlAPI"), { recursive: true });
  writeFileSync(join(dir, "Package.swift"), `// swift-tools-version: 6.0\nimport PackageDescription\nlet package = Package(name: "Scale", platforms: [.macOS(.v15)], targets: [.target(name: "SquurlAPI")])\n`);
  writeFileSync(join(dir, "Sources/SquurlAPI/APIRuntime.gen.swift"), swift.runtime());
  writeFileSync(join(dir, "Sources/SquurlAPI/Models.gen.swift"), models);
  writeFileSync(join(dir, "Sources/SquurlAPI/Commands.gen.swift"), table);
  const lines = models.split("\n").length + table.split("\n").length;
  const debug = timeBuild(dir, "debug");
  const release = timeBuild(dir, "release");
  console.log(`${label}: ${cmds.length} commands, ${ir.defs.size} types, ${lines} generated Swift lines; generate ${genMs.toFixed(0)} ms; clean build debug ${debug.toFixed(1)} s, release ${release.toFixed(1)} s`);
}
