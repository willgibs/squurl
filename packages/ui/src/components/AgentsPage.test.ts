import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  type AgentAppView,
  AgentsPage,
  type AgentsPageProps,
  appSubLine,
  askFor,
  sharedNames,
  twinsLine,
} from "./AgentsPage.tsx";

// Board R13-2 A: one app connected twice. Friday 13 November 2026, 21:45 UTC.
const NOW = Date.UTC(2026, 10, 13, 21, 45);
const at = (day: number, h: number, m: number) =>
  new Date(Date.UTC(2026, 10, day, h, m)).toISOString();
const app = (over: Partial<AgentAppView> = {}): AgentAppView => ({
  id: "cli_1",
  name: "Claude Code",
  kind: "agent",
  level: "organize",
  state: "active",
  presence: "idle",
  lastUsedAt: at(13, 21, 40),
  pairedAt: at(12, 9, 0),
  ...over,
});
const sub = (a: AgentAppView, everyPaused = false) =>
  appSubLine(a, everyPaused, NOW, "UTC", "en-US");

describe("a paired app's sub line", () => {
  it("adds the pairing date and says used, while another app's name reads the same", () => {
    expect(sub(app({ nameShared: true }))).toBe("Organize · paired Nov 12 · used 9:40 PM");
    expect(sub(app({ nameShared: true, lastUsedAt: at(10, 14, 0) }))).toBe(
      "Organize · paired Nov 12 · used Tuesday",
    );
    expect(sub(app({ nameShared: true, lastUsedAt: undefined }))).toBe(
      "Organize · paired Nov 12 · not used yet",
    );
    expect(appSubLine(app({ nameShared: true }), false, NOW, "UTC", "en-GB")).toBe(
      "Organize · paired 12 Nov · used 21:40",
    );
  });

  it("is as built when the name is not shared, and while paused or changing", () => {
    expect(sub(app())).toBe("Organize · last used 9:40 PM");
    expect(sub(app({ nameShared: false, lastUsedAt: undefined }))).toBe("Organize · not used yet");
    expect(sub(app({ nameShared: true }), true)).toBe("Paused");
    expect(sub(app({ nameShared: true, paused: true }))).toBe(
      "Paused by you · Organize when resumed",
    );
    expect(sub(app({ nameShared: true, change: { kind: "level", level: "read" } }))).toBe(
      "Changing to Read…",
    );
    // A rename on its way says nothing: the confirmed words stay.
    expect(sub(app({ nameShared: true, change: { kind: "rename", name: "Mine" } }))).toBe(
      "Organize · paired Nov 12 · used 9:40 PM",
    );
  });
});

describe("what an app may do with boards", () => {
  const sub = (a: AgentAppView, all = false) =>
    appSubLine(a, all, NOW, "UTC", "en-US").replace(" · last used 9:40 PM", "");

  it("is said only where it is not what the level gives", () => {
    for (const level of ["read", "add"] as const) {
      expect(sub(app({ level, boards: "read" }))).not.toContain("boards");
    }
    expect(sub(app({ boards: "change" }))).toBe("Organize");
    expect(sub(app({ level: "read", boards: "none" }))).toBe("Read without boards");
    expect(sub(app({ level: "add", boards: "none" }))).toBe("Add without boards");
    expect(sub(app({ boards: "none" }))).toBe("Organize without boards");
    expect(sub(app({ boards: "read" }))).toBe("Organize, only sees boards");
    expect(sub(app({ level: "read", boards: "change" }))).toBe("Read, and changes boards");
    expect(sub(app({ boards: "none", paused: true }))).toBe(
      "Paused by you · Organize without boards when resumed",
    );
    const change = { kind: "level", level: "organize" } as const;
    expect(sub(app({ boards: "none", change }))).toBe("Allowing boards…");
  });
});

