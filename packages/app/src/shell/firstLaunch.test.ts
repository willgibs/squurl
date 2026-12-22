import type { ActivityID, ItemID } from "@squurl/api/types";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { shellCommands } from "../palette/builtins.ts";
import { addedToasts } from "./dropIn.ts";
import { addedToYourLibrary, buttonsStack, whichEmpty } from "./firstLaunch.ts";
import { EmptyState, NoResults } from "./States.tsx";

const none = () => {};
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(el).replace(/<!-- -->/g, "");
const buttons = (markup: string) =>
  [...markup.matchAll(/<button[^>]*>(?:<svg.*?<\/svg>)?([^<]*)<\/button>/g)].map((m) => m[1]);

describe("the empty library (round 14, R14-2)", () => {
  it("shows the start only when nothing is searched or narrowed", () => {
    expect(whichEmpty({ searching: false, kinds: false })).toBe("empty");
    expect(whichEmpty({ searching: true, kinds: false })).toBe("no-results");
    expect(whichEmpty({ searching: true, kinds: true })).toBe("no-results");
    expect(whichEmpty({ searching: false, kinds: true })).toBe("no-kinds");
  });

  it("All's start: Squurl's mark, the words and three ways in, or two where the samples cannot open", () => {
    const three = html(
      createElement(EmptyState, {
        view: "all",
        ways: { onBrowser: none, onAgents: none, onSamples: none },
      }),
    );
    expect(three).toContain("Start your library");
    expect(three).toContain("Drop pictures here, paste one, or choose Add.");
    expect(three).toContain('class="sq-shell-start-mark"');
    expect(buttons(three)).toEqual([
      "Save from Your Browser",
      "Connect an Agent App",
      "Try the Sample Library",
    ]);
    const two = html(
      createElement(EmptyState, { view: "all", ways: { onBrowser: none, onAgents: none } }),
    );
    expect(buttons(two)).toEqual(["Save from Your Browser", "Connect an Agent App"]);
  });

  it("every other view keeps its built empty state, and a search its no-results", () => {
    for (const [view, title] of [
      ["inbox", "The Inbox is empty"],
      ["hidden", "Nothing is hidden"],
      ["trash", "The Trash is empty"],
      ["collection", "This collection is empty"],
      ["tag", "Nothing has this tag"],
    ] as const) {
      const markup = html(
        createElement(EmptyState, { view, ways: { onBrowser: none, onAgents: none } }),
      );
      expect(markup).toContain(title);
      expect(markup).not.toContain("Start your library");
      expect(buttons(markup)).toEqual([]);
    }
    const searched = html(createElement(NoResults, { text: "chair", onClear: none }));
    expect(searched).toContain("No results for “chair”");
    expect(searched).not.toContain("Start your library");
  });

  it("stacks the buttons when their row, gaps included, is wider than its room", () => {
    const widths = [182, 172, 170];
    expect(buttonsStack(widths, 6, 536)).toBe(false);
    expect(buttonsStack(widths, 6, 535)).toBe(true);
    expect(buttonsStack(widths.slice(0, 2), 6, 360)).toBe(false);
    expect(buttonsStack(widths.slice(0, 2), 6, 359)).toBe(true);
  });
});

describe("adding while the samples are open", () => {
  it("says the person's library and offers Show, not Undo", () => {
    expect(addedToYourLibrary(1)).toBe("Added 1 item to your library");
    expect(addedToYourLibrary(3)).toBe("Added 3 items to your library");
    const report = (added: string[]) => ({
      added: added as ItemID[],
      duplicates: [],
      failed: [],
      activityIds: ["a1" as ActivityID],
    });
    expect(addedToasts(report(["i1", "i2"]), report(["i3"]), null, true)).toEqual({
      title: "Added 3 items to your library",
      show: ["i1", "i2", "i3"],
    });
    expect(addedToasts(report(["i1"]), null, null)).toEqual({
      title: "Added 1 item",
      activityIds: ["a1"],
    });
  });
});

describe("the palette's sample library command", () => {
  const actions = (samples: "open" | "closed" | null) => {
    const ran: string[] = [];
    const commands = shellCommands({
      mode: () => "library",
      setMode: none,
      showView: none,
      setSize: none,
      add: none,
      undo: none,
      canUndo: () => false,
      focusSearch: none,
      selectAll: none,
      openFocused: none,
      hasFocused: () => false,
      rediscover: () => {},
      inRediscover: () => false,
      samples: () => samples,
      toggleSamples: () => ran.push("toggle"),
    });
    return { command: commands.find((c) => c.id === "library.sample"), ran };
  };
  it("reads Try while the person's library shows and Leave while the samples do", () => {
    const closed = actions("closed");
    expect(closed.command?.label).toBe("Try the Sample Library");
    expect(closed.command?.available?.()).toBe(true);
    closed.command?.run();
    expect(closed.ran).toEqual(["toggle"]);
    expect(actions("open").command?.label).toBe("Leave the Sample Library");
    expect(actions(null).command?.available?.()).toBe(false);
  });
});
