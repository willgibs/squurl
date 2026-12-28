import type { ItemID } from "@squurl/api/types";
import { sampleHost } from "@squurl/app/sample";
import type { SquurlBridge } from "@squurl/core-client";
import { createMockCore } from "@squurl/core-mock";
import { expect, test, vi } from "vitest";
import { daysLeft } from "../../../packages/app/src/shell/messages.ts";
import { ThisThread } from "../../../packages/core-mock/src/sample/thisThread.ts";
import { conditionsFilter } from "../../../packages/data/src/conditions.ts";
import {
  applyStoredLooks,
  boot,
  browserAppearance,
  loadPreferences,
  macAnyApp,
  macHost,
  macIntake,
  macMenuBar,
  macPreferences,
  macSettings,
  macShowItem,
  macUpdates,
  readUpdateState,
  sampleRequested,
} from "./hosts.ts";
import { sampleSession } from "./samples.ts";

function fakeBridge(reply: (command: string, payload: string) => Promise<string>) {
  const listeners = new Map<string, Set<(p: string) => void>>();
  const seen: [string, string][] = [];
  const bridge: SquurlBridge = {
    version: 1,
    request: (command, payload = "{}") => {
      seen.push([command, payload]);
      return reply(command, payload);
    },
    subscribe: (event, listener) => {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
      return () => set.delete(listener);
    },
  };
  const emit = (event: string, payload: string) => {
    for (const l of listeners.get(event) ?? []) l(payload);
  };
  return { bridge, emit, listeners, seen };
}

test("the sample library only with the explicit switch", async () => {
  const info = (sampleLibrary: unknown) =>
    fakeBridge(async () => JSON.stringify({ frameRateOverride: "applied", sampleLibrary })).bridge;
  expect(await sampleRequested(info(true))).toBe(true);
  expect(await sampleRequested(info(false))).toBe(false);
  expect(await sampleRequested(info(undefined))).toBe(false);
  const failing = fakeBridge(async () => {
    throw Object.assign(new Error("x"), { code: "failed" });
  }).bridge;
  expect(await sampleRequested(failing)).toBe(false);
});

test("intake asks the shell for paths and releases a pasted temporary file", async () => {
  const { bridge, seen } = fakeBridge(async (command) => {
    if (command === "shell.pasteFiles") {
      return JSON.stringify({ paths: ["/tmp/x/Pasted image.png"], release: "tok-1" });
    }
    return JSON.stringify({ paths: [], release: null });
  });
  const intake = macIntake(bridge);
  const pasted = await intake.paste();
  expect(pasted.paths).toEqual(["/tmp/x/Pasted image.png"]);
  pasted.done?.();
  const dropped = await intake.drop();
  expect(dropped.paths).toEqual([]);
  dropped.done?.();
  await vi.waitFor(() =>
    expect(seen).toContainEqual(["shell.releasePasted", JSON.stringify({ release: "tok-1" })]),
  );
  expect(seen.filter(([c]) => c === "shell.releasePasted")).toHaveLength(1);
});

test("a drop passes on the address beside a picture and the addresses alone", async () => {
  const answers = [
    {
      paths: ["/tmp/k/Pasted image.png"],
      release: "tok-2",
      source: { url: "https://e.com/p", title: "P" },
      links: [],
    },
    { paths: [], release: null, source: null, links: [{ url: "https://e.com/a", title: "A" }] },
  ];
  const { bridge, seen } = fakeBridge(async (command) =>
    command === "shell.takeDrop" ? JSON.stringify(answers.shift()) : "null",
  );
  const intake = macIntake(bridge);
  const picture = await intake.drop();
  expect(picture.source).toEqual({ url: "https://e.com/p", title: "P" });
  expect(picture.links).toBeUndefined();
  picture.done?.();
  const links = await intake.drop();
  expect(links.source).toBeUndefined();
  expect(links.links).toEqual([{ url: "https://e.com/a", title: "A" }]);
  await vi.waitFor(() =>
    expect(seen).toContainEqual(["shell.releasePasted", JSON.stringify({ release: "tok-2" })]),
  );
});

test("a drop passes on how many promised files never arrived, only when some did not", async () => {
  const answers = [
    { paths: ["/tmp/k/a.png"], release: null, missing: 2 },
    { paths: ["/tmp/k/b.png"], release: null },
    { paths: [], release: null, missing: 0 },
  ];
  const { bridge } = fakeBridge(async (command) =>
    command === "shell.takeDrop" ? JSON.stringify(answers.shift()) : "null",
  );
  const intake = macIntake(bridge);
  const short = await intake.drop();
  expect(short.missing).toBe(2);
  expect(short.paths).toEqual(["/tmp/k/a.png"]);
  expect("missing" in (await intake.drop())).toBe(false);
  expect("missing" in (await intake.drop())).toBe(false);
});

