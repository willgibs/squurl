import { expect, test } from "vitest";
import { API_VERSION } from "./index.ts";

test("exposes a contract version", () => {
  expect(API_VERSION).toBe("0.0.0");
});
