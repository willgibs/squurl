import { describe, expect, it, vi } from "vitest";
import { type ShellCommandActions, shellCommands } from "./builtins.ts";
import { paletteCommands } from "./registry.ts";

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
    focusSearch: vi.fn(),
    selectAll: vi.fn(),
    openFocused: vi.fn(),
    hasFocused: () => false,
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

  it("goes to no Boards and shows no Rediscover: neither is in 1.0", () => {
    const all = shellCommands(actions());
    expect(all.map((c) => c.id)).not.toContain("mode.boards");
    expect(all.filter((c) => /boards|rediscover/i.test(c.label))).toEqual([]);
  });

  it("runs the action it names", () => {
    const a = actions();
    for (const c of shellCommands(a)) c.run();
    expect(a.setMode).toHaveBeenCalledWith("collections");
    expect(a.showView).toHaveBeenCalledWith("trash");
    expect(a.setSize).toHaveBeenCalledWith("large");
    expect(a.add).toHaveBeenCalledOnce();
    expect(a.undo).toHaveBeenCalledOnce();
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