describe("the line under the paired apps", () => {
  it("one line for each shared name, with how many share it", () => {
    const apps = [
      app({ id: "a", name: "Claude Desktop" }),
      app({ id: "b", nameShared: true }),
      app({ id: "c", name: "claude code", nameShared: true }),
      app({ id: "d", name: "Cursor", nameShared: true }),
      app({ id: "e", name: "CURSOR", nameShared: true }),
      app({ id: "f", name: "Cursor ", nameShared: true }),
    ];
    expect(sharedNames(apps)).toEqual([
      { name: "Claude Code", count: 2 },
      { name: "Cursor", count: 3 },
    ]);
    expect(sharedNames([app({ id: "a" }), app({ id: "b" })])).toEqual([]);
    // As the core's rule groups them: full-width letters, a final sigma, a space run, an
    // invisible character (each code point lower-cased on its own, NFKC again).
    const odd = [
      app({ id: "g", name: "\uff23laude  ToolΣ", nameShared: true }),
      app({ id: "h", name: "claude tool\u03c3\u200b", nameShared: true }),
    ];
    expect(sharedNames(odd)).toEqual([{ name: "\uff23laude  ToolΣ", count: 2 }]);
    expect(twinsLine(2).join("Claude Code")).toBe(
      "Two apps are named Claude Code. Rename one from its menu to tell them apart.",
    );
    expect(twinsLine(3).join("Claude Code")).toBe(
      "3 apps are named Claude Code. Rename one from its menu to tell them apart.",
    );
  });
});

describe("the descriptions agents wrote", () => {
  const noop = () => {};
  const page = (over: Partial<AgentsPageProps>, written = 12) =>
    renderToStaticMarkup(
      createElement(AgentsPage, {
        status: "ready",
        agentAccess: true,
        agentsPaused: false,
        apps: [app()],
        revoked: [],
        requests: [],
        onAccessChange: noop,
        onResumeAll: noop,
        onLevelChange: noop,
        onRevoke: noop,
        onReview: noop,
        descriptions: { written, pictures: 40, onRemoveAll: noop },
        ...over,
      }),
    );
  const removes = (html: string) => html.includes("Remove All…");
  const asks = (html: string) => html.includes("your agent");

  it("say nothing in a library without a picture, where there is none to ask for", () => {
    const empty = { written: 0, pictures: 0, onRemoveAll: noop };
    expect(page({ apps: [app()], descriptions: empty })).not.toContain("Descriptions");
    expect(page({ apps: [app()], descriptions: { ...empty, pictures: 1 } })).toContain(
      "Descriptions",
    );
    // What was written can be taken away also when the last picture went.
    expect(page({ apps: [app()], descriptions: { ...empty, written: 1 } })).toContain(
      "Remove All…",
    );
  });

  it("can be removed for as long as there are any, also with no app left and agents off", () => {
    expect(removes(page({}))).toBe(true);
    expect(removes(page({ apps: [], revoked: [app({ state: "revoked" })] }))).toBe(true);
    expect(removes(page({ apps: [], agentAccess: false }))).toBe(true);
    expect(removes(page({ agentAccess: false }))).toBe(true);
  });

  it("are asked for only where there is an app to ask, and offered to nobody who has none", () => {
    expect(asks(page({}))).toBe(true);
    expect(asks(page({ apps: [] }))).toBe(false);
    expect(asks(page({ agentAccess: false }))).toBe(false);
    for (const over of [{ apps: [] }, { agentAccess: false }]) {
      expect(page(over, 0)).not.toContain("Descriptions");
    }
  });

  it("are asked for a thousand at a time, and the last of them as the rest, with their own time", () => {
    const allowance = "It uses your agent’s allowance.";
    expect(askFor(8000, false)).toEqual({
      ask: "Describe my newest 1,000 pictures.",
      takes: `About 15 minutes for 1,000 pictures. ${allowance}`,
    });
    expect(askFor(1000, true).ask).toBe("Describe my next 1,000 pictures.");
    expect(askFor(999, true)).toEqual({
      ask: "Describe the rest of my pictures.",
      takes: `About 15 minutes. ${allowance}`,
    });
    expect(askFor(70, true).takes).toBe(`About 1 minute. ${allowance}`);
    expect(askFor(17, true).takes).toBe(allowance);
    expect(askFor(118, false)).toEqual({
      ask: "Describe my pictures.",
      takes: `About 2 minutes. ${allowance}`,
    });
  });
});
