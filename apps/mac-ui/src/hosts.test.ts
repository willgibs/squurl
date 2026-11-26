import type { SquurlBridge } from "@squurl/core-client";
import { expect, test, vi } from "vitest";
import { macIntake, macSettings, sampleRequested } from "./hosts.ts";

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
