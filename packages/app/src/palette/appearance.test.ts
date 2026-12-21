import { matchByName } from "@squurl/data";
import { describe, expect, it } from "vitest";
import type { Appearance } from "../host.ts";
import { appearanceCommands } from "./builtins.ts";

describe("the appearance commands", () => {
  let now: Appearance = "system";
  const chosen: Appearance[] = [];
  const commands = appearanceCommands(
    () => now,
    (next) => {
      chosen.push(next);
      now = next;
    },
  );
  const found = (text: string) =>
    matchByName(commands, text, (c) => [c.label, ...(c.keywords ?? [])], 6).map((c) => c.id);

  it("are found by light and dark, each its own first and System after it", () => {
    expect(found("light")).toEqual(["appearance.light", "appearance.system"]);
    expect(found("Dark")).toEqual(["appearance.dark", "appearance.system"]);
    expect(found("dark mode")).toEqual(["appearance.dark"]);
  });
  it("are found together by appearance, theme and mode, in Settings' order", () => {
    for (const text of ["appearance", "theme", "mode", "appear"]) {
      expect(found(text), text).toEqual([
        "appearance.system",
        "appearance.light",
        "appearance.dark",
      ]);
    }
    expect(found("system")).toEqual(["appearance.system"]);
  });
  it("check the one that holds and choose through the host's choice", () => {
    const checked = () => commands.filter((c) => c.checked?.()).map((c) => c.id);
    expect(checked()).toEqual(["appearance.system"]);
    commands.find((c) => c.id === "appearance.dark")?.run();
    expect(chosen).toEqual(["dark"]);
    expect(checked()).toEqual(["appearance.dark"]);
    expect(commands.map((c) => c.label)).toEqual([
      "Appearance: System",
      "Appearance: Light",
      "Appearance: Dark",
    ]);
  });
});