test("every way in passes on which files the shell says are not taken, only when there are some", async () => {
  const answer = { paths: ["/a/b.pdf", "/a/c.zip"], release: null, unsupported: ["/a/c.zip"] };
  const { bridge } = fakeBridge(async () => JSON.stringify(answer));
  const intake = macIntake(bridge);
  for (const ask of [intake.drop, intake.paste, intake.choose, intake.opened])
    expect((await ask?.())?.unsupported).toEqual(["/a/c.zip"]);
  const { bridge: other } = fakeBridge(async () =>
    JSON.stringify({ paths: ["/a/b.pdf"], release: null }),
  );
  expect("unsupported" in (await macIntake(other).drop())).toBe(false);
});

test("opened files are taken with shell.takeOpened when shell.filesOpened is heard", async () => {
  const { bridge, emit, listeners, seen } = fakeBridge(async (command) =>
    JSON.stringify(
      command === "shell.takeOpened"
        ? { paths: ["/tmp/opened.png"], release: null }
        : { paths: [], release: null },
    ),
  );
  const intake = macIntake(bridge);
  const heard = vi.fn();
  const off = intake.onOpened?.(heard);
  emit("shell.filesOpened", "null");
  expect(heard).toHaveBeenCalledTimes(1);
  const opened = await intake.opened?.();
  expect(opened?.paths).toEqual(["/tmp/opened.png"]);
  opened?.done?.();
  expect(seen.map(([c]) => c)).toEqual(["shell.takeOpened"]);
  off?.();
  expect(listeners.get("shell.filesOpened")?.size ?? 0).toBe(0);
});

test("the app menu's Settings… opens Settings through the controls the interface hands over", () => {
  const { bridge, emit, listeners } = fakeBridge(async () => "{}");
  const controls = { open: vi.fn(), close: vi.fn(), toggle: vi.fn(), isOpen: () => true };
  const disconnect = macSettings(bridge)(controls);
  emit("shell.settings", "null");
  // Opens, never toggles: choosing Settings… while Settings is open leaves it open.
  expect(controls.open).toHaveBeenCalledTimes(1);
  expect(controls.toggle).not.toHaveBeenCalled();
  disconnect();
  expect(listeners.get("shell.settings")?.size ?? 0).toBe(0);
  emit("shell.settings", "null");
  expect(controls.open).toHaveBeenCalledTimes(1);
});

test("Show in Squurl's event hands the page an item id, and nothing else", () => {
  const { bridge, emit, listeners } = fakeBridge(async () => "{}");
  const heard = vi.fn();
  const off = macShowItem(bridge)(heard);
  emit("shell.showItem", '{"id":"itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"}');
  for (const odd of ['{"id":"../x"}', '{"id":7}', "null", "not json", '{"id":"itm_01jd"}']) {
    emit("shell.showItem", odd);
  }
  expect(heard.mock.calls).toEqual([["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", false]]);
  expect(macHost(bridge).onShowItem).toBeDefined();
  off();
  expect(listeners.get("shell.showItem")?.size ?? 0).toBe(0);
  // The panel over another app asks for it to be opened.
  macShowItem(bridge)(heard);
  emit("shell.showItem", '{"id":"itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E","open":true}');
  expect(heard).toHaveBeenLastCalledWith("itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", true);
});

test("opening, copying and Show in Finder are shell commands that reject when refused", async () => {
  const { bridge, seen } = fakeBridge(async (command, payload) => {
    if (payload.includes("refuse")) throw Object.assign(new Error("no"), { code: "bad_request" });
    return command === "shell.reveal" ? '{"shown":true}' : '{"ok":true}';
  });
  const host = macHost(bridge);
  await host.openExternal?.("https://example.com/a");
  await host.copyText?.("hello");
  await host.reveal?.("itm_1" as Parameters<NonNullable<typeof host.reveal>>[0]);
  await host.revealLibrary?.();
  await host.revealApp?.();
  expect(seen).toEqual([
    ["shell.openExternal", '{"url":"https://example.com/a"}'],
    ["shell.copyText", '{"text":"hello"}'],
    ["shell.reveal", '{"itemId":"itm_1"}'],
    ["shell.revealLibrary", "{}"],
    ["shell.revealApp", "{}"],
  ]);
  await expect(host.openExternal?.("https://refuse.example")).rejects.toThrow();
  await expect(host.copyText?.("refuse")).rejects.toThrow();
});

