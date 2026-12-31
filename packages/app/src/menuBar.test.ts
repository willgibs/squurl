import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { MENU_BAR, menuItems, menuStates, menuTitle, openInTitle, viewChecks } from "./menuBar.ts";
import { windowCommands } from "./palette/builtins.ts";
import { shellCommands } from "./palette/shellCommands.ts";

it("names View › Hide Sidebar for both states of the rail, as round 15 gives it", () => {
  expect(menuTitle("rail.toggle")).toBe("Hide Sidebar");
  expect(menuTitle("rail.toggle", false)).toBe("Hide Sidebar");
  expect(menuTitle("rail.toggle", true)).toBe("Show Sidebar");
  expect(() => menuTitle("rail.nope")).toThrow();
});

it("describes every item, an item without a state disabled with its first title", () => {
  const all = menuItems({});
  expect(all.map((i) => i.command)).toEqual(Object.keys(MENU_BAR));
  expect(all.every((i) => !i.enabled && i.checked === undefined)).toBe(true);
  expect(all.find((i) => i.command === "rail.toggle")).toEqual({
    command: "rail.toggle",
    title: "Hide Sidebar",
    enabled: false,
  });
  const turned = menuItems({
    "rail.toggle": { on: true, enabled: true },
    "focus.inspector": { on: true, enabled: true },
    "order.oldest": { checked: true, enabled: true },
    "selection.openFile": { title: openInTitle("Preview"), enabled: false },
  });
  const by = (id: string) => turned.find((i) => i.command === id);
  expect(by("rail.toggle")).toEqual({
    command: "rail.toggle",
    title: "Show Sidebar",
    enabled: true,
  });
  expect(by("focus.inspector")?.title).toBe("Hide Inspector");
  expect(menuTitle("focus.inspector")).toBe("Show Inspector");
  expect(by("order.oldest")).toMatchObject({ title: "Oldest First", checked: true });
  expect(by("selection.openFile")?.title).toBe("Open in Preview");
});

/** Every page id the shell, the palette and its builtins register, from fakes. */
function registered(): Set<string> {
  const no = () => false;
  const none = () => {};
  const shell = shellCommands({
    mode: () => "library",
    setMode: none,
    showView: none,
    setSize: none,
    add: none,
    undo: none,
    canUndo: no,
    redo: none,
    canRedo: no,
    focusSearch: none,
    searchPlace: () => "the library",
    selectAll: none,
    openFocused: none,
    hasFocused: no,
    rediscover: () => {},
    inRediscover: () => false,
    settings: none,
  });
  const window = windowCommands({
    inLibrary: () => true,
    newCollection: none,
    newBoard: none,
    search: { can: no, changed: false, keep: none, keepAsNew: none },
    saveHere: { can: () => false, on: () => false, run: () => undefined },
    selected: () => 0,
    inTrash: no,
    clearSelection: none,
    inHidden: no,
    hide: none,
    setMaker: none,
    trash: none,
    compare: { can: false, start: none },
    inspector: "none",
    toggleInspector: none,
    order: () => "newest",
    alike: no,
    searchOrders: () => [],
    setOrder: none,
    kinds: () => [],
    setKinds: none,
    posts: no,
  });
  // The rail's toggle (useRail.ts), Sort (useSort.ts), the sign of a PDF's page (PageSign.tsx), an
  // open board (BoardShow.tsx), another library (OpenAnother.tsx), the palette (palette/index.tsx) and
  // the text size (Shell.tsx, where the host has one) register their own.
  const own = [
    ...["rail.toggle", "inbox.sort", "focus.page", "board.present", "library.openAnother"],
    ...["palette.open", "text.larger", "text.smaller"],
  ];
  return new Set([...shell, ...window].map((c) => c.id).concat(own));
}

