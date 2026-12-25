import { cleanUntrustedText } from "@squurl/ui";
import { describe, expect, it, vi } from "vitest";
import changesFile from "../../../../release/changes.json";
import type { HostUpdates, UpdateState } from "../host.ts";
import { allVersionsUrl, RELEASE_NOTES, releaseDate } from "./releaseNotes.ts";
import { updatedToast, updateNote } from "./updateNote.ts";
import { updateStore } from "./updates.ts";
import { checkedWhen, noUpdates, updatesWords } from "./updateWords.ts";

/** Friday 13 November 2026, 21:45 UTC (the stories' clock). */
const NOW = Date.UTC(2026, 10, 13, 21, 45);
const FSI = "\u2068";
const PDI = "\u2069";
const v = (s: string) => `${FSI}${s}${PDI}`;

const IDLE: UpdateState = {
  phase: "idle",
  reason: null,
  automatic: true,
  current: "1.0",
  available: null,
  lastChecked: "2026-11-13T09:12:00.000Z",
  error: null,
  noteDismissed: false,
  updatedFrom: null,
};
const at = (s: Partial<UpdateState>) => updatesWords({ ...IDLE, ...s }, NOW, "UTC");
const words = (s: Partial<UpdateState>) => {
  const w = at(s);
  return [w.status.title, w.status.detail, w.status.actions.map((a) => a.label).join(", ")];
};

describe("Settings › General › Updates", () => {
  it("up to date, checking, ready, failed and automatic checks off, in round 16's words", () => {
    expect(words({})).toEqual([
      `Squurl ${v("1.0")} is up to date`,
      "Last checked today at 9:12 AM",
      "Check Now",
    ]);
    expect(words({ phase: "checking" })).toEqual([
      "Checking for updates…",
      "Last checked today at 9:12 AM",
      "",
    ]);
    expect(at({ phase: "checking" }).status.busy).toBe(true);
    // The download is quiet: it reads as the check.
    expect(words({ phase: "downloading", available: "1.1" })).toEqual(words({ phase: "checking" }));
    const ready = at({ phase: "ready", available: "1.1" });
    expect(ready.first).toBe(true);
    expect(words({ phase: "ready", available: "1.1" })).toEqual([
      `Squurl ${v("1.1")} is ready`,
      "It installs when you restart Squurl. Squurl never restarts by itself.",
      "What’s New, Restart to Update",
    ]);
    expect(at({ phase: "installing", available: "1.1" }).status.actions[1]?.disabled).toBe(true);
    expect(words({ phase: "failed", error: "offline" })).toEqual([
      "Could not check for updates",
      "Squurl could not reach squurl.com today at 9:12 AM. It tries again tomorrow.",
      "Try Again",
    ]);
    expect(words({ phase: "failed", error: "bad-signature" })[1]).toBe("It tries again tomorrow.");
    expect(words({ phase: "failed", error: "other", automatic: false })[1]).toBeNull();
    expect(words({ phase: "failed", available: "1.1", error: "other" })).toEqual([
      "The update was not installed",
      `Squurl ${v("1.1")} could not be installed, so this is still ${v("1.0")}. Your library is unchanged.`,
      "Try Again",
    ]);
    expect(words({ automatic: false, lastChecked: "2026-11-09T09:10:00.000Z" })).toEqual([
      `Squurl ${v("1.0")}`,
      "Last checked Monday. Squurl will not look again until you check.",
      "Check Now",
    ]);
    expect(at({ automatic: false }).automatic).toBe(false);
  });

  it("never checked claims nothing; off says why and offers nothing", () => {
    expect(words({ lastChecked: null })).toEqual([`Squurl ${v("1.0")}`, null, "Check Now"]);
    const off = updatesWords(noUpdates("1.0"), NOW, "UTC");
    expect(off.automatic).toBeNull();
    expect(words({ phase: "off", reason: "not-set-up" })).toEqual([
      `Squurl ${v("1.0")}`,
      "This build does not check for updates.",
      "",
    ]);
    expect(words({ phase: "off", reason: "not-in-applications" })[1]).toBe(
      "Squurl cannot update itself while it runs from a temporary place.",
    );
    expect(words({ phase: "off", reason: "not-set-up", current: "" })[0]).toBe("Squurl");
  });

  it("writes when as the app writes times, across midnight in the person's time zone", () => {
    const iso = "2026-11-13T07:30:00.000Z";
    expect(checkedWhen(iso, NOW, "UTC")).toBe("today at 7:30 AM");
    // 23:30 on Thursday in Los Angeles.
    expect(checkedWhen(iso, NOW, "America/Los_Angeles")).toBe("Thursday");
    expect(checkedWhen("2026-10-30T09:00:00.000Z", NOW, "UTC")).toBe("Oct 30");
    expect(checkedWhen("garbage", NOW, "UTC")).toBeNull();
    expect(checkedWhen(null, NOW, "UTC")).toBeNull();
  });

  it("a hostile version is cleaned, cut to 32 characters and isolated", () => {
    const hostile = `\u202E1.1${"\u0007"}${"9".repeat(40)}`;
    const shown = cleanUntrustedText(hostile, 32);
    expect(shown.length).toBeLessThanOrEqual(32);
    const title = at({ phase: "ready", available: hostile }).status.title;
    expect(title).toBe(`Squurl ${v(shown)} is ready`);
    expect(title).not.toContain("\u202E");
    expect(updateNote({ ...IDLE, phase: "ready", available: hostile }, new Set())?.title).toBe(
      title,
    );
  });
});