test("the card menu's file commands name items by id, never a path", async () => {
  const { bridge, seen } = fakeBridge(async (c) =>
    c === "shell.defaultApp" ? '{"name":"Preview"}' : "{}",
  );
  const host = macHost(bridge);
  const a = "itm_1" as Parameters<NonNullable<typeof host.openFile>>[0];
  await host.copyPicture?.([a, a]);
  await host.keepInSight?.([a]);
  await host.openFile?.(a);
  expect(await host.defaultApp?.(a)).toBe("Preview");
  await host.revealItems?.([a]);
  await host.share?.({ items: [a], urls: ["https://example.com/"] }, { x: 3, y: 4 });
  expect(seen.map(([c, p]) => `${c} ${p}`)).toEqual([
    'shell.copyPicture {"itemIds":["itm_1","itm_1"]}',
    'shell.keepInSight {"itemIds":["itm_1"]}',
    'shell.openFile {"itemId":"itm_1"}',
    'shell.defaultApp {"itemId":"itm_1"}',
    'shell.reveal {"itemIds":["itm_1"]}',
    'shell.share {"items":[{"id":"itm_1","variant":"original"}],"urls":["https://example.com/"],"x":3,"y":4}',
  ]);
});

test("a file that is not opened from Squurl has no app", async () => {
  let answer = '{"name":null,"opens":false}';
  const { bridge } = fakeBridge(async () => answer);
  const host = macHost(bridge);
  const a = "itm_1" as Parameters<NonNullable<typeof host.openFile>>[0];
  expect(await host.defaultApp?.(a)).toBe(false);
  answer = '{"name":null,"opens":true}';
  expect(await host.defaultApp?.(a)).toBeNull();
});

test("choosing a folder and showing a watched one are shell commands; the page names an id", async () => {
  let answer = '{"path":"/Users/you/Shots"}';
  const { bridge, seen } = fakeBridge(async (command) =>
    command === "shell.chooseFolder" ? answer : '{"shown":true}',
  );
  const host = macHost(bridge);
  expect(await host.chooseFolder?.()).toBe("/Users/you/Shots");
  answer = '{"path":null}';
  expect(await host.chooseFolder?.()).toBeNull();
  await host.revealFolder?.("wf_1");
  expect(seen).toEqual([
    ["shell.chooseFolder", "{}"],
    ["shell.chooseFolder", "{}"],
    ["shell.revealFolder", '{"id":"wf_1"}'],
  ]);
  const { host: sample } = sampleHost(createMockCore({ items: 0 }));
  expect(sample.chooseFolder).toBeUndefined();
  expect(sample.revealFolder).toBeUndefined();
});

test("a library that Finder gave the app is taken when the shell says there is one", async () => {
  const { bridge, seen, emit, listeners } = fakeBridge(
    async () => '{"path":"/Volumes/T7/Main.squurllibrary"}',
  );
  const host = macHost(bridge);
  const heard = vi.fn();
  const off = host.onLibraryGiven?.(heard);
  emit("shell.libraryGiven", "null");
  expect(heard).toHaveBeenCalledOnce();
  expect(await host.givenLibrary?.()).toBe("/Volumes/T7/Main.squurllibrary");
  expect(seen).toEqual([["shell.takeLibrary", "{}"]]);
  off?.();
  expect(listeners.get("shell.libraryGiven")?.size ?? 0).toBe(0);
});

test("choosing a library is a panel of its own, and a cancel is null", async () => {
  let answer = '{"path":"/Volumes/T7/Main.squurllibrary"}';
  const { bridge, seen } = fakeBridge(async () => answer);
  const host = macHost(bridge);
  expect(await host.chooseLibrary?.()).toBe("/Volumes/T7/Main.squurllibrary");
  answer = '{"path":null}';
  expect(await host.chooseLibrary?.()).toBeNull();
  expect(seen).toEqual([
    ["shell.chooseLibrary", "{}"],
    ["shell.chooseLibrary", "{}"],
  ]);
  const { host: sample } = sampleHost(createMockCore({ items: 0 }));
  expect(sample.chooseLibrary).toBeUndefined();
});

test("Pick a color on screen… is the existing shell.sampleColor: a cancel is null", async () => {
  let answer = '{"cancelled":false,"r":0.94,"g":0.35,"b":0.16,"a":1,"hex":"#f05a28"}';
  const { bridge, seen } = fakeBridge(async () => answer);
  const host = macHost(bridge);
  expect(await host.sampleColor?.()).toBe(0xf05a28);
  answer = '{"cancelled":true}';
  expect(await host.sampleColor?.()).toBeNull();
  answer = '{"cancelled":false,"hex":"red"}';
  expect(await host.sampleColor?.()).toBeNull();
  for (const hex of ["#f05a2", "#f05a28ff", "f05a28", "#f05a28\n", "#\uff46\uff10\uff15a28"]) {
    answer = JSON.stringify({ cancelled: false, hex });
    expect(await host.sampleColor?.(), hex).toBeNull();
  }
  answer = '{"cancelled":false,"hex":7}';
  expect(await host.sampleColor?.()).toBeNull();
  expect(seen).toHaveLength(9);
  expect(new Set(seen.map((s) => s.join(" ")))).toEqual(new Set(["shell.sampleColor {}"]));
  const { host: sample } = sampleHost(createMockCore({ items: 0 }));
  expect(sample.sampleColor).toBeUndefined();
});

