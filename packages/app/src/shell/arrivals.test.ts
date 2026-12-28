import type { CollectionID, ItemID } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import {
  type Arrival,
  arrivalTitle,
  arrivedWhileClosed,
  closedTitle,
  createArrivalRun,
  seenCounts,
} from "./arrivals.ts";

const phone = (count: number, first = 0): Arrival => ({
  folderId: "wf_phone",
  name: "Squurl",
  kind: "phone",
  count,
  itemIds: Array.from({ length: count }, (_, i) => `itm_${first + i}` as ItemID),
});
const shots = (count: number): Arrival => ({
  folderId: "wf_shots",
  name: "Screenshots",
  kind: "folder",
  count,
  itemIds: [],
});

function fakeWindow() {
  const w = {
    visible: true,
    waiting: false,
    toasts: new Map<string, { title: string; onShow: () => void; gone: () => void }>(),
    shows: [] as string[],
    opened: [] as (readonly ItemID[])[],
    places: [] as (CollectionID | null)[],
  };
  const run = createArrivalRun({
    visible: () => w.visible,
    waiting: () => w.waiting,
    show: (id, title, onShow, gone) => {
      w.toasts.set(id, { title, onShow, gone });
      w.shows.push(`${id}: ${title}`);
    },
    open: (ids, into) => {
      w.opened.push(ids);
      w.places.push(into);
    },
  });
  return { w, run };
}

describe("the arrival toast's words", () => {
  it("names the iPhone or the folder, and none when the run mixes them", () => {
    expect(arrivalTitle(3, ["iPhone"])).toBe("3 pictures arrived from iPhone");
    expect(arrivalTitle(1, ["Screenshots"])).toBe("1 picture arrived from Screenshots");
    expect(arrivalTitle(12, ["iPhone", "Screenshots"])).toBe("12 pictures arrived");
    expect(closedTitle(40)).toBe("40 pictures arrived while Squurl was closed");
  });
});

describe("a run of arrivals", () => {
  it("names the collection they went to, and Show opens it", () => {
    const { w, run } = fakeWindow();
    const show = { id: "col_show" as CollectionID, name: "Trade Show" };
    run.arrived({ ...shots(2), collection: show });
    expect(w.shows).toEqual(["arrivals-1: 2 pictures arrived in Trade Show from Screenshots"]);
    w.toasts.get("arrivals-1")?.onShow();
    expect(w.places).toEqual([show.id]);
    // Once some went elsewhere as well, no one place is named.
    run.arrived(phone(1));
    expect(w.shows.at(-1)).toBe("arrivals-1: 3 pictures arrived");
    w.toasts.get("arrivals-1")?.onShow();
    expect(w.places.at(-1)).toBeNull();
  });

  it("says where they went while Squurl was closed", () => {
    const { w, run } = fakeWindow();
    run.closed(40, { id: "col_show" as CollectionID, name: "Trade Show" });
    expect(w.shows).toEqual([
      "arrivals-1: 40 pictures arrived in Trade Show while Squurl was closed",
    ]);
  });

  it("is one toast that counts up, and Show opens the run's items", () => {
    const { w, run } = fakeWindow();
    run.arrived(phone(1, 0));
    run.arrived(phone(2, 1));
    expect(w.shows).toEqual([
      "arrivals-1: 1 picture arrived from iPhone",
      "arrivals-1: 3 pictures arrived from iPhone",
    ]);
    w.toasts.get("arrivals-1")?.onShow();
    expect(w.opened).toEqual([["itm_0", "itm_1", "itm_2"]]);
  });

  it("says no source when the run mixes them, and starts afresh once the toast has gone", () => {
    const { w, run } = fakeWindow();
    run.arrived(phone(3));
    run.arrived(shots(9));
    expect(w.shows.at(-1)).toBe("arrivals-1: 12 pictures arrived");
    w.toasts.get("arrivals-1")?.gone();
    run.arrived(shots(2));
    expect(w.shows.at(-1)).toBe("arrivals-2: 2 pictures arrived from Screenshots");
  });

  it("waits behind an Undo toast of the person's own", () => {
    const { w, run } = fakeWindow();
    w.waiting = true;
    run.arrived(phone(2));
    expect(w.shows).toEqual([]);
    w.waiting = false;
    run.flush();
    expect(w.shows).toEqual(["arrivals-1: 2 pictures arrived from iPhone"]);
  });

  it("gathers while the page is hidden and is said once when it is seen", () => {
    const { w, run } = fakeWindow();
    w.visible = false;
    run.arrived(phone(2));
    run.arrived(phone(5));
    expect(w.shows).toEqual([]);
    w.visible = true;
    run.flush();
    expect(w.shows).toEqual(["arrivals-1: 7 pictures arrived from iPhone"]);
  });

  it("says the closed total once, and Show opens the Inbox with nothing chosen", () => {
    const { w, run } = fakeWindow();
    run.closed(0);
    expect(w.shows).toEqual([]);
    run.closed(40);
    expect(w.shows).toEqual(["arrivals-1: 40 pictures arrived while Squurl was closed"]);
    w.toasts.get("arrivals-1")?.onShow();
    expect(w.opened).toEqual([[]]);
    run.arrived(phone(1));
    expect(w.shows.at(-1)).toBe("arrivals-2: 1 picture arrived from iPhone");
  });
});

describe("what arrived while Squurl was closed", () => {
  const folders = [
    { id: "wf_phone", added: 30 },
    { id: "wf_shots", added: 25 },
    { id: "wf_new", added: 5 },
  ];
  it("is nothing on the first run, when no counts were kept", () => {
    expect(arrivedWhileClosed(folders, null)).toBeNull();
  });
  it("is each folder's added less the kept count, a new folder whole", () => {
    expect(arrivedWhileClosed(folders, { wf_phone: 0, wf_shots: 15 })).toBe(45);
    expect(arrivedWhileClosed(folders, seenCounts(folders))).toBe(0);
    expect(seenCounts(folders)).toEqual({ wf_phone: 30, wf_shots: 25, wf_new: 5 });
  });
});
