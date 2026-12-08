// A stand-in for the Mac app's host commands (opening an address, copying, "Show in Finder"):
// each call is recorded, and can be refused or held, so the stories and the interaction tests
// see what the interface asks the host for without a browser, a clipboard or Finder.
import type { HostPreferences, HostServices } from "@squurl/app";
import { memoryPreferences } from "@squurl/app/sample";

type Command = "openExternal" | "copyText" | "reveal" | "revealLibrary" | "revealApp";

declare global {
  interface Window {
    /** Set before the page loads (an init script) to give a story the fake host. */
    __useFakeHost?: boolean;
    /**
     * Starting values for a story's preferences, as the host keeps them (JSON text): set before
     * the page loads (an init script), e.g. `{ "grid.cardSize": '"large"' }`.
     */
    __storyPreferences?: Record<string, string>;
    __hostMock?: {
      calls: [Command, string][];
      /** A command whose calls are refused. */
      refuse: Command | null;
      /** A command whose calls wait until `release()`. */
      hold: Command | null;
      release(): void;
    };
  }
}

/** `base` with the host commands, recorded in `window.__hostMock`. */
export function withFakeHost(base: HostServices): HostServices {
  const held: (() => void)[] = [];
  const mock: NonNullable<Window["__hostMock"]> = {
    calls: [],
    refuse: null,
    hold: null,
    release() {
      mock.hold = null;
      for (const go of held.splice(0)) go();
    },
  };
  window.__hostMock = mock;
  const run = (command: Command, value: string): Promise<void> => {
    mock.calls.push([command, value]);
    const go = () =>
      mock.refuse === command ? Promise.reject(new Error("refused")) : Promise.resolve();
    if (mock.hold !== command) return go();
    return new Promise((done, fail) => held.push(() => void go().then(done, fail)));
  };
  return {
    ...base,
    openExternal: (url) => run("openExternal", url),
    copyText: (text) => run("copyText", text),
    reveal: (id) => run("reveal", id),
    revealLibrary: () => run("revealLibrary", ""),
    revealApp: () => run("revealApp", ""),
  };
}

/**
 * A story's preferences: in memory only and empty at the start of every story, so no picture and
 * no test depends on an earlier one, unless the story (`start`) or the test
 * (`window.__storyPreferences`) hands in starting values.
 */
export function storyPreferences(start: Readonly<Record<string, string>> = {}): HostPreferences {
  return memoryPreferences({ ...start, ...window.__storyPreferences });
}

/**
 * The story's host: with the fake commands when the story or the test asks for them, and its
 * preferences in memory (`storyPreferences`).
 */
export function storyHost(
  base: HostServices,
  fake = false,
  preferences: Readonly<Record<string, string>> = {},
): HostServices {
  const host = fake || window.__useFakeHost === true ? withFakeHost(base) : base;
  return { ...host, preferences: storyPreferences(preferences) };
}