test("why the library did not open, and Try again, are shell commands", async () => {
  const answers: Record<string, string> = {
    "shell.libraryFailure": '{"reason":"linked-folder","folder":"snapshots"}',
    "shell.relaunch": '{"relaunching":true}',
  };
  const { bridge, seen } = fakeBridge(async (command) => answers[command] ?? "{}");
  const host = macHost(bridge);
  expect(await host.libraryFailure?.()).toEqual({ reason: "linked-folder", folder: "snapshots" });
  await host.relaunch?.();
  answers["shell.libraryFailure"] = "{}";
  expect(await host.libraryFailure?.()).toBeUndefined();
  expect(seen).toEqual([
    ["shell.libraryFailure", "{}"],
    ["shell.relaunch", "{}"],
    ["shell.libraryFailure", "{}"],
  ]);
});

test("what was left out as the library opened, and that it was told, are shell commands", async () => {
  const answers: Record<string, string> = { "shell.libraryMended": '{"leftOut":true}' };
  const { bridge, seen } = fakeBridge(async (command) => answers[command] ?? "{}");
  const host = macHost(bridge);
  expect(await host.libraryMended?.()).toBe(true);
  await host.libraryMendedTold?.(true);
  answers["shell.libraryMended"] = '{"leftOut":false}';
  expect(await host.libraryMended?.()).toBe(false);
  expect(seen).toEqual([
    ["shell.libraryMended", "{}"],
    ["shell.libraryMendedTold", '{"show":true}'],
    ["shell.libraryMended", "{}"],
  ]);
});

test("in a browser the page can tell there is no Finder: the sample host offers neither", () => {
  const { host } = sampleHost(createMockCore({ items: 0 }));
  expect(host.revealLibrary).toBeUndefined();
  expect(host.revealApp).toBeUndefined();
});

test("showing the library folder or the app rejects when the shell refuses", async () => {
  const { bridge } = fakeBridge(async () => {
    throw Object.assign(new Error("no"), { code: "unavailable" });
  });
  const host = macHost(bridge);
  await expect(host.revealLibrary?.()).rejects.toThrow();
  await expect(host.revealApp?.()).rejects.toThrow();
});

test("preferences: read from the shell before the first render, each change sent to it", async () => {
  const { bridge, seen } = fakeBridge(async (command) => {
    if (command === "shell.loadPreferences") {
      return JSON.stringify({ values: { "grid.cardSize": '"large"' } });
    }
    throw new Error("bad_request");
  });
  expect(await loadPreferences(bridge)).toEqual({ "grid.cardSize": '"large"' });
  const preferences = macPreferences(bridge, { a: "1" });
  expect(preferences.initial).toEqual({ a: "1" });
  // A change the shell refuses is not remembered, and nothing throws or rejects.
  expect(() => preferences.set("grid.cardSize", '"small"')).not.toThrow();
  preferences.set("a", null);
  await new Promise((done) => setTimeout(done, 0));
  expect(seen.slice(1)).toEqual([
    ["shell.setPreference", '{"key":"grid.cardSize","value":"\\"small\\""}'],
    ["shell.setPreference", '{"key":"a","value":null}'],
  ]);
});

test("preferences: none when the shell refuses or answers oddly; a gone bridge never throws", async () => {
  const refused = fakeBridge(() => Promise.reject(new Error("unknown_command")));
  expect(await loadPreferences(refused.bridge)).toEqual({});
  for (const answer of ["[]", "null", "{}", '{"values":"x"}', "not json"]) {
    expect(await loadPreferences(fakeBridge(async () => answer).bridge)).toEqual({});
  }
  const gone = fakeBridge(() => {
    throw new Error("gone");
  });
  expect(() => macPreferences(gone.bridge, {}).set("a", "1")).not.toThrow();
});

test("boot: the stored preferences are there when it resolves, none when the shell refuses", async () => {
  const stored = { "grid.cardSize": '"large"' };
  for (const [load, want] of [
    [async () => JSON.stringify({ values: stored }), stored],
    [() => Promise.reject(new Error("unknown_command")), {}],
    [() => Promise.resolve("not json"), {}],
  ] as const) {
    const { bridge, seen } = fakeBridge((command) => {
      if (command === "shell.info") return Promise.resolve('{"sampleLibrary":false}');
      return command === "shell.loadPreferences" ? load() : Promise.reject(new Error("no"));
    });
    vi.stubGlobal("window", { squurlBridge: bridge });
    const { host } = await boot();
    expect(host.preferences?.initial).toEqual(want);
    expect(typeof host.revealLibrary).toBe("function");
    expect(typeof host.revealApp).toBe("function");
    // And the stored appearance (none here: the system's) before the first render.
    expect(seen).toEqual([
      ["shell.info", "{}"],
      ["shell.loadPreferences", "{}"],
      ["shell.setAppearance", '{"appearance":"system"}'],
      ["shell.setTextSize", '{"percent":100}'],
    ]);
  }
  vi.unstubAllGlobals();
});

