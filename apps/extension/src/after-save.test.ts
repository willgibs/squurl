// What the panel offers after a save: where it went and its note, from the app's answers to what is
// asked of it.
import { describe, expect, test } from "vitest";
import {
  type After,
  afterPictures,
  afterSave,
  amended,
  noteParams,
  placeParams,
  placesFrom,
  readAfter,
  readPlaces,
  withAnswer,
} from "./after-save.ts";
import type { LastSave } from "./last-save.ts";
import { tally, viewFor } from "./popup-view.ts";
import { type State, stateFromSave } from "./state.ts";

const id = (n: number) => `01JD3R5V8Q2W6Y9Z0A1B2C3D${n}E`;
const ITEM = `itm_${id(1)}`;
const [SHOW, TYPE, STAIRS] = [`col_${id(1)}`, `col_${id(2)}`, `col_${id(3)}`] as const;
const show = { id: SHOW, name: "Trade Show" };
const places = {
  list: [show, { id: TYPE, name: "Type" }, { id: STAIRS, name: "Interiors / Stairs" }],
};

const saved = (outcome: object, result: object = {}): State =>
  stateFromSave(
    {
      v: 1,
      id: "x",
      status: "ok",
      result: { outcomes: [{ index: 0, id: ITEM, ...outcome }], activityId: null, ...result },
    },
    "x",
  );
const added = saved({ status: "added" }, { collection: show });

const panel = (after: After | undefined, more: Partial<Parameters<typeof viewFor>[0]> = {}) => {
  const last: LastSave = {
    id: "a",
    phase: "saved",
    kind: "page",
    name: "Spring type",
    site: "journal.example.org",
    address: "https://journal.example.org/",
    at: 0,
    retry: { info: {} },
    ...(after && { after }),
  };
  return viewFor({ last, connection: "connected", places, ...more }).after;
};
const title = (after: After | undefined, more?: Partial<Parameters<typeof viewFor>[0]>) => {
  const view = panel(after, more);
  return `${view?.words} ${view?.choices.find((one) => one.id === view.place)?.name}`;
};

describe("where it went", () => {
  test("a new save says the collection, or the Inbox", () => {
    expect(title(afterSave(added))).toBe("Saved to Trade Show");
    expect(title(afterSave(saved({ status: "added" })))).toBe("Saved to Inbox");
    expect(panel(afterSave(added))?.choices.map((one) => one.name)).toEqual([
      "Inbox",
      "Trade Show",
      "Type",
      "Interiors / Stairs",
    ]);
  });

  test("something that was there says where it is, and where it is now as well", () => {
    const there = (more: object, result?: object) =>
      afterSave(saved({ status: "duplicate", trashed: false, hidden: false, ...more }, result));
    expect(title(there({ collectionIds: [TYPE] }))).toBe("Already in Type");
    expect(title(there({ collectionIds: [] }))).toBe("Already in Inbox");
    expect(title(there({ collectionIds: [TYPE, STAIRS] }))).toBe(
      "Already in Type and Interiors / Stairs",
    );
    // An older app does not say, and neither does the panel.
    expect(title(there({}))).toBe("Already in Squurl");
    const filed = { filed: true, collectionIds: [SHOW, TYPE] };
    expect(title(there(filed, { collection: show }))).toBe("Now also in Trade Show");
    expect(title(there({ filed: true, collectionIds: [SHOW] }, { collection: show }))).toBe(
      "Now in Trade Show",
    );
    // It was in the collection already: the save changed nothing.
    expect(title(there({ collectionIds: [SHOW] }, { collection: show }))).toBe(
      "Already in Trade Show",
    );
    // Its own collections are no choice: it is there, and choosing one of them changes nothing.
    expect(panel(there({ collectionIds: [TYPE] }))?.choices.map((one) => one.name)).toEqual([
      "Type",
      "Trade Show",
      "Interiors / Stairs",
    ]);
  });

  test("what was put away in Squurl is said to be there, and nothing is offered", () => {
    const put = (away: object) => afterSave(saved({ status: "duplicate", ...away }));
    const [trashed, hidden] = [
      put({ trashed: true, hidden: false }),
      put({ trashed: false, hidden: true }),
    ];
    expect(title(trashed)).toBe("Already in the Trash");
    expect(title(hidden)).toBe("Already hidden in Squurl");
    for (const after of [trashed, hidden]) {
      expect(panel(after)).toMatchObject({ open: false, choices: [{ id: null }] });
      expect(panel(after)?.note).toBeUndefined();
      expect(readAfter(JSON.parse(JSON.stringify(after)))).toEqual(after);
    }
  });

  test("of several, those that are new or went there now; no note", () => {
    const there = saved({ status: "duplicate", trashed: false, hidden: false, collectionIds: [] });
    const after = afterPictures([added, there, undefined, { kind: "saved", queued: true }]);
    expect(after).toEqual({ items: [ITEM], place: show });
    const view = viewFor({
      last: {
        id: "a",
        phase: "saved",
        name: "",
        site: "",
        address: "",
        at: 0,
        retry: { info: {} },
        kind: "pictures",
        chosen: { what: "picture", marks: "sd.q", again: [] },
        after: after as After,
      },
      connection: "connected",
      places,
    });
    expect(view.after).toMatchObject({ words: "Saved 1 picture to", place: SHOW, open: true });
    expect(view.after?.note).toBeUndefined();
    expect(afterPictures([there])).toBeUndefined();
    expect(tally("ssd", "Trade Show")).toBe("2 saved to Trade Show, 1 was in Squurl already.");
  });

  test("with Squurl closed since, it is said and nothing is offered", () => {
    const view = panel(afterSave(added), { connection: "closed" });
    expect(view).toMatchObject({ words: "Saved to", place: SHOW, open: false });
    expect(view?.note).toBeUndefined();
  });

  test("a queued save, or one that failed, has none", () => {
    expect(afterSave({ kind: "saved", queued: true })).toBeUndefined();
    expect(afterSave({ kind: "problem", reason: "timeout" })).toBeUndefined();
  });
});

