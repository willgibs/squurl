// The shortcut for Squurl from any app, in Settings › General: off, on, being pressed, refused, and
// not given by macOS. The host is a stand-in that judges a few shortcuts as the shell does.
import { type AnyAppState, App, type HostAnyApp } from "@squurl/app";
import { memoryPreferences } from "@squurl/app/sample";
import "@squurl/app/styles.css";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyMediaUrl, withFakeHost } from "./fakeHost.ts";

const SIGNS = { control: "⌃", option: "⌥", shift: "⇧", command: "⌘" };

function shell(start: "off" | "on" | "lost"): HostAnyApp & { paused: boolean[] } {
  const suggestion = {
    code: "Space",
    modifiers: ["control", "shift"] as const,
    keys: ["⌃", "⇧", "Space"],
  };
  let state: AnyAppState = {
    keys: start === "off" ? null : suggestion.keys,
    works: start === "on",
    suggestion,
    refused: null,
  };
  const paused: boolean[] = [];
  return {
    paused,
    state: async () => state,
    pause: async (on) => void paused.push(on),
    choose: async (s) => {
      if (!s) {
        state = { ...state, keys: null, works: false };
        return state;
      }
      const has = (m: keyof typeof SIGNS) => s.modifiers.includes(m);
      const alone = has("command") && s.modifiers.length === 1;
      const refused =
        !has("command") && !has("control")
          ? "modifier"
          : alone && s.code === "Space"
            ? "system"
            : alone && s.code === "KeyC"
              ? "apps"
              : null;
      if (refused) return { ...state, refused };
      const signs = (["control", "option", "shift", "command"] as const).filter(has);
      const name = s.code.replace(/^Key|^Digit/, "");
      state = { ...state, keys: [...signs.map((m) => SIGNS[m]), name], works: true };
      return state;
    },
  };
}

declare global {
  interface Window {
    __anyAppShell?: ReturnType<typeof shell>;
  }
}

interface Setup {
  start?: "off" | "on" | "lost";
  /** The shortcut is being pressed, and these keys were. */
  press?: KeyboardEventInit[];
  /** Settings stays closed, over the library. */
  closed?: boolean;
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
async function find<T extends Element>(selector: string, text = ""): Promise<T> {
  for (;;) {
    const all = [...document.querySelectorAll<T>(selector)];
    const one = all.find((el) => el.textContent?.includes(text));
    if (one) return one;
    await frame();
  }
}

function Story({ start = "off", press, closed = false }: Setup): ReactElement {
  const [env] = useState(() => {
    const client = createCoreClient(
      inProcessTransport(new MockLibrary({ items: 24, seed: 5 }).connect()),
    );
    const anyApp = shell(start);
    window.__anyAppShell = anyApp;
    const preferences = memoryPreferences();
    const host = withFakeHost({ mediaUrl: storyMediaUrl, preferences, anyApp });
    return { client, host: { ...host, dragOut: async () => "copy" as const } };
  });
  const [driving, setDriving] = useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: driven once.
  useEffect(() => {
    void (async () => {
      if (closed) return;
      await find(".sq-grid-card");
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: ",", metaKey: true, bubbles: true }),
      );
      await find(".sq-settings-row", "Squurl from any app");
      if (!press) return;
      (await find<HTMLElement>("button", "Choose Shortcut…")).click();
      const recorder = await find<HTMLElement>(".sq-settings-recorder");
      for (const keys of press)
        recorder.dispatchEvent(new KeyboardEvent("keydown", { ...keys, bubbles: true }));
      await frame();
    })().then(() => setDriving(false));
  }, []);
  return (
    <div style={{ display: "contents" }}>
      <App client={env.client} host={env.host} />
      {driving ? <span data-settling="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Any app in Settings",
  component: Story,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof Story>;
type S = StoryObj<typeof Story>;

export const Off: S = { args: {} };
export const On: S = { args: { start: "on" } };
export const Pressing: S = { args: { press: [] } };
export const Refused: S = { args: { press: [{ code: "Space", key: " ", metaKey: true }] } };
export const NotGiven: S = { args: { start: "lost" } };
export const Closed: S = { args: { closed: true }, tags: ["no-snap"] };