test("boot: the stored appearance goes to the shell at start; one this build does not know is the system's", async () => {
  for (const [stored, want] of [
    ['"dark"', "dark"],
    ['"light"', "light"],
    ['"sepia"', "system"],
    ["dark", "system"],
  ] as const) {
    const { bridge, seen } = fakeBridge(async (command) => {
      if (command === "shell.info") return '{"sampleLibrary":false}';
      if (command === "shell.loadPreferences") {
        return JSON.stringify({ values: { "window.appearance": stored } });
      }
      if (command === "shell.setAppearance") throw new Error("bad_request");
      return "{}";
    });
    vi.stubGlobal("window", { squurlBridge: bridge });
    const { host } = await boot();
    const asked = seen.filter(([command]) => command === "shell.setAppearance");
    expect(asked).toEqual([["shell.setAppearance", JSON.stringify({ appearance: want })]]);
    // Read, never written: a newer build's value stays until the person chooses again.
    expect(host.preferences?.initial["window.appearance"]).toBe(stored);
    expect(seen.some(([command]) => command === "shell.setPreference")).toBe(false);
  }
  vi.unstubAllGlobals();
});

test("boot: the stored text size goes to the shell at start; one this build does not know is 100", async () => {
  for (const [stored, want] of [
    ["150", 150],
    ["175", 100],
    ['"150"', 100],
  ] as const) {
    const { bridge, seen } = fakeBridge(async (command) => {
      if (command === "shell.info") return '{"sampleLibrary":false}';
      if (command !== "shell.loadPreferences") return "{}";
      return JSON.stringify({ values: { "window.textSize": stored } });
    });
    vi.stubGlobal("window", { squurlBridge: bridge });
    await boot();
    expect(seen.filter(([command]) => command === "shell.setTextSize")).toEqual([
      ["shell.setTextSize", JSON.stringify({ percent: want })],
    ]);
  }
  vi.unstubAllGlobals();
});

test("the appearance at start: a host without it, or one that throws, changes nothing", () => {
  const base = macHost(fakeBridge(async () => "{}").bridge);
  const { setAppearance: _, ...without } = base;
  expect(() => applyStoredLooks(without)).not.toThrow();
  const throwing = () => {
    throw new Error("gone");
  };
  expect(() => applyStoredLooks({ ...base, setAppearance: throwing })).not.toThrow();
});

test("in a browser the appearance is the root's data-scheme, none for System", async () => {
  const root = { dataset: {} as DOMStringMap } as HTMLElement;
  const set = browserAppearance(root);
  await set("dark");
  expect(root.dataset.scheme).toBe("dark");
  await set("light");
  expect(root.dataset.scheme).toBe("light");
  await set("system");
  expect("scheme" in root.dataset).toBe(false);
});

test("in the Mac app the appearance is the shell's, and the page sets no scheme", async () => {
  const { bridge, seen } = fakeBridge(async () => "{}");
  await macHost(bridge).setAppearance?.("dark");
  expect(seen).toEqual([["shell.setAppearance", '{"appearance":"dark"}']]);
  const refused = fakeBridge(() => Promise.reject(new Error("bad_request")));
  await expect(macHost(refused.bridge).setAppearance?.("light")).rejects.toThrow();
});

test("Check for Updates… opens Settings at General; Settings… on the page open last", () => {
  const { bridge, emit } = fakeBridge(async () => "{}");
  const controls = { open: vi.fn(), close: vi.fn(), toggle: vi.fn(), isOpen: () => false };
  macSettings(bridge)(controls);
  emit("shell.settings", JSON.stringify({ page: "general" }));
  emit("shell.settings", "null");
  emit("shell.settings", JSON.stringify({ page: "trash" }));
  emit("shell.settings", "not json");
  expect(controls.open.mock.calls).toEqual([["general"], [], [], []]);
});

test("About Squurl opens Settings at About; Help › What's New at About's list of changes", () => {
  const { bridge, emit } = fakeBridge(async () => "{}");
  const openWhatsNew = vi.fn();
  const controls = { open: vi.fn(), close: vi.fn(), toggle: vi.fn(), isOpen: () => false };
  macSettings(bridge)({ ...controls, openWhatsNew });
  emit("shell.settings", JSON.stringify({ page: "about" }));
  emit("shell.settings", JSON.stringify({ page: "whats-new" }));
  expect(controls.open.mock.calls).toEqual([["about"]]);
  expect(openWhatsNew).toHaveBeenCalledTimes(1);
  // A page without the list of changes opens About itself.
  const plain = fakeBridge(async () => "{}");
  const open = vi.fn();
  macSettings(plain.bridge)({ ...controls, open });
  plain.emit("shell.settings", JSON.stringify({ page: "whats-new" }));
  expect(open.mock.calls).toEqual([["about"]]);
});

