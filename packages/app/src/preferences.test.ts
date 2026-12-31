import { ItemSort } from "@squurl/api";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { browserPreferences, memoryPreferences, PREFERENCES_ITEM } from "../sample/host.ts";
import type { HostPreferences } from "./host.ts";
import {
  createPreferenceStore,
  PREFERENCES,
  PreferencesProvider,
  perLibrary,
  readPreference,
  storedAppearance,
  usePreference,
} from "./preferences.ts";
import { CARD_SIZES } from "./shell/views.ts";

const SIZE = PREFERENCES.cardSize;

function Probe() {
  return usePreference(SIZE)[0];
}

/** The card size a fresh app shows on `host`. */
function shown(host: HostPreferences | undefined): string {
  return renderToStaticMarkup(createElement(PreferencesProvider, { host }, createElement(Probe)));
}

describe("the table", () => {
  it("holds the card size, the library's order, the line said once, the recent searches and the appearance, whose fallbacks are the defaults", () => {
    expect(Object.values(PREFERENCES).map((p) => p.key)).toEqual([
      "grid.cardSize",
      "rail.hidden",
      "focus.inspector",
      "library.order",
      "play.pace",
      "play.shuffled",
      "everything.order",
      "boards.order",
      "backups.told",
      "boards.lookedAt",
      "boards.credits",
      "collections.order",
      "collections.marks",
      "searches.marks",
      "notes.firstDaysOver",
      "notes.anyAppOffered",
      "notes.imageTextSeen",
      "search.recent",
      "search.recentColors",
      "palette.recent",
      "window.appearance",
      "window.textSize",
      "inbox.sortLater",
      "inbox.arrivalsSeen",
      "saves.to",
      "rediscover.day",
      "rediscover.row",
      "moves.brought",
    ]);
    // Folders that came in: what lost its name, its number or its time is dropped, the others stay.
    const brought = [
      ["bat_1", 5, 1, false, "Posters"],
      ["bat_2", 5, 1, false],
      ["bat_3", null, 1, false, "Type"],
      ["bat_4", 5, "2", false, "Type", "Maps"],
      ["bat_5", 5, 1, false, { name: "Type" }],
      "bat_6",
    ];
    expect(readPreference(PREFERENCES.brought, JSON.stringify(brought))).toEqual([brought[0]]);
    // The picture each collection stays with: what is no pair of ids is dropped.
    const marks = '[["col_1","itm_1"],["col_2"],["col_3",3],"col_4"]';
    expect(readPreference(PREFERENCES.collectionMarks, marks)).toEqual([["col_1", "itm_1"]]);
    const opened = JSON.stringify(["brd_1", 2, ...Array.from({ length: 9 }, (_, i) => `itm_${i}`)]);
    expect(readPreference(PREFERENCES.recentOpened, opened)).toHaveLength(8);
    // Where the person looked on a board: an entry that is no place is dropped, the others stay.
    const looked = '[["brd_1",10,-20,0.5],["brd_2",0,0,0],["brd_3",1,2],7]';
    expect(readPreference(PREFERENCES.boardsLookedAt, looked)).toEqual([["brd_1", 10, -20, 0.5]]);
    // The Inspector: null while the view's width decides, whatever a newer build may write.
    expect(PREFERENCES.inspector.fallback).toBeNull();
    expect(readPreference(PREFERENCES.inspector, '"hidden"')).toBe("hidden");
    expect(readPreference(PREFERENCES.inspector, "null")).toBeNull();
    expect(readPreference(PREFERENCES.inspector, '"docked"')).toBeNull();
    expect(readPreference(PREFERENCES.sortLater, '["itm_1","itm_2"]')).toEqual(["itm_1", "itm_2"]);
    expect(readPreference(PREFERENCES.sortLater, '["itm_1",2]')).toEqual([]);
    // Each folder's count at the last look, per library; null before it.
    expect(PREFERENCES.arrivalsSeen.fallback).toBeNull();
    expect(readPreference(PREFERENCES.arrivalsSeen, '{"wf_1":3}')).toEqual({ wf_1: 3 });
    expect(readPreference(PREFERENCES.arrivalsSeen, '{"wf_1":"3"}')).toBeNull();
    // Rediscover's day: a part that cannot be read goes, the rest stays (rediscoverKept.ts).
    expect(readPreference(PREFERENCES.rediscover, '{"day":"2026-11-13","of":7,"set":3}')).toEqual({
      ...PREFERENCES.rediscover.fallback,
      day: "2026-11-13",
      of: 7,
    });
    // The key is `search.recent:` and the library's id from library.info, unchanged.
    const key = perLibrary(PREFERENCES.recentSearches, "lib_01JD7Z0000000000000000000A").key;
    expect(key).toBe("search.recent:lib_01JD7Z0000000000000000000A");
    expect(key).toMatch(/^[a-z][A-Za-z0-9._:-]*$/);
    expect(key.length).toBeLessThanOrEqual(80);
    // A search of 5,000 characters is within the store's limit and reads back whole.
    const long = [{ words: "x".repeat(5000), conditions: [] }];
    expect(readPreference(PREFERENCES.recentSearches, JSON.stringify(long))).toEqual(long);
    // Chosen dates are kept as their local days, next to a preset.
    const dates = [
      { words: "", conditions: [{ type: "added", from: "2026-03-09", to: "2026-03-27" }] },
      { words: "", conditions: [{ type: "added", to: "2026-04-17" }] },
      { words: "", conditions: [{ type: "added", range: "today" }] },
    ];
    expect(readPreference(PREFERENCES.recentSearches, JSON.stringify(dates))).toEqual(dates);
    // A kept day that names no real date, or a date chip with neither end, is not kept.
    for (const bad of [
      { type: "added", from: "2026-02-30" },
      { type: "added", from: "0000-00-00" },
      { type: "added", to: "9999-99-99" },
      { type: "added", from: "2026-03-09\u202e" },
      { type: "added", from: 20260309 },
      { type: "added" },
      { type: "added", range: "someday" },
    ]) {
      const kept = JSON.stringify([{ words: "", conditions: [bad] }]);
      expect(readPreference(PREFERENCES.recentSearches, kept), JSON.stringify(bad)).toEqual([]);
    }
    // A color chip is kept and read back with the others.
    const colored = [
      { words: "red", conditions: [{ type: "color", color: 0xf05a28 }] },
      { words: "", conditions: [{ type: "color", color: 0x2f7d4f, word: "2F7D4F" }] },
      { words: "", conditions: [{ type: "color", color: 0xf28c28, word: "orange" }] },
    ];
    expect(readPreference(PREFERENCES.recentSearches, JSON.stringify(colored))).toEqual(colored);
    // A word that does not name the color is not taken for its name.
    const named = [{ words: "", conditions: [{ type: "color", color: 1, word: "orange" }] }];
    expect(readPreference(PREFERENCES.recentSearches, JSON.stringify(named))).toEqual([
      { words: "", conditions: [{ type: "color", color: 1 }] },
    ]);
    // A search this build does not know (a later chip, a damaged one) is left out alone.
    const later = [
      colored[0],
      { words: "", conditions: [{ type: "from", app: "Safari" }] },
      { words: "", conditions: [{ type: "color", color: 0x1000000 }] },
      { words: "", conditions: [{ type: "color", color: "#F05A28" }] },
      "plain",
      colored[1],
      colored[2],
    ];
    expect(readPreference(PREFERENCES.recentSearches, JSON.stringify(later))).toEqual(colored);
    // More than five (a later build's limit) keeps the newest five.
    const many = Array.from({ length: 7 }, (_, i) => ({ words: `w${i}`, conditions: [] }));
    expect(readPreference(PREFERENCES.recentSearches, JSON.stringify(many))).toEqual(
      many.slice(0, 5),
    );
    // Recent colors: per library, at most three, colors only.
    const colors = PREFERENCES.recentColors;
    expect(colors.fallback).toEqual([]);
    expect(perLibrary(colors, "lib_01JD7Z0000000000000000000A").key).toBe(
      "search.recentColors:lib_01JD7Z0000000000000000000A",
    );
    expect(readPreference(colors, "[15751720,3030952]")).toEqual([15751720, 3030952]);
    expect(readPreference(colors, '[1,"#000002",-1,16777216,2.5,3,4]')).toEqual([1, 3, 4]);
    expect(readPreference(colors, '{"0":1}')).toEqual([]);
    expect(readPreference(colors, "1e400")).toEqual([]);
    expect(readPreference(colors, "[null,true,[1],{},1e400,-0.5,9007199254740993]")).toEqual([]);
    expect(
      readPreference(colors, JSON.stringify(Array.from({ length: 1000 }, (_, i) => i))),
    ).toEqual([0, 1, 2]);
    expect(PREFERENCES.imageTextSeen.fallback).toBe(false);
    expect(readPreference(PREFERENCES.imageTextSeen, "true")).toBe(true);
    expect(readPreference(PREFERENCES.imageTextSeen, '"yes"')).toBe(false);
    expect(SIZE.fallback).toBe("medium");
    for (const size of CARD_SIZES) expect(readPreference(SIZE, JSON.stringify(size))).toBe(size);
    const ORDER = PREFERENCES.order;
    expect(ORDER.fallback).toBe("newest");
    for (const order of ItemSort.options) {
      // nearest_color and best_match are never the library's order: they need a color, or words, to
      // go by. A stored most_viewed reads as newest until views are counted, and is kept as it was
      // (never written).
      const kept = order === "oldest" || order === "by_color" ? order : "newest";
      expect(readPreference(ORDER, JSON.stringify(order))).toBe(kept);
    }
    expect(readPreference(ORDER, '"most_viewed"')).toBe("newest");
    expect(readPreference(ORDER, '"popular"')).toBe("newest");
  });

  it("uses only keys the Mac app accepts", () => {
    for (const p of Object.values(PREFERENCES)) {
      expect(p.key).toMatch(/^[a-z][A-Za-z0-9._:-]*$/);
      expect(p.key.length).toBeLessThanOrEqual(80);
    }
  });
});

