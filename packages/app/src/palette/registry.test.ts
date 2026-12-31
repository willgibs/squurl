import { matchByName } from "@squurl/data";
import { describe, expect, it, vi } from "vitest";
import { type WindowCommandActions, windowCommands } from "./builtins.ts";
import { paletteCommands } from "./registry.ts";
import { type ShellCommandActions, shellCommands } from "./shellCommands.ts";

describe("paletteCommands", () => {
  it("lists available commands in order and removes only its own registration", () => {
    const run = vi.fn();
    const offA = paletteCommands.register({ id: "t.a", label: "A", order: 2, run });
    const offB = paletteCommands.register({ id: "t.b", label: "B", order: 1, run });
    const offHidden = paletteCommands.register({
      id: "t.c",
      label: "C",
      available: () => false,
      run,
    });
    expect(paletteCommands.list().map((c) => c.id)).toEqual(["t.b", "t.a"]);
    // A later registration with the same id replaces it; the old remover leaves it alone.
    const offA2 = paletteCommands.register({ id: "t.a", label: "A2", order: 0, run });
    offA();
    expect(paletteCommands.list().map((c) => c.label)).toEqual(["A2", "B"]);
    offA2();
    offB();
    offHidden();
    expect(paletteCommands.list()).toEqual([]);
  });

  it("says in the log that there is no such command, and nothing of one that cannot run now", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const run = vi.fn();
    const off = paletteCommands.register({ id: "t.a", label: "A", available: () => false, run });
    expect([paletteCommands.has("t.a"), paletteCommands.run("t.a")]).toEqual([true, false]);
    expect(log).not.toHaveBeenCalled();
    off();
    expect([paletteCommands.has("t.a"), paletteCommands.run("t.a")]).toEqual([false, false]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("t.a"));
    expect(run).not.toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("shellCommands", () => {
  const actions = (over: Partial<ShellCommandActions> = {}): ShellCommandActions => ({
    mode: () => "library",
    setMode: vi.fn(),
    showView: vi.fn(),
    setSize: vi.fn(),
    add: vi.fn(),
    undo: vi.fn(),
    canUndo: () => false,
    redo: vi.fn(),
    canRedo: () => false,
    focusSearch: vi.fn(),
    searchPlace: () => "the library",
    selectAll: vi.fn(),
    openFocused: vi.fn(),
    hasFocused: () => false,
    rediscover: () => {},
    inRediscover: () => false,
    settings: vi.fn(),
    ...over,
  });
  const available = (a: ShellCommandActions) =>
    shellCommands(a)
      .filter((c) => c.available?.() ?? true)
      .map((c) => c.id);

  it("offers only what can be done now", () => {
    const now = available(actions());
    expect(now).not.toContain("history.undo");
    expect(now).not.toContain("item.openFocused");
    expect(now).not.toContain("mode.library");
    expect(now).toContain("mode.collections");
    const later = available(actions({ canUndo: () => true, hasFocused: () => true }));
    expect(later).toContain("history.undo");
    expect(later).toContain("item.openFocused");
    const collections = available(actions({ mode: () => "collections" }));
    expect(collections).toContain("mode.library");
    expect(collections).not.toContain("selection.all");
  });

  it("names the search by where it looks, as its field does", () => {
    const search = (place: string) =>
      shellCommands(actions({ searchPlace: () => place })).find((c) => c.id === "view.search");
    expect(["the library", "the Inbox", "Products"].map((p) => search(p)?.label)).toEqual([
      "Search the Library",
      "Search the Inbox",
      "Search Products",
    ]);
  });

  it("goes to every place by one verb, and finds each by show as well", () => {
    const found = (text: string) =>
      matchByName(shellCommands(actions()), text, (c) => [c.label, ...(c.keywords ?? [])], 8).map(
        (c) => c.label,
      );
    expect(found("go to ")).toEqual([
      "Go to Library",
      "Go to Collections",
      "Go to Boards",
      "Go to All",
      "Go to Inbox",
      "Go to Hidden",
      "Go to Trash",
    ]);
    expect(found("show inbox")).toEqual(["Go to Inbox"]);
    expect(found("show ").filter((label) => label.startsWith("Go to "))).toHaveLength(4);
  });

  it("opens Rediscover, but not while it is open", () => {
    expect(available(actions())).toContain("view.rediscover");
    expect(available(actions({ inRediscover: () => true }))).not.toContain("view.rediscover");
  });

  it("while a board is open: every page can be gone to, and nothing acts on the grid behind it", () => {
    const on = available(actions({ mode: () => null, hasFocused: () => true }));
    // Search is the library's beside the board.
    for (const id of [
      "mode.library",
      "mode.collections",
      "mode.boards",
      "selection.all",
      "view.search",
    ])
      expect(on).toContain(id);
    for (const id of ["item.openFocused", "cards.small", "cards.large"])
      expect(on).not.toContain(id);
  });

  it("runs the action it names", () => {
    const a = actions();
    for (const c of shellCommands(a)) c.run();
    expect(a.setMode).toHaveBeenCalledWith("collections");
    expect(a.showView).toHaveBeenCalledWith("trash");
    expect(a.setSize).toHaveBeenCalledWith("large");
    expect(a.add).toHaveBeenCalledOnce();
    expect(a.undo).toHaveBeenCalledOnce();
    expect(a.redo).toHaveBeenCalledOnce();
  });

  it("runs a command by id only while it is available, as a menu bar item asks", () => {
    const run = vi.fn();
    let available = true;
    const off = paletteCommands.register({
      id: "t.m",
      label: "M",
      available: () => available,
      run,
    });
    expect(paletteCommands.run("t.m")).toBe(true);
    available = false;
    expect(paletteCommands.run("t.m")).toBe(false);
    expect(paletteCommands.run("t.none")).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
    off();
  });
});

describe("windowCommands", () => {
  function actions(over: Partial<WindowCommandActions> = {}): WindowCommandActions {
    return {
      inLibrary: () => true,
      newCollection: vi.fn(),
      newBoard: vi.fn(),
      search: { can: () => true, changed: false, keep: vi.fn(), keepAsNew: vi.fn() },
      saveHere: { can: () => false, on: () => false, run: () => undefined },
      selected: () => 2,
      inTrash: () => false,
      clearSelection: vi.fn(),
      inHidden: () => false,
      hide: vi.fn(),
      setMaker: vi.fn(),
      trash: vi.fn(),
      compare: { can: true, start: vi.fn() },
      reveal: { can: () => true, run: vi.fn() },
      openFile: { can: () => true, run: vi.fn(), app: null },
      inspector: "hidden",
      toggleInspector: vi.fn(),
      order: () => "newest",
      alike: () => false,
      searchOrders: () => [],
      setOrder: vi.fn(),
      kinds: () => ["gif"],
      setKinds: vi.fn(),
      posts: () => false,
      ...over,
    };
  }
  it("names posts only where the library holds one, or while they are chosen", () => {
    const offered = (over: Partial<WindowCommandActions>) =>
      windowCommands(actions(over))
        .find((c) => c.id === "kinds.post")
        ?.available?.();
    expect(offered({})).toBe(false);
    expect(offered({ posts: () => true })).toBe(true);
    expect(offered({ kinds: () => ["post"] })).toBe(true);
  });
  const byId = (a: WindowCommandActions, id: string) => {
    const c = windowCommands(a).find((x) => x.id === id);
    if (!c) throw new Error(id);
    return c;
  };
  const can = (a: WindowCommandActions, id: string) => byId(a, id).available?.() ?? true;

  it("each runs what its built control calls", () => {
    const a = actions();
    for (const c of windowCommands(a)) c.run();
    expect(a.newCollection).toHaveBeenCalledTimes(1);
    expect(a.clearSelection).toHaveBeenCalledTimes(1);
    expect(a.hide).toHaveBeenCalledTimes(1);
    expect(a.trash).toHaveBeenCalledTimes(1);
    expect(a.reveal?.run).toHaveBeenCalledTimes(1);
    expect(a.openFile?.run).toHaveBeenCalledTimes(1);
    expect(a.toggleInspector).toHaveBeenCalledTimes(1);
    expect(vi.mocked(a.setOrder).mock.calls).toEqual([
      ["alike"],
      ["nearest_color"],
      ["best_match"],
      ["newest"],
      ["oldest"],
      ["by_color"],
    ]);
    // All kinds clears them; a kind turns on or off, as the View menu's rows do.
    expect(vi.mocked(a.setKinds).mock.calls.slice(0, 3)).toEqual([[[]], [["gif", "image"]], [[]]]);
  });

  it("is available exactly where its control acts", () => {
    expect(can(actions(), "selection.trash")).toBe(true);
    expect(can(actions({ inTrash: () => true }), "selection.trash")).toBe(false);
    expect(can(actions(), "selection.hide")).toBe(true);
    expect(can(actions({ inTrash: () => true }), "selection.hide")).toBe(false);
    expect(can(actions({ selected: () => 0 }), "selection.hide")).toBe(false);
    expect(can(actions({ selected: () => 0 }), "selection.none")).toBe(false);
    expect(can(actions({ inLibrary: () => false }), "selection.none")).toBe(false);
    expect(can(actions(), "selection.openFile")).toBe(false);
    expect(can(actions({ selected: () => 1 }), "selection.openFile")).toBe(true);
    expect(can(actions({ selected: () => 1, openFile: undefined }), "selection.openFile")).toBe(
      false,
    );
    expect(can(actions({ reveal: { can: () => false, run: vi.fn() } }), "selection.reveal")).toBe(
      false,
    );
    expect(can(actions(), "order.alike")).toBe(false);
    expect(can(actions({ alike: () => true }), "order.alike")).toBe(true);
    expect(can(actions(), "order.nearest_color")).toBe(false);
    expect(can(actions({ searchOrders: () => ["nearest_color"] }), "order.nearest_color")).toBe(
      true,
    );
    expect(
      can(
        actions({ searchOrders: () => ["nearest_color"], inLibrary: () => false }),
        "order.nearest_color",
      ),
    ).toBe(false);
    expect(can(actions({ inLibrary: () => false }), "kinds.image")).toBe(false);
    expect(can(actions({ inspector: "none" }), "focus.inspector")).toBe(false);
    expect(can(actions({ inLibrary: () => false }), "collection.new")).toBe(true);
  });

  it("offers By Color in every view of the library, but not among pictures like one", () => {
    expect(can(actions(), "order.by_color")).toBe(true);
    expect(can(actions({ searchOrders: () => ["best_match"] }), "order.by_color")).toBe(true);
    expect(can(actions({ inLibrary: () => false }), "order.by_color")).toBe(false);
    const alike = actions({ alike: () => true });
    expect(can(alike, "order.by_color")).toBe(false);
    expect(can(alike, "order.oldest")).toBe(true);
  });

  it("offers Best Match while the search brings it", () => {
    expect(can(actions(), "order.best_match")).toBe(false);
    expect(can(actions({ searchOrders: () => ["nearest_color"] }), "order.best_match")).toBe(false);
    const a = actions({ searchOrders: () => ["nearest_color", "best_match"] });
    expect(can(a, "order.best_match")).toBe(true);
    byId(a, "order.best_match").run();
    expect(a.setOrder).toHaveBeenCalledWith("best_match");
  });

  it("lists Closest color with the Order's rows, after Most alike, and sets it", () => {
    const a = actions({ searchOrders: () => ["nearest_color"] });
    const orders = windowCommands(a).filter((c) => c.id.startsWith("order."));
    expect(orders.map((c) => c.label)).toEqual([
      "Order: Most Alike",
      "Order: Closest Color",
      "Order: Best Match",
      "Order: Newest First",
      "Order: Oldest First",
      "Order: By Color",
    ]);
    byId(a, "order.nearest_color").run();
    expect(a.setOrder).toHaveBeenCalledWith("nearest_color");
  });

  it("checks a kind's row while that kind is on, and only the kinds' rows", () => {
    const a = actions({ kinds: () => ["gif", "video"] });
    const checked = windowCommands(a)
      .filter((c) => c.checked?.())
      .map((c) => c.id);
    expect(checked).toEqual(["kinds.gif", "kinds.video"]);
    const stated = windowCommands(a)
      .filter((c) => c.checked)
      .map((c) => c.id);
    expect(stated).toEqual([
      "kinds.image",
      "kinds.gif",
      "kinds.video",
      "kinds.url",
      "kinds.post",
      "kinds.note",
      "kinds.file",
    ]);
    expect(windowCommands(actions({ kinds: () => [] })).some((c) => c.checked?.())).toBe(false);
  });

  it("finds a kind by what a person types, without the colon", () => {
    const found = (text: string) =>
      matchByName(windowCommands(actions()), text, (c) => [c.label, ...(c.keywords ?? [])], 8).map(
        (c) => c.label,
      );
    expect(found("show videos")).toEqual(["Show: Videos"]);
    expect(found("show all kinds")).toEqual(["Show: All Kinds"]);
  });

  it("turns its labels with the state: Hide, the Inspector, the default app", () => {
    expect(byId(actions(), "selection.hide").label).toBe("Hide");
    expect(byId(actions({ inHidden: () => true }), "selection.hide").label).toBe("Unhide");
    expect(byId(actions(), "focus.inspector").label).toBe("Show Inspector");
    expect(byId(actions({ inspector: "shown" }), "focus.inspector").label).toBe("Hide Inspector");
    expect(byId(actions(), "selection.openFile").label).toBe("Open in Default App");
    const named = actions({ openFile: { can: () => true, run: vi.fn(), app: "Pre\u202eview" } });
    expect(byId(named, "selection.openFile").label).toBe("Open in Preview");
  });
});