const READY = {
  phase: "ready",
  reason: null,
  automatic: true,
  current: "0.9",
  available: "1.0",
  lastChecked: "2026-11-13T09:12:00.000Z",
  error: null,
  noteDismissed: false,
  updatedFrom: null,
};

test("the update state is read whole, or not at all", () => {
  expect(readUpdateState(JSON.stringify(READY))).toEqual(READY);
  expect(readUpdateState(JSON.stringify({ ...READY, extra: 1 }))).toEqual(READY);
  for (const bad of [
    { ...READY, phase: "sleeping" },
    { ...READY, reason: "elsewhere" },
    { ...READY, error: "late" },
    { ...READY, automatic: "yes" },
    { ...READY, current: 1 },
    { ...READY, available: undefined },
    { ...READY, noteDismissed: null },
  ]) {
    expect(readUpdateState(JSON.stringify(bad))).toBeNull();
  }
  expect(readUpdateState("nope")).toBeNull();
  expect(readUpdateState("null")).toBeNull();
});

test("updates: each command goes to the shell with its payload", async () => {
  const { bridge, seen } = fakeBridge(async (command) =>
    command === "shell.updateState" ? JSON.stringify(READY) : "{}",
  );
  const updates = macUpdates(bridge);
  expect(await updates.state()).toEqual(READY);
  await updates.check();
  await updates.setAutomatic(false);
  await updates.restart();
  await updates.dismissNote("1.0");
  await updates.acknowledgeUpdated();
  expect(seen).toEqual([
    ["shell.updateState", "{}"],
    ["shell.checkForUpdates", "{}"],
    ["shell.setAutomaticUpdateChecks", '{"on":false}'],
    ["shell.restartToUpdate", "{}"],
    ["shell.dismissUpdateNote", '{"version":"1.0"}'],
    ["shell.acknowledgeUpdated", "{}"],
  ]);
  expect(macHost(bridge).updates).toBeDefined();
});

test("updates: the event hands on each readable state; a refused command rejects", async () => {
  const { bridge, emit, listeners } = fakeBridge(async () => {
    throw new Error("no update is ready to install");
  });
  const updates = macUpdates(bridge);
  const heard = vi.fn();
  const stop = updates.onChange(heard);
  emit("shell.updateChanged", JSON.stringify({ ...READY, phase: "installing" }));
  emit("shell.updateChanged", "{}");
  expect(heard.mock.calls).toEqual([[{ ...READY, phase: "installing" }]]);
  stop();
  expect(listeners.get("shell.updateChanged")?.size ?? 0).toBe(0);
  await expect(updates.restart()).rejects.toThrow("no update is ready");
  await expect(updates.state()).rejects.toThrow();
});

test("Quick Look: the ids go to the shell as originals with the index, and closing sends none", () => {
  const { bridge, seen } = fakeBridge(async () => "{}");
  const host = macHost(bridge);
  host.quickLook?.(["a" as ItemID, "b" as ItemID], 1);
  host.closeQuickLook?.();
  expect(seen).toEqual([
    [
      "shell.quickLook",
      JSON.stringify({
        items: [
          { id: "a", variant: "original" },
          { id: "b", variant: "original" },
        ],
        index: 1,
      }),
    ],
    ["shell.quickLook", JSON.stringify({ items: [] })],
  ]);
});

test("boot: the shell's macOS version is a host fact, once, from the same shell.info", async () => {
  for (const [info, want] of [
    ['{"sampleLibrary":false,"macOS":"26.7"}', "26.7"],
    ['{"sampleLibrary":false}', undefined],
    ['{"sampleLibrary":false,"macOS":7}', undefined],
    ['{"sampleLibrary":false,"macOS":""}', undefined],
  ] as const) {
    const { bridge, seen } = fakeBridge(async (command) => {
      if (command === "shell.info") return info;
      return "{}";
    });
    vi.stubGlobal("window", { squurlBridge: bridge });
    const { host } = await boot();
    expect(host.macOS).toBe(want);
    expect(seen.filter(([command]) => command === "shell.info")).toHaveLength(1);
  }
  vi.unstubAllGlobals();
});

test("licenses: the shell's packages as they are; anything else is a refusal", async () => {
  const pkg = { name: "a", version: "1", license: "MIT", text: "T" };
  for (const [answer, ok] of [
    [JSON.stringify({ packages: [pkg] }), true],
    [JSON.stringify({ packages: [] }), true],
    [JSON.stringify({ packages: [{ ...pkg, text: 7 }] }), false],
    [JSON.stringify({ packages: {} }), false],
    ["not json", false],
  ] as const) {
    const { bridge, seen } = fakeBridge(async () => answer);
    const licenses = macHost(bridge).licenses;
    expect(licenses).toBeDefined();
    if (ok) expect(await licenses?.()).toEqual(JSON.parse(answer).packages);
    else await expect(licenses?.()).rejects.toThrow();
    expect(seen).toEqual([["shell.licenses", "{}"]]);
  }
});