describe("a stored value", () => {
  it.each([
    ["missing", undefined],
    ["not JSON", "large"],
    ["refused by its schema", '"huge"'],
    ["of another type", "3"],
    ["JSON null", "null"],
  ])("%s counts as absent: the fallback shows", (_, stored) => {
    expect(readPreference(SIZE, stored)).toBe("medium");
    expect(shown(memoryPreferences(stored === undefined ? {} : { [SIZE.key]: stored }))).toBe(
      "medium",
    );
  });

  it("that parses shows, from the host's values at the start", () => {
    expect(shown(memoryPreferences({ [SIZE.key]: '"large"' }))).toBe("large");
    expect(shown(undefined)).toBe("medium");
  });
});

describe("the rail hidden by hand", () => {
  it.each([
    ["missing", undefined],
    ["a word", '"yes"'],
    ["a number", "1"],
    ["not JSON", "yes"],
  ])("%s shows the rail", (_, stored) => {
    expect(PREFERENCES.railHidden.key).toBe("rail.hidden");
    expect(readPreference(PREFERENCES.railHidden, stored)).toBe(false);
  });

  it("true hides it and false shows it", () => {
    expect(readPreference(PREFERENCES.railHidden, "true")).toBe(true);
    expect(readPreference(PREFERENCES.railHidden, "false")).toBe(false);
  });
});

