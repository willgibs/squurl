import { afterEach, expect, it } from "vitest";
import { keepToastsClear, toastRoom } from "./toastRoom.ts";

afterEach(() => keepToastsClear(null));

it("tells where a bar stands, once for each place, and that it is gone", () => {
  const told: unknown[] = [];
  const end = toastRoom.subscribe(() => told.push(toastRoom.get()));
  keepToastsClear({ low: 24, high: 64 });
  keepToastsClear({ low: 24, high: 64 });
  keepToastsClear({ low: 24, high: 100 });
  keepToastsClear(null);
  keepToastsClear(null);
  end();
  keepToastsClear({ low: 1, high: 2 });
  expect(told).toEqual([
    { "--focus-bar-low": "24px", "--focus-bar-high": "64px" },
    { "--focus-bar-low": "24px", "--focus-bar-high": "100px" },
    undefined,
  ]);
});