it("names a registered command for every item, and the shell's menu has exactly these items", () => {
  const ids = registered();
  for (const id of Object.keys(MENU_BAR)) expect(ids.has(id), id).toBe(true);
  // MainMenu.swift's page items, by the ids it gives them.
  const swift = readFileSync(
    new URL("../../../native/Sources/SquurlShell/Window/MainMenu.swift", import.meta.url),
    "utf8",
  );
  const named = [...swift.matchAll(/(?:page\(\s*|command: )"([A-Za-z_]+\.[A-Za-z_]+)"/g)].map(
    (m) => m[1],
  );
  expect(new Set(named)).toEqual(new Set(Object.keys(MENU_BAR)));
});

const checkedIn = (turns: ReturnType<typeof viewChecks>) =>
  Object.entries(turns)
    .filter(([, t]) => t.checked)
    .map(([id]) => id);

it("checks the View menu's choices as the window's View menu does", () => {
  const checks = viewChecks("oldest", ["gif", "video"], "large", "library", "all");
  expect(checkedIn(checks)).toEqual([
    "order.oldest",
    "kinds.gif",
    "kinds.video",
    "cards.large",
    "mode.library",
    "view.all",
  ]);
  expect(Object.keys(checks)).toHaveLength(6 + 8 + 3 + 3 + 5);
  expect(viewChecks("alike", [], "small", "library", "all")).toMatchObject({
    "order.alike": { checked: true },
    "kinds.all": { checked: true },
    "cards.small": { checked: true },
  });
  // Under a Color chip the Order holds Closest Color, checked while it is the order.
  const color = viewChecks("nearest_color", [], "medium", "library", "all");
  expect(checkedIn(color).filter((id) => id.startsWith("order."))).toEqual(["order.nearest_color"]);
  expect(viewChecks("newest", [], "medium", "library", "all")["order.nearest_color"]).toEqual({
    checked: false,
  });
});

it("checks in Go the page that shows and the Library's place, and no place elsewhere", () => {
  const go = (mode: string, view: string) =>
    checkedIn(viewChecks("newest", [], "medium", mode, view)).filter(
      (id) => id.startsWith("mode.") || id.startsWith("view."),
    );
  expect(go("library", "all")).toEqual(["mode.library", "view.all"]);
  expect(go("library", "trash")).toEqual(["mode.library", "view.trash"]);
  expect(go("library", "rediscover")).toEqual(["mode.library", "view.rediscover"]);
  expect(go("library", "collection:c1")).toEqual(["mode.library"]);
  expect(go("library", "tag:t1")).toEqual(["mode.library"]);
  expect(go("collections", "all")).toEqual(["mode.collections"]);
  // Find… is not a place.
  expect(viewChecks("newest", [], "medium", "library", "all")["view.search"]).toBeUndefined();
});

it("enables an item exactly when its command can run, never with no library or under a dialog", () => {
  const view = { closed: false, editing: false, turns: {} };
  const can = (id: string) => id !== "history.undo";
  const open = menuStates(view, can, false);
  expect(open["view.trash"]?.enabled).toBe(true);
  expect(open["history.undo"]?.enabled).toBe(false);
  // Under a dialog nothing runs, Hide Sidebar included, in both its titles (as ⌃⌘S does not).
  const dialog = menuStates(view, can, true);
  expect(Object.values(dialog).some((s) => s.enabled)).toBe(false);
  const hidden = menuStates({ ...view, turns: { "rail.toggle": { on: true } } }, can, true);
  expect(hidden["rail.toggle"]).toEqual({ on: true, enabled: false });
  expect(menuItems(hidden).find((i) => i.command === "rail.toggle")).toMatchObject({
    title: "Show Sidebar",
    enabled: false,
  });
  // With no library there is one thing to do: open another.
  const enabled = (states: ReturnType<typeof menuStates>) =>
    Object.keys(states).filter((id) => states[id]?.enabled);
  expect(enabled(menuStates({ ...view, closed: true }, can, false))).toEqual([
    "library.openAnother",
  ]);
  expect(enabled(menuStates({ ...view, closed: true }, can, true))).toEqual([]);
});

it("never dims Go's page for being the one that shows (the palette hides its row, as built)", () => {
  const view = { closed: false, editing: false, turns: {} };
  const library = (id: string) => id !== "mode.library";
  const states = menuStates(view, library, false);
  expect(states["mode.library"]?.enabled).toBe(true);
  expect(states["mode.collections"]?.enabled).toBe(true);
  expect(menuStates(view, library, true)["mode.library"]?.enabled).toBe(false);
  expect(menuStates({ ...view, closed: true }, library, false)["mode.library"]?.enabled).toBe(
    false,
  );
});

it("names the default app in File › Open in, cleaned and short enough for the menu", () => {
  expect(openInTitle(null)).toBe("Open in Default App");
  expect(openInTitle(false)).toBe("Open in Default App");
  expect(openInTitle("")).toBe("Open in Default App");
  expect(openInTitle("\u200B\u202E")).toBe("Open in Default App");
  expect(openInTitle("Pre\u202Eview")).toBe("Open in Preview");
  const long = openInTitle("A".repeat(200));
  expect([...long].length).toBeLessThanOrEqual(80);
  expect(long.startsWith("Open in AAA")).toBe(true);
});

it("never names an app in a title the host would refuse, so one name cannot leave the menu bar stale", () => {
  // MainMenu.setMenuItems refuses the whole list for a title with a control or format character,
  // a separator, a private-use or unassigned one, or over 80 characters as the person sees them.
  const refused = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}\p{Cn}]/u;
  const seen = (t: string) =>
    [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(t)].length;
  const names = [
    "Fancy \u{1F469}\u200D\u{1F4BB} Editor", // a joiner inside an emoji
    "می\u200Cخواهم", // a non-joiner between two Persian letters
    "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F} Maps", // a flag's tag characters
    "Pre\u200Bview",
    "\u0007Bell",
    "Line\u2028Break",
    "Private",
    "\u{1F469}\u200D\u{1F4BB}".repeat(50),
    "Á".repeat(100),
  ];
  for (const name of names) {
    const title = openInTitle(name);
    expect(refused.test(title), JSON.stringify(name)).toBe(false);
    expect(seen(title), JSON.stringify(name)).toBeLessThanOrEqual(80);
    expect(seen(title)).toBeGreaterThan(0);
  }
  expect(openInTitle("Fancy \u{1F469}\u200D\u{1F4BB} Editor")).toBe("Open in Default App");
  // Look-alikes are letters: shown as the system names the app.
  expect(openInTitle("Prеview")).toBe("Open in Prеview");
});