describe("the store", () => {
  it("keeps a change as JSON, tells its listeners and hands it to the host", () => {
    const host = memoryPreferences({ [SIZE.key]: "not json", other: "1" });
    const store = createPreferenceStore(host);
    const heard = vi.fn();
    store.subscribe(heard);
    store.set(SIZE.key, '"small"');
    expect(store.get(SIZE.key)).toBe('"small"');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(host.initial).toEqual({ [SIZE.key]: '"small"', other: "1" });
    store.set(SIZE.key, '"small"');
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("holds a choice for the run when the host refuses it", () => {
    const set = vi.fn(() => {
      throw new Error("refused");
    });
    const store = createPreferenceStore({ initial: {}, set });
    expect(() => store.set(SIZE.key, '"large"')).not.toThrow();
    expect(set).toHaveBeenCalledWith(SIZE.key, '"large"');
    expect(readPreference(SIZE, store.get(SIZE.key))).toBe("large");
    // A host without preferences: a store for the run.
    const none = createPreferenceStore(undefined);
    none.set(SIZE.key, '"small"');
    expect(none.get(SIZE.key)).toBe('"small"');
  });

  it("takes only text from the host, and nothing when its values cannot be read", () => {
    const odd = { initial: { a: 1, b: "2" } as unknown as Record<string, string>, set() {} };
    expect(createPreferenceStore(odd).get("a")).toBeUndefined();
    expect(createPreferenceStore(odd).get("b")).toBe("2");
    const broken = {
      get initial(): Record<string, string> {
        throw new Error("gone");
      },
      set() {},
    };
    expect(createPreferenceStore(broken).get("b")).toBeUndefined();
  });
});

describe("the browser's store", () => {
  afterEach(() => vi.unstubAllGlobals());

  function storage(item: string | null, refuse = false) {
    const items = new Map<string, string>(item === null ? [] : [[PREFERENCES_ITEM, item]]);
    const deny = () => {
      if (refuse) throw new DOMException("denied", "SecurityError");
    };
    vi.stubGlobal("window", {
      localStorage: {
        getItem(k: string) {
          deny();
          return items.get(k) ?? null;
        },
        setItem(k: string, v: string) {
          deny();
          items.set(k, v);
        },
      },
    });
    return items;
  }

  it("keeps every value in one localStorage item", () => {
    const items = storage(JSON.stringify({ a: "1", b: 2 }));
    const prefs = browserPreferences();
    expect(prefs.initial).toEqual({ a: "1" });
    prefs.set("c", '"x"');
    prefs.set("a", null);
    expect(JSON.parse(items.get(PREFERENCES_ITEM) ?? "")).toEqual({ c: '"x"' });
  });

  it("starts with none from a damaged item, and the next change replaces it", () => {
    for (const damaged of ["not json", "[1]", '"text"', "null"]) {
      const items = storage(damaged);
      const prefs = browserPreferences();
      expect(prefs.initial).toEqual({});
      prefs.set("a", "1");
      expect(items.get(PREFERENCES_ITEM)).toBe('{"a":"1"}');
    }
  });

  it("forgets, and never throws, where the browser refuses storage", () => {
    storage(JSON.stringify({ a: "1" }), true);
    const prefs = browserPreferences();
    expect(prefs.initial).toEqual({});
    expect(() => prefs.set("a", "2")).not.toThrow();
    vi.stubGlobal("window", undefined);
    expect(browserPreferences().initial).toEqual({});
    expect(() => browserPreferences().set("a", "2")).not.toThrow();
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw new DOMException("denied", "SecurityError");
      },
    });
    expect(browserPreferences().initial).toEqual({});
    expect(() => browserPreferences().set("a", "2")).not.toThrow();
  });

  it("keeps what it has when the browser only refuses to write (a full quota)", () => {
    const items = new Map([[PREFERENCES_ITEM, '{"a":"1"}']]);
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => items.get(k) ?? null,
        setItem() {
          throw new DOMException("full", "QuotaExceededError");
        },
      },
    });
    const prefs = browserPreferences();
    expect(prefs.initial).toEqual({ a: "1" });
    expect(() => prefs.set("a", "2")).not.toThrow();
    expect(items.get(PREFERENCES_ITEM)).toBe('{"a":"1"}');
  });
});