test("the menu bar's channel: a chosen item's command reaches the page; titles and the buttons' place go out", async () => {
  const { bridge, emit, listeners, seen } = fakeBridge(async () => "null");
  const heard = vi.fn();
  const menu = macMenuBar(bridge);
  const off = menu.onMenuCommand(heard);
  emit("shell.menuCommand", '{"command":"rail.toggle"}');
  for (const odd of ['{"command":""}', '{"command":7}', "null", "not json", "{}"]) {
    emit("shell.menuCommand", odd);
  }
  expect(heard.mock.calls).toEqual([["rail.toggle"]]);
  off();
  expect(listeners.get("shell.menuCommand")?.size ?? 0).toBe(0);
  menu.setMenuItems([{ command: "rail.toggle", title: "Show Sidebar", enabled: true }]);
  menu.setMenuItems(
    [{ command: "order.oldest", title: "Oldest First", enabled: true, checked: true }],
    true,
  );
  menu.setWindowButtons(32);
  menu.setWindowButtons(null);
  menu.hideWindowButtons(true);
  menu.presentingBoard(true);
  expect(seen).toEqual([
    [
      "shell.setMenuItems",
      '{"items":[{"command":"rail.toggle","title":"Show Sidebar","enabled":true,"checked":false}],"editing":false}',
    ],
    [
      "shell.setMenuItems",
      '{"items":[{"command":"order.oldest","title":"Oldest First","enabled":true,"checked":true}],"editing":true}',
    ],
    ["shell.setWindowButtons", '{"centerY":32}'],
    ["shell.setWindowButtons", '{"centerY":null}'],
    ["shell.hideWindowButtons", '{"hidden":true}'],
    ["shell.presentingBoard", '{"on":true}'],
  ]);
  const host = macHost(bridge);
  expect(host.onMenuCommand && host.setMenuItems && host.setWindowButtons).toBeDefined();
});

test("a refused menu description or window buttons' place is forgotten, never thrown", async () => {
  const { bridge } = fakeBridge(async () => {
    throw new Error("bad_request");
  });
  const menu = macMenuBar(bridge);
  expect(() => menu.setMenuItems([])).not.toThrow();
  expect(() => menu.setWindowButtons(32)).not.toThrow();
  await Promise.resolve();
});

/** A stand-in for the samples' worker: what it was told, and whether it was ended. */
class FakeWorker {
  static made: FakeWorker[] = [];
  posted: unknown[] = [];
  ended = false;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  constructor() {
    FakeWorker.made.push(this);
  }
  postMessage(m: unknown) {
    this.posted.push(m);
  }
  terminate() {
    this.ended = true;
  }
}

test("the run-time sample library is offered with the real core only; close() ends its worker", async () => {
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("location", { search: "" });
  const shell = (sampleLibrary: boolean) =>
    fakeBridge(async (command) =>
      command === "shell.info" ? JSON.stringify({ sampleLibrary }) : "{}",
    ).bridge;
  vi.stubGlobal("window", { squurlBridge: shell(false) });
  const real = await boot();
  expect(typeof real.host.sampleLibrary).toBe("function");
  vi.stubGlobal("window", { squurlBridge: shell(true) });
  expect((await boot()).host.sampleLibrary).toBeUndefined();
  // `--sample-library`'s worker that does not load refuses the window's requests too.
  const asked = (await boot()).client.call("library.info");
  FakeWorker.made.at(-1)?.onerror?.(new Error("load"));
  await expect(asked).rejects.toThrow();
  vi.stubGlobal("window", { localStorage: undefined });
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  expect((await boot()).host.sampleLibrary).toBeUndefined();

  // Each Try starts a fresh core; Leave ends it.
  FakeWorker.made = [];
  const first = await real.host.sampleLibrary?.();
  const second = await real.host.sampleLibrary?.();
  expect(FakeWorker.made).toHaveLength(2);
  expect(FakeWorker.made[0]?.posted[0]).toEqual({ type: "init" });
  first?.close();
  expect(FakeWorker.made.map((w) => w.ended)).toEqual([true, false]);
  // A save that is no sample gets no generated art among the samples: its colour shows.
  expect(second?.mediaUrl({ id: "a" } as never, "card")).toBeUndefined();

  // A worker that fails refuses what waits and what follows, so the window can say so.
  const asking = second?.client.call("library.info");
  FakeWorker.made[1]?.onerror?.(new Error("load"));
  await expect(asking).rejects.toThrow();
  vi.unstubAllGlobals();
});

/** A sample session whose worker has sent its pictures, as the real worker does at init. */
function pictureSession() {
  const session = sampleSession();
  const worker = FakeWorker.made.at(-1) as FakeWorker;
  const pictures = [["https://samples.example/1", "space-04"]];
  worker.onmessage?.({
    data: { type: "pictures", json: JSON.stringify(pictures) },
  } as MessageEvent);
  return { session, worker };
}

