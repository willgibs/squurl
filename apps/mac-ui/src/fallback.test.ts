import { bridgeError, CoreError } from "@squurl/core-client";
import { expect, test } from "vitest";
import { coreNotWiredIn } from "./fallback.ts";

const fromBridge = (code: string, message = "x") => new CoreError(bridgeError({ code, message }));

test("the sample library stands in only when the shell says the core is unavailable", () => {
  expect(coreNotWiredIn(fromBridge("unavailable", "no core yet"))).toBe(true);
  // Every other answer is a real error.
  expect(coreNotWiredIn(fromBridge("busy"))).toBe(false);
  expect(coreNotWiredIn(fromBridge("failed"))).toBe(false);
  expect(coreNotWiredIn(fromBridge("LIBRARY_LOCKED"))).toBe(false);
  expect(coreNotWiredIn(fromBridge("INTERNAL"))).toBe(false);
  // The core itself saying APP_NOT_RUNNING is not the shell's "no core yet".
  expect(coreNotWiredIn(fromBridge("APP_NOT_RUNNING"))).toBe(false);
  expect(coreNotWiredIn(new Error("unavailable"))).toBe(false);
});