describe("the appearance", () => {
  const APPEARANCE = PREFERENCES.appearance;

  it("is kept under window.appearance and shows System without one", () => {
    expect(APPEARANCE.key).toBe("window.appearance");
    expect(readPreference(APPEARANCE, undefined)).toBe("system");
    expect(storedAppearance(undefined)).toBe("system");
    expect(storedAppearance(memoryPreferences({}))).toBe("system");
  });

  it.each(["system", "light", "dark"] as const)("%s, stored, is read back", (value) => {
    const stored = JSON.stringify(value);
    expect(readPreference(APPEARANCE, stored)).toBe(value);
    expect(storedAppearance(memoryPreferences({ [APPEARANCE.key]: stored }))).toBe(value);
  });

  it.each([
    ["a newer build's choice", '"sepia"'],
    ["another case", '"Dark"'],
    ["not JSON", "dark"],
    ["of another type", "1"],
    ["empty", '""'],
    ["padded", '" dark"'],
    ["null", "null"],
    ["an object", '{"appearance":"dark"}'],
    ["an array", '["dark"]'],
    ["with a control character", '"dark\\u0000"'],
    ["with a direction override", '"\\u202edark"'],
    ["very long", JSON.stringify("d".repeat(100_000))],
  ])("%s counts as absent: System shows, and the value is kept", (_, stored) => {
    const host = memoryPreferences({ [APPEARANCE.key]: stored });
    expect(storedAppearance(host)).toBe("system");
    // Reading never writes: the newer build's value stays until the person chooses again.
    createPreferenceStore(host).get(APPEARANCE.key);
    expect(host.initial[APPEARANCE.key]).toBe(stored);
  });
});
