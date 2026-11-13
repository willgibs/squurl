// The fixed Swift support code is kept as a real .swift file so it is readable and editable;
// the generator copies it into the generated target unchanged.
import { readFileSync } from "node:fs";

export const SWIFT_RUNTIME = readFileSync(new URL("./templates/APIRuntime.swift", import.meta.url), "utf8");