describe("versions from outside, in the row, the note and the toast", () => {
  const cases: [string, string][] = [
    ["control characters", "1.1\u0000\u0007\u001b[31m"],
    ["direction overrides", "\u202e1.1\u202d\u2066x\u2069"],
    ["invisible characters", "1\u200b.\u200d1\ufeff\u00ad"],
    ["look-alikes", "\u0031.\uff11\u0406"],
    ["40 characters", "1.".padEnd(40, "9")],
    ["500 characters", "2.".padEnd(500, "8")],
  ];
  for (const [name, hostile] of cases) {
    it(`${name}: cleaned, at most 32 characters, isolated, the same everywhere`, () => {
      const shown = cleanUntrustedText(hostile, 32);
      expect(shown.length).toBeGreaterThan(0);
      expect(shown.length).toBeLessThanOrEqual(32);
      const unsafe = (c: number) =>
        c < 0x20 ||
        c === 0x7f ||
        (c >= 0x200b && c <= 0x200f) ||
        (c >= 0x202a && c <= 0x202e) ||
        (c >= 0x2066 && c <= 0x2069);
      expect([...shown].some((c) => unsafe(c.codePointAt(0) ?? 0))).toBe(false);
      const ready = { ...IDLE, phase: "ready" as const, available: hostile };
      expect(at(ready).status.title).toBe(`Squurl ${v(shown)} is ready`);
      expect(updateNote(ready, new Set())?.title).toBe(`Squurl ${v(shown)} is ready`);
      expect(at({ current: hostile }).status.title).toBe(`Squurl ${v(shown)} is up to date`);
      expect(updatedToast({ ...IDLE, current: hostile, updatedFrom: "1.0" })).toBe(
        `Updated to Squurl ${v(shown)}`,
      );
    });
  }

  it("an empty version: no note, and the rows and the toast name Squurl alone", () => {
    expect(updateNote({ ...IDLE, phase: "ready", available: "" }, new Set())).toBeNull();
    expect(
      updateNote({ ...IDLE, phase: "ready", available: "\u200b\u202e" }, new Set()),
    ).toBeNull();
    expect(at({ phase: "ready", available: "" }).status.title).toBe(
      "Squurl 1.0 is up to date".replace("1.0", v("1.0")),
    );
    expect(at({ current: "" }).status.title).toBe("Squurl is up to date");
    expect(updatedToast({ ...IDLE, current: "", updatedFrom: "1.0" })).toBe("Updated to Squurl");
  });
});

