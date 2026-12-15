import { describe, expect, it } from "vitest";
import { lastUsed, timeOfDay } from "./AgentsPage.tsx";
import { browserLine, browserName } from "./BrowserPage.tsx";
import { folderName } from "./CapturePage.tsx";

const now = Date.parse("2026-11-30T15:00:00.000Z");
const at = { now, timeZone: "UTC" };
const chrome = { id: "chrome", name: "Google Chrome" };
const seen = "2026-11-30T09:12:00.000Z";

describe("browserLine", () => {
  it("on and connected, with a save today: the time as the Agents page writes it", () => {
    const save = "2026-11-30T14:02:00.000Z";
    expect(
      browserLine({ ...chrome, enabled: true, extensionSeenAt: seen, lastSaveAt: save }, at),
    ).toBe(`Extension connected · last saved today at ${timeOfDay(Date.parse(save), "UTC")}`);
  });

  it("on and connected, with a save on another day: that day, as the Agents page writes it", () => {
    const save = "2026-11-02T16:41:00.000Z";
    const line = browserLine(
      { ...chrome, enabled: true, extensionSeenAt: seen, lastSaveAt: save },
      at,
    );
    expect(line).toBe(`Extension connected · last saved ${lastUsed(save, now, "UTC")}`);
    expect(line).not.toContain("today");
  });

  it("on and connected, with a save time that cannot be read: no time", () => {
    expect(
      browserLine({ ...chrome, enabled: true, extensionSeenAt: seen, lastSaveAt: "soon" }, at),
    ).toBe("Extension connected");
  });

  it("on and connected, before any save", () => {
    expect(browserLine({ ...chrome, enabled: true, extensionSeenAt: seen }, at)).toBe(
      "Extension connected",
    );
  });

  it("on and never connected, a save time or not", () => {
    const line = "No extension found. Install it from the browser’s store, then come back.";
    expect(browserLine({ ...chrome, enabled: true }, at)).toBe(line);
    expect(browserLine({ ...chrome, enabled: true, lastSaveAt: seen }, at)).toBe(line);
  });

  it("off and connected before, a save time or not", () => {
    const line = "Extension installed · turned off";
    expect(browserLine({ ...chrome, enabled: false, extensionSeenAt: seen }, at)).toBe(line);
    expect(
      browserLine({ ...chrome, enabled: false, extensionSeenAt: seen, lastSaveAt: seen }, at),
    ).toBe(line);
  });

  it("off and never seen says so and names the browser", () => {
    const line = "Off · the extension has never connected from Google Chrome";
    expect(browserLine({ ...chrome, enabled: false }, at)).toBe(line);
    expect(browserLine({ ...chrome, enabled: false, lastSaveAt: seen }, at)).toBe(line);
    expect(browserLine({ id: "brave", name: "Brave", enabled: false }, at)).toBe(
      "Off · the extension has never connected from Brave",
    );
  });

  it("from a temporary place, the browser that is on and connected says why it cannot connect", () => {
    const blocked = { ...at, blocked: true };
    expect(
      browserLine({ ...chrome, enabled: true, extensionSeenAt: seen, lastSaveAt: seen }, blocked),
    ).toBe("Cannot connect while Squurl runs from a temporary place");
    // w6 draws the browser that never connected (Tern) with its own line, not the reason.
    expect(browserLine({ ...chrome, enabled: true }, blocked)).toBe(
      "No extension found. Install it from the browser’s store, then come back.",
    );
    expect(browserLine({ ...chrome, enabled: false, extensionSeenAt: seen }, blocked)).toBe(
      "Extension installed · turned off",
    );
  });
});

describe("a name nothing is left of after cleaning", () => {
  const RLO = String.fromCharCode(0x202e);
  it("reads Unnamed browser on the Browser page", () => {
    expect(browserName("")).toBe("Unnamed browser");
    expect(browserName(`  ${RLO}\u200b `)).toBe("Unnamed browser");
    expect(browserName(" Arc ")).toBe("Arc");
  });

  it("reads Unnamed folder on the Capture page", () => {
    expect(folderName("")).toBe("Unnamed folder");
    expect(folderName(`${RLO}\u2066 `)).toBe("Unnamed folder");
    expect(folderName("Screenshots")).toBe("Screenshots");
  });
});
