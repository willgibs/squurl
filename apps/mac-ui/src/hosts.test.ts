import type { SquurlBridge } from "@squurl/core-client";
import { expect, test, vi } from "vitest";
import { macHost, macIntake, macSettings, sampleRequested } from "./hosts.ts";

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

test("opening, copying and Show in Finder are shell commands that reject when refused", async () => {
  const { bridge, seen } = fakeBridge(async (command, payload) => {
    if (payload.includes("refuse")) throw Object.assign(new Error("no"), { code: "bad_request" });
    return command === "shell.reveal" ? '{"shown":true}' : '{"ok":true}';
  });
  const host = macHost(bridge);
  await host.openExternal?.("https://example.com/a");
  await host.copyText?.("hello");
  await host.reveal?.("itm_1" as Parameters<NonNullable<typeof host.reveal>>[0]);
  expect(seen).toEqual([
    ["shell.openExternal", '{"url":"https://example.com/a"}'],
    ["shell.copyText", '{"text":"hello"}'],
    ["shell.reveal", '{"itemId":"itm_1"}'],
  ]);
  await expect(host.openExternal?.("https://refuse.example")).rejects.toThrow();
  await expect(host.copyText?.("refuse")).rejects.toThrow();
});