test("a sample's card takes the grid file at Small and Medium, the full one at Large and open", () => {
  vi.stubGlobal("Worker", FakeWorker);
  const { session } = pictureSession();
  const work = { id: "w", sourceUrl: "https://samples.example/1" } as never;
  expect(session.mediaUrl(work, "card", "small")).toBe("./samples/grid/space-04.webp");
  expect(session.mediaUrl(work, "card", "medium")).toBe("./samples/grid/space-04.webp");
  expect(session.mediaUrl(work, "card")).toBe("./samples/grid/space-04.webp");
  expect(session.mediaUrl(work, "card", "large")).toBe("./samples/full/space-04.webp");
  expect(session.mediaUrl(work, "focus", "small")).toBe("./samples/full/space-04.webp");
  expect(session.mediaUrl(work, "play")).toBe("./samples/full/space-04.webp");
  session.close();
  vi.unstubAllGlobals();
});

test("a picture added to the samples shows from its own bytes", async () => {
  vi.stubGlobal("Worker", FakeWorker);
  const { session, worker } = pictureSession();
  const adding = session.client.call("items.add", {
    inputs: [{ kind: "data", base64: btoa("png"), mime: "image/png", filename: "a.png" }],
  } as never);
  const req = JSON.parse((worker.posted.at(-1) as { json: string }).json) as { id: string };
  const outcomes = [{ status: "added", index: 0, id: "new" }];
  worker.onmessage?.({
    data: { type: "res", json: JSON.stringify({ id: req.id, result: { outcomes } }) },
  } as MessageEvent);
  await adding;
  const added = { id: "new", sourceUrl: "https://samples.example/1" } as never;
  expect(session.mediaUrl(added, "card", "large")).toMatch(/^blob:/);
  session.close();
  vi.unstubAllGlobals();
});

test("--sample-library's boot asks for the sample pictures; a browser's keeps the generated set", async () => {
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("location", { search: "?items=40" });
  const bridge = fakeBridge(async (command) =>
    command === "shell.info" ? JSON.stringify({ sampleLibrary: true }) : "{}",
  ).bridge;
  vi.stubGlobal("window", { squurlBridge: bridge });
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  await boot();
  expect(FakeWorker.made.at(-1)?.posted[0]).toEqual({ type: "init" });
  vi.stubGlobal("window", { localStorage: undefined });
  const browser = await boot();
  expect(FakeWorker.made.at(-1)?.posted[0]).toEqual({
    type: "init",
    generated: { items: 40, latency: 0 },
  });
  expect(browser.host.mediaUrl({ id: "a" } as never, "card")).toMatch(/^\.\/sample-art\/\d+\.png$/);
  vi.unstubAllGlobals();
});

test("the samples' days are the person's, in the window beside their library and under --sample-library", async () => {
  vi.stubGlobal("Worker", ThisThread);
  vi.stubGlobal("location", { search: "" });
  const bridge = fakeBridge(async (command) =>
    command === "shell.info" ? JSON.stringify({ sampleLibrary: true }) : "{}",
  ).bridge;
  vi.stubGlobal("window", { squurlBridge: bridge });
  const minute = 60_000;
  for (const open of [async () => sampleSession().client, async () => (await boot()).client]) {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2041, 5, 15, 14) });
    const client = await open();
    const { rows } = await client.call("items.query", { limit: 1 });
    const id = rows[0]?.[0] as ItemID;
    vi.setSystemTime(Date.now() + minute);
    await client.call("items.trash", { ids: [id] });
    await client.call("items.add", { inputs: [{ kind: "note", text: "Added now" }] });
    vi.setSystemTime(Date.now() + minute);
    // In the interface's own words, and by its own search for today.
    const [trashed] = (await client.call("items.get", { ids: [id] })).items;
    expect(daysLeft(trashed?.trashedAt, Date.now())).toBe("30 days left");
    const today = conditionsFilter([{ type: "added", range: "today" }], { now: new Date() });
    const found = await client.call("items.query", { filter: { ...today, text: "Added now" } });
    expect(found.total).toBe(1);
    vi.useRealTimers();
  }
  vi.unstubAllGlobals();
});

test("the shortcut for Squurl from any app is asked of the shell, and given back with null", async () => {
  const state = { keys: null, works: false, suggestion: {}, refused: null };
  const request = vi.fn(async () => JSON.stringify(state));
  const host = macAnyApp({ request } as unknown as SquurlBridge);
  expect(await host.state()).toEqual(state);
  await host.choose({ code: "Space", modifiers: ["control", "shift"] });
  await host.choose(null);
  await host.pause(true);
  expect(request.mock.calls).toEqual([
    ["shell.anyAppShortcut", "{}"],
    ["shell.setAnyAppShortcut", '{"shortcut":{"code":"Space","modifiers":["control","shift"]}}'],
    ["shell.setAnyAppShortcut", '{"shortcut":null}'],
    ["shell.pauseAnyAppShortcut", '{"on":true}'],
  ]);
});