describe("the note and the toast", () => {
  it("the ready note shows once per version, until Later", () => {
    const ready = { ...IDLE, phase: "ready" as const, available: "1.1" };
    expect(updateNote(ready, new Set())).toMatchObject({
      key: "ready:1.1",
      title: `Squurl ${v("1.1")} is ready`,
      text: "It installs the next time you quit Squurl.",
      act: "Restart to Update",
    });
    expect(updateNote({ ...ready, noteDismissed: true }, new Set())).toBeNull();
    expect(updateNote(ready, new Set(["ready:1.1"]))).toBeNull();
    expect(updateNote({ ...IDLE, available: "1.1" }, new Set())).toBeNull();
    expect(updateNote(null, new Set())).toBeNull();
  });

  it("the failed note, in round 18's words, hidden for the run by Later", () => {
    const failed = { ...IDLE, phase: "failed" as const, available: "1.1", noteDismissed: true };
    expect(updateNote(failed, new Set())).toMatchObject({
      key: "failed:1.1",
      title: "The update was not installed",
      text: `Squurl ${v("1.1")} could not be installed, so this is still ${v("1.0")}. Your library is unchanged.`,
      act: "Try Again",
    });
    expect(updateNote(failed, new Set(["failed:1.1"]))).toBeNull();
    // A check that failed has no note.
    expect(updateNote({ ...failed, available: null }, new Set())).toBeNull();
  });

  it("the toast after an update names the version now running", () => {
    expect(updatedToast({ ...IDLE, updatedFrom: "0.9" })).toBe(`Updated to Squurl ${v("1.0")}`);
    expect(updatedToast(IDLE)).toBeNull();
  });
});

describe("About's list", () => {
  it("is the shipped release/changes.json, newest first, in its fixed shape", () => {
    expect(Array.isArray(changesFile)).toBe(true);
    for (const e of changesFile as unknown[]) {
      const entry = e as Record<string, unknown>;
      expect(Object.keys(entry).sort()).toEqual(["changes", "date", "version"]);
      expect(typeof entry.version).toBe("string");
      expect(entry.date === null || /^\d{4}-\d{2}-\d{2}$/.test(String(entry.date))).toBe(true);
      expect(Array.isArray(entry.changes)).toBe(true);
      for (const c of entry.changes as unknown[]) expect(typeof c).toBe("string");
    }
    expect(RELEASE_NOTES.map((n) => n.version)).toEqual(changesFile.map((e) => e.version));
  });

  it("dates in round 13's short form; none for null", () => {
    expect(releaseDate("2026-12-01", "en-US")).toBe("Dec 1, 2026");
    expect(releaseDate(null)).toBeNull();
    expect(releaseDate("soon")).toBeNull();
  });

  it("All versions opens the site's page at this version", () => {
    expect(allVersionsUrl("1.0")).toBe("https://squurl.com/changes#v1.0");
    expect(allVersionsUrl("1.0 <b>")).toBe("https://squurl.com/changes");
    expect(allVersionsUrl(undefined)).toBe("https://squurl.com/changes");
  });
});

describe("the shared update state", () => {
  it("subscribes before it asks, and an event wins over a late answer", async () => {
    const order: string[] = [];
    let emit: (s: UpdateState) => void = () => {};
    let answer: (s: UpdateState) => void = () => {};
    const updates: HostUpdates = {
      onChange: (l) => {
        order.push("subscribe");
        emit = l;
        return () => order.push("unsubscribe");
      },
      state: () => {
        order.push("ask");
        return new Promise((r) => {
          answer = r;
        });
      },
      check: vi.fn(),
      setAutomatic: vi.fn(),
      restart: vi.fn(),
      dismissNote: vi.fn(),
      acknowledgeUpdated: vi.fn(),
    };
    const store = updateStore(updates);
    expect(order).toEqual([]);
    const seen: (UpdateState | null | undefined)[] = [];
    const stop = store.subscribe(() => seen.push(store.get()));
    expect(order).toEqual(["subscribe", "ask"]);
    emit({ ...IDLE, phase: "checking" });
    answer(IDLE);
    await Promise.resolve();
    expect(store.get()?.phase).toBe("checking");
    expect(seen.map((s) => s?.phase)).toEqual(["checking"]);
    stop();
    expect(order).toEqual(["subscribe", "ask", "unsubscribe"]);
  });
});
