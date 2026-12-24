import { describe, expect, test } from "vitest";
import { idleWords } from "./agentsIdle.ts";
import { FSI, PDI } from "./messages.ts";

const words = (access: boolean, paired: string[] | null) =>
  idleWords({ access, paired, history: false });

describe("the agents popover with no app connected", () => {
  test("agents are off, whoever is paired", () => {
    expect(words(false, ["Cursor"])).toEqual({
      title: "Agents are off",
      text: "Turn them on to let apps on this Mac work with your library.",
      action: "Turn On Agents…",
    });
  });
  test("no app was ever paired", () => {
    expect(words(true, [])).toEqual({
      title: "No agent is working",
      text: "Connect an app, and it asks you here before it can do anything.",
      action: "Connect an App",
    });
  });
  test("paired apps that are not running, the name of one isolated", () => {
    expect(words(true, ["Cursor\u202e"]).text).toBe(
      `${FSI}Cursor${PDI} is paired but not connected.`,
    );
    expect(words(true, ["A", "B", "C"]).text).toBe("3 apps are paired, but none is connected.");
  });
  test("before the paired apps are known, nothing is said of them", () => {
    expect(words(true, null)).toMatchObject({ title: "No agent is working", text: null });
  });
});
