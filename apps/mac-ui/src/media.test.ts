import type { Item } from "@squurl/api/types";
import { expect, test } from "vitest";
import { macMediaUrl } from "./media.ts";

const item = (mime: string | undefined) => ({ id: "itm_01", mime }) as unknown as Item;

test("the host maps a use to the shell's media address", () => {
  expect(macMediaUrl(item("image/png"), "card")).toBe("squurl-media://media/itm_01/thumb768");
  expect(macMediaUrl(item("image/png"), "focus")).toBe("squurl-media://media/itm_01/original");
  expect(macMediaUrl(item("video/mp4"), "card")).toBe("squurl-media://media/itm_01/poster");
  expect(macMediaUrl(item(undefined), "card")).toBeUndefined();
});
