import type { ItemDescription } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { foundInWords, writtenLine } from "./described.ts";
import { agentName } from "./messages.ts";

const now = new Date(2026, 11, 25, 9).getTime();
const by = (at: Date, over: Partial<ItemDescription> = {}): ItemDescription =>
  ({
    words: "A lamp",
    origin: "agent",
    madeBy: { clientId: "cli_1", clientName: "Claude Code", clientKind: "agent" },
    writtenAt: at.toISOString(),
    ...over,
  }) as ItemDescription;

const claude = `By ${agentName("Claude Code")}`;

describe("who wrote a description, and when", () => {
  it("goes by the days of the calendar", () => {
    expect(writtenLine(by(new Date(2026, 11, 25, 0, 5)), now)).toBe(`${claude}, today`);
    expect(writtenLine(by(new Date(2026, 11, 24, 23, 55)), now)).toBe(`${claude}, yesterday`);
    expect(writtenLine(by(new Date(2026, 11, 11, 12)), now)).toBe(`${claude}, 14 days ago`);
    expect(writtenLine(by(new Date(2026, 11, 2, 12)), now)).toMatch(/, .*December/);
    expect(writtenLine(by(new Date(2025, 11, 2, 12)), now)).toMatch(/2025/);
    // A clock that was set back since.
    expect(writtenLine(by(new Date(2026, 11, 26, 12)), now)).toBe(`${claude}, today`);
  });

  it("says you, this Mac, or who sent it in a collection file", () => {
    const today = new Date(2026, 11, 25, 8);
    expect(writtenLine(by(today, { origin: "user" }), now)).toBe("By you, today");
    expect(writtenLine(by(today, { origin: "auto" }), now)).toBe("By this Mac, today");
    expect(writtenLine(by(today, { origin: "sender" }), now)).toBe("By the sender, today");
  });
});

describe("an app whose name reads like the person's or this Mac's", () => {
  const today = new Date(2026, 11, 25, 8);
  const line = (clientName: string) =>
    writtenLine(
      by(today, { madeBy: { clientId: "cli_1", clientName, clientKind: "agent" } } as never),
      now,
    );

  it("is said to be an app", () => {
    for (const name of [
      "you",
      " You ",
      "y\u200bou",
      "\uff39\uff4f\uff55",
      "this Mac",
      "THIS  MAC",
    ]) {
      expect(line(name), name).toMatch(/^By an app called /);
    }
    expect(line("You")).toBe(`By an app called ${agentName("You")}, today`);
    expect(line("Youtube Helper")).toBe(`By ${agentName("Youtube Helper")}, today`);
  });
});

describe("what a search found in it", () => {
  const found = (words: string, search: string) =>
    foundInWords(words, search)
      .map((p) => (p.found ? `[${p.text}]` : p.text))
      .join("");
  it("marks what the core reads there, and no more", () => {
    expect(found("Two carved lamps by a car", "lamp car")).toBe("Two carved [lamps] by a [car]");
    expect(found("Two carved lamps", "carve")).toBe("Two [carved] lamps");
    expect(found("Two carved lamps", "")).toBe("Two carved lamps");
    expect(found("Ein Schal 🧣 und eine Vase", "vase")).toBe("Ein Schal 🧣 und eine [Vase]");
  });
});
