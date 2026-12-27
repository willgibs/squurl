import type { ActivityID, ItemID, UndoTarget } from "@squurl/api/types";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { shellCommands } from "../palette/shellCommands.ts";
import { addedToasts, addedToYourLibrary } from "./addedWords.ts";
import { whichEmpty } from "./firstLaunch.ts";
import { Start } from "./Start.tsx";
import { EmptyState, NoResults } from "./States.tsx";

const none = () => {};
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(el).replace(/<!-- -->/g, "");
const buttons = (markup: string) =>
  [...markup.matchAll(/<button[^>]*>(?:<svg.*?<\/svg>)?([^<]*)<\/button>/g)].map((m) => m[1]);

describe("the empty library", () => {
  it("shows the start only when nothing is searched or narrowed", () => {
    expect(whichEmpty({ searching: false, kinds: false })).toBe("empty");
    expect(whichEmpty({ searching: true, kinds: false })).toBe("no-results");
    expect(whichEmpty({ searching: true, kinds: true })).toBe("no-results");
    expect(whichEmpty({ searching: false, kinds: true })).toBe("no-kinds");
  });

  it("is Squurl's mark, the words and two ways in, over the samples where they can open", () => {
    const start = (samples: boolean) =>
      html(
        createElement(Start, {
          ways: { onBrowser: none, onAgents: none, onSamples: samples ? none : undefined },
          pictures: null,
          columns: 4,
          size: "medium",
          whole: true,
          saved: false,
          first: true,
          exit: null,
          ref: null,
          places: null,
        }),
      );
    const markup = start(true);
    expect(markup).toContain("Start your library");
    expect(markup).toContain("Drop pictures here, paste one, or choose Add.");
    expect(markup).toContain('class="sq-shell-start-mark"');
    expect(buttons(markup)).toEqual([
      "Save from Your Browser",
      "Connect an Agent App",
      "Try the Sample Library",
    ]);
    expect(buttons(start(false))).toEqual(["Save from Your Browser", "Connect an Agent App"]);
  });

  it("every other view keeps its built empty state, and a search its no-results", () => {
    for (const [view, title] of [
      ["inbox", "The Inbox is empty"],
      ["hidden", "Nothing is hidden"],
      ["trash", "The Trash is empty"],
      ["collection", "This collection is empty"],
      ["tag", "Nothing has this tag"],
    ] as const) {
      const markup = html(createElement(EmptyState, { view }));
      expect(markup).toContain(title);
      expect(markup).not.toContain("Start your library");
      expect(buttons(markup)).toEqual([]);
    }
    const searched = html(createElement(NoResults, { text: "chair", onClear: none }));
    expect(searched).toContain("No results for “chair”");
    expect(searched).not.toContain("Start your library");
  });
});

describe("adding while the samples are open", () => {
  it("says the person's library and offers Show, not Undo", () => {
    expect(addedToYourLibrary(1)).toBe("Added 1 item to your library");
    expect(addedToYourLibrary(3)).toBe("Added 3 items to your library");
    const undo = { kind: "batch", id: "bat_1" } as UndoTarget;
    const report = (added: string[]) => ({
      ids: [],
      added: added as ItemID[],
      duplicates: [],
      failed: [],
      activityIds: ["a1" as ActivityID],
      undo,
    });
    expect(addedToasts(report(["i1", "i2"]), report(["i3"]), null, true)).toEqual({
      title: "Added 3 items to your library",
      show: ["i1", "i2", "i3"],
    });
    expect(addedToasts(report(["i1"]), null, null)).toEqual({
      title: "Added 1 item",
      undo,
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
      redo: () => {},
      canRedo: () => false,
      focusSearch: none,
      searchPlace: () => "the library",
      selectAll: none,
      openFocused: none,
      hasFocused: () => false,
      rediscover: () => {},
      inRediscover: () => false,
      settings: none,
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