describe("what is asked and answered", () => {
  const after = afterSave(added) as After;

  test("a note is sent once, and with the one it was written over", () => {
    expect(noteParams(after, " the serifs \n")).toEqual({
      ids: [ITEM],
      note: "the serifs",
      noteWas: null,
    });
    expect(noteParams(after, "  ")).toBeUndefined();
    const kept = { ...after, note: "two weights" };
    expect(noteParams(kept, "two weights ")).toBeUndefined();
    expect(noteParams(kept, "")).toEqual({ ids: [ITEM], note: null, noteWas: "two weights" });
  });

  test("a place is sent when it is another", () => {
    expect(placeParams(after, SHOW)).toBeUndefined();
    expect(placeParams(after, null)).toEqual({ ids: [ITEM], collectionId: null });
    expect(placeParams({ items: [ITEM] }, null)).toBeUndefined();
  });

  test("the answer becomes what the panel shows; a refusal changes nothing but says why", () => {
    const ok = (result: object) => amended({ status: "ok", result });
    const note = noteParams(after, "why") as NonNullable<ReturnType<typeof noteParams>>;
    expect(withAnswer(after, note, ok({ activityId: "x" }))).toEqual({
      ...after,
      note: "why",
      said: { of: "note" },
    });
    const moved = placeParams(after, TYPE) as NonNullable<ReturnType<typeof placeParams>>;
    const type = { id: TYPE, name: "Type" };
    expect(withAnswer(after, moved, ok({ collection: type }))).toMatchObject({ place: type });
    const away = placeParams(after, null) as NonNullable<ReturnType<typeof placeParams>>;
    expect(withAnswer(after, away, ok({}))).not.toHaveProperty("place");
    const refused = (code: string) => amended({ status: "error", error: { code } });
    expect(withAnswer(after, note, refused("CONFLICT"))).toEqual({
      ...after,
      said: { of: "note", problem: "changed" },
    });
    expect(refused("UNKNOWN_COMMAND")).toEqual({ problem: "old" });
    expect(refused("SCOPE_DENIED")).toEqual({ problem: "late" });
    expect(amended(undefined)).toEqual({ problem: "failed" });
  });

  test("collections come with the names of those they lie in", () => {
    const reply = {
      status: "ok",
      result: {
        collections: [
          { id: SHOW, name: "Trade\u202e Show" },
          { id: STAIRS, name: "Stairs", parentId: SHOW },
          { id: "no id", name: "x" },
        ],
        savesTo: STAIRS,
      },
    };
    expect(placesFrom(reply)).toEqual({
      to: STAIRS,
      list: [show, { id: STAIRS, name: "Trade Show / Stairs" }],
    });
    expect(placesFrom({ status: "error" })).toBeUndefined();
    expect(
      viewFor({ last: undefined, connection: "connected", places: placesFrom(reply) }).lines,
    ).toEqual(["Items go to Trade Show / Stairs in Squurl, on this Mac."]);
  });

  test("a hidden collection that new saves go to is named, and not offered", () => {
    const at = { id: STAIRS, name: "Stairs" };
    const reply = {
      status: "ok",
      result: { collections: [show], hidden: [at, { id: TYPE, name: "Type" }], savesTo: STAIRS },
    };
    const said = placesFrom(reply);
    expect(said).toEqual({ to: STAIRS, list: [show], unlisted: at });
    expect(readPlaces(JSON.parse(JSON.stringify(said)))).toEqual(said);
    expect(viewFor({ last: undefined, connection: "connected", places: said }).lines).toEqual([
      "Items go to Stairs in Squurl, on this Mac.",
    ]);
    // An app from before it says nothing of hidden ones.
    expect(placesFrom({ status: "ok", result: { collections: [show] } })).toEqual({ list: [show] });
  });

  test("what storage gives back is checked", () => {
    expect(readAfter({ items: ["x"] })).toBeUndefined();
    expect(
      readAfter({ items: [ITEM, 7], place: { id: "x", name: "y" }, there: [TYPE, 3], note: 4 }),
    ).toEqual({ items: [ITEM], there: [TYPE] });
    expect(readAfter({ ...after, said: { of: "note", problem: "changed" } })).toEqual({
      ...after,
      said: { of: "note", problem: "changed" },
    });
  });
});
