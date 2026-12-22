// Plays the rules of Sort and Rediscover (src/offers.ts, src/chain.ts) on real pictures, compared
// by the real core, and prints how often an offer is made and is right, how well the order holds
// together, and what a week of Rediscover shows. Run it again when the sample pictures change, or
// before a number in those two files does. No window opens: the core runs headless on a scratch
// folder, which is removed at the end.
//
//   swift build --disable-keychain --package-path native --product squurl
//   node --experimental-transform-types packages/data/scripts/choosing.ts [options]
//
//     --core <squurl>       the debug build above, by default
//     --pictures <folder>   <id>.webp (or .jpg, .png); the sample library's by default
//     --manifest <file>     { "pictures": [{ "id", "theme", "title"? }] }: the theme is the collection
//                           a picture belongs in; brand/samples/manifest.json by default
//     --sweep               also the settings around the ones in use
//     --keep <folder>       keeps the library there, and uses it the next time: reading the pictures
//                           takes minutes, the rest does not
//     --cost <library>      only what each step costs on that library, which is CHANGED (items are
//                           filed): give it a scratch one, such as `squurl-bench fill <it> 50000`
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { cpus, loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { CollectionID, Event, ItemID } from "@squurl/api/types";
import { type CoreClient, createCoreClient } from "@squurl/core-client";
import { defaultArgs, Host, openPayload } from "../../api/conformance/adapters/stdio.ts";
import { addToCollection, removeFromCollection } from "../src/actions.ts";
import type { Near } from "../src/alike.ts";
import { ALIKE_WITHIN, COPY_WITHIN } from "../src/chain.ts";
import { LibraryStore } from "../src/library.ts";
import { chunk } from "../src/limits.ts";
import {
  type FiledNear,
  OFFER,
  type OfferRule,
  type Suggestion,
  suggestByLook,
} from "../src/offers.ts";
import { Rediscover, type RediscoverKept } from "../src/rediscover.ts";
import { Sorting } from "../src/sorting.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const { values: args } = parseArgs({
  options: {
    core: { type: "string", default: join(ROOT, "native/.build/debug/squurl") },
    pictures: { type: "string", default: join(ROOT, "apps/site/src/static/samples/full") },
    manifest: { type: "string", default: join(ROOT, "brand/samples/manifest.json") },
    sweep: { type: "boolean", default: false },
    keep: { type: "string" },
    cost: { type: "string" },
  },
});

const DAY = 86_400_000;
const share = (n: number, of: number) => (of === 0 ? "none" : `${Math.round((100 * n) / of)}%`);
const mean = (list: readonly number[]) =>
  list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
const at = (list: readonly number[], q: number) =>
  [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(q * list.length))] ?? 0;

/** The same numbers every run (mulberry32). */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
function shuffled<T>(list: readonly T[], next: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

// --------------------------------------------------------------------- the core

interface Asked {
  command: string;
  ms: number;
}
interface Core {
  client: CoreClient;
  asked: Asked[];
  /** Sets the core's clock, in ms from the real time. */
  shift(ms: number): void;
  close(): Promise<void>;
}

async function openCore(library: string, scratch: string): Promise<Core> {
  const clock = join(scratch, "clock");
  writeFileSync(clock, "0");
  const host = new Host(args.core, [...defaultArgs(library), "--fake-clock", clock]);
  const handlers = new Set<(event: Event) => void>();
  // The host keeps a session's events in a list; this one hands each on instead.
  const feed: Event[] = [];
  feed.push = (...events) => {
    for (const e of events) for (const h of [...handlers]) h(e);
    return 0;
  };
  host.events.set("app", feed);
  await host.open("app", openPayload("app", {}), 60_000);
  const asked: Asked[] = [];
  const client = createCoreClient({
    send: async (request) => {
      const from = performance.now();
      const response = await host.send("app", request, 120_000);
      asked.push({ command: request.command, ms: performance.now() - from });
      return response;
    },
    subscribe: (handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  });
  return {
    client,
    asked,
    shift: (ms) => writeFileSync(clock, String(ms)),
    close: () => host.close(),
  };
}

const until = async (done: () => boolean, what: string, ms = 60_000): Promise<number> => {
  const from = performance.now();
  while (!done()) {
    if (performance.now() - from > ms) throw new Error(`waited ${ms} ms for ${what}`);
    await new Promise((r) => setTimeout(r, 1));
  }
  return performance.now() - from;
};

// ----------------------------------------------------------------- the pictures

interface Picture {
  id: ItemID;
  theme: string;
  title: string;
}

/** Adds every picture on a day of its own: 14 in the last ten days, the rest 45 to 845 days ago. */
async function addPictures(core: Core): Promise<Picture[]> {
  const list = args.keep === undefined ? undefined : join(args.keep, "pictures.json");
  if (list && existsSync(list)) return JSON.parse(readFileSync(list, "utf8")) as Picture[];
  const { pictures } = JSON.parse(readFileSync(args.manifest, "utf8")) as {
    pictures: { id: string; theme: string; title?: string }[];
  };
  const files = new Map(readdirSync(args.pictures).map((f) => [f.replace(/\.[a-z]+$/, ""), f]));
  const next = random(1);
  const days = shuffled(pictures, next).map((p, i) => ({
    p,
    days: i < 14 ? Math.floor(next() * 10) : 45 + Math.floor(next() ** 1.1 * 800),
  }));
  days.sort((a, b) => b.days - a.days);
  const out: Picture[] = [];
  for (const { p, days: ago } of days) {
    const file = files.get(p.id);
    if (!file) throw new Error(`no picture for ${p.id} in ${args.pictures}`);
    core.shift(-ago * DAY);
    const title = p.title ?? p.id;
    const { outcomes } = await core.client.call("items.add", {
      inputs: [{ kind: "file", path: join(args.pictures, file), title: title.slice(0, 200) }],
    });
    const [added] = outcomes;
    if (added?.status !== "added") throw new Error(`${p.id}: ${JSON.stringify(added)}`);
    out.push({ id: added.id, theme: p.theme, title });
  }
  core.shift(0);
  for (;;) {
    const { analysisPendingCount } = await core.client.call("library.info");
    if (analysisPendingCount === 0) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  if (list) writeFileSync(list, JSON.stringify(out));
  return out;
}

/** Every picture's distance to every other, nearest first, as the core answers it. */
async function measure(
  core: Core,
  pictures: readonly Picture[],
  collections: ReadonlyMap<string, CollectionID>,
): Promise<Map<ItemID, Near[]>> {
  const out = new Map<ItemID, Near[]>();
  for (const { id } of pictures) {
    const near: Near[] = [];
    for (const collection of collections.values()) {
      const res = await core.client.call("items.similar", {
        id,
        filter: { collectionIds: [collection] },
        limit: 200,
      });
      near.push(...res.rows.map((r, i) => ({ id: r[0], distance: res.distances[i] ?? 2 })));
    }
    out.set(
      id,
      near.sort((a, b) => a.distance - b.distance),
    );
  }
  return out;
}

// ------------------------------------------------------------------- Sort's rule

interface Trial {
  name: string;
  inbox: number;
  /** How many are filed at the start; all the rest when absent. */
  filed?: number;
  /** One theme, another each time, has no collection yet: an offer for its pictures is wrong. */
  homeless?: boolean;
}
type Decide = (filed: readonly FiledNear[]) => Suggestion;

/** The rule the design was drawn with: a plain vote of the nearest five. */
const plan: Decide = (filed) => {
  const votes = new Map<CollectionID, number>();
  let all = 0;
  for (const f of filed.slice(0, 5)) {
    const w = 1 / (f.distance + 0.05);
    all += w;
    for (const c of f.collectionIds) votes.set(c, (votes.get(c) ?? 0) + w);
  }
  const ranked = [...votes].sort((a, b) => b[1] - a[1]);
  const sure = filed.length >= 5 && (ranked[0]?.[1] ?? 0) / all >= 0.75;
  return {
    offer: sure ? (ranked[0]?.[0] ?? null) : null,
    likely: ranked.slice(0, 3).map(([c]) => c),
  };
};

/** Sorts an Inbox many times over, filing each picture where it belongs, and counts. */
function play(
  trial: Trial,
  decide: Decide,
  pictures: readonly Picture[],
  near: ReadonlyMap<ItemID, readonly Near[]>,
  rounds = 60,
) {
  const next = random(2);
  const themes = [...new Set(pictures.map((p) => p.theme))];
  const themeOf = new Map(pictures.map((p) => [p.id, p.theme]));
  const tally = { all: 0, offers: 0, right: 0, listed: 0, home: 0, homeless: 0, wrongly: 0 };
  for (let round = 0; round < rounds; round++) {
    const order = shuffled(pictures, next).map((p) => p.id);
    const missing = trial.homeless ? themes[round % themes.length] : undefined;
    const rest = order.slice(trial.inbox, trial.filed && trial.inbox + trial.filed);
    const filed = new Set(rest.filter((id) => themeOf.get(id) !== missing));
    const left = new Set(order.slice(0, trial.inbox));
    let id = order[0] as ItemID | undefined;
    while (id !== undefined) {
      left.delete(id);
      const theme = themeOf.get(id) as string;
      const around = near.get(id) ?? [];
      const { offer, likely } = decide(
        around
          .filter((n) => filed.has(n.id))
          .map((n) => ({ ...n, collectionIds: [themeOf.get(n.id) as CollectionID] })),
      );
      tally.all++;
      if (offer) tally.offers++;
      if (offer === theme) tally.right++;
      if (theme === missing) {
        tally.homeless++;
        if (offer) tally.wrongly++;
      } else {
        tally.home++;
        if (likely.includes(theme as CollectionID)) tally.listed++;
        filed.add(id);
      }
      id = around.find((n) => left.has(n.id))?.id;
    }
  }
  return tally;
}

const TRIALS: Trial[] = [
  { name: "50 in the Inbox, the rest filed", inbox: 50 },
  { name: "the same, one collection not made yet", inbox: 50, homeless: true },
  { name: "50 in the Inbox, 60 filed", inbox: 50, filed: 60 },
  { name: "30 in the Inbox, 30 filed", inbox: 30, filed: 30 },
];

function offers(pictures: readonly Picture[], near: ReadonlyMap<ItemID, readonly Near[]>): void {
  console.log("\nOffers: made, right when made, the right one among the three listed");
  const row = (name: string, decide: Decide, trial: Trial) => {
    const t = play(trial, decide, pictures, near);
    const none =
      t.homeless > 0 ? `, offered with no right one ${share(t.wrongly, t.homeless)}` : "";
    console.log(
      `  ${name.padEnd(28)} ${share(t.offers, t.all).padStart(4)}  ${share(t.right, t.offers).padStart(4)}  ${share(t.listed, t.home).padStart(4)}${none}`,
    );
  };
  for (const trial of TRIALS) {
    console.log(` ${trial.name}`);
    row("the rule", (f) => suggestByLook(f), trial);
    row("the plan's (nearest five)", plan, trial);
    row(
      "always the nearest",
      (f) => {
        const { likely } = suggestByLook(f, { ...OFFER, share: 0, backing: 1, least: 1 });
        return { offer: likely[0] ?? null, likely };
      },
      trial,
    );
  }
  if (!args.sweep) return;
  console.log("\nSettings around it (made / right, for each of the four above)");
  for (const nearest of [6, 8, 10]) {
    for (const falloff of [0.04, 0.05, 0.06]) {
      for (const bar of [0.7, 0.75, 0.8]) {
        const rule: OfferRule = { ...OFFER, nearest, falloff, share: bar };
        const cells = TRIALS.map((trial) => {
          const t = play(trial, (f) => suggestByLook(f, rule), pictures, near, 30);
          return `${share(t.offers, t.all).padStart(4)} /${share(t.right, t.offers).padStart(4)}`;
        });
        console.log(`  nearest ${nearest}, falloff ${falloff}, share ${bar}: ${cells.join("   ")}`);
      }
    }
  }
}

function order(pictures: readonly Picture[], near: ReadonlyMap<ItemID, readonly Near[]>): void {
  const themeOf = new Map(pictures.map((p) => [p.id, p.theme]));
  const next = random(3);
  const changes = (ids: readonly ItemID[]) =>
    ids.slice(1).filter((id, i) => themeOf.get(id) !== themeOf.get(ids[i] as ItemID)).length;
  const saved: number[] = [];
  const alike: number[] = [];
  for (let i = 0; i < 100; i++) {
    const inbox = shuffled(pictures, next)
      .slice(0, 50)
      .map((p) => p.id);
    saved.push(changes(inbox));
    const left = new Set(inbox);
    const walk: ItemID[] = [];
    for (let id = inbox[0]; id !== undefined; ) {
      walk.push(id);
      left.delete(id);
      id = near.get(id)?.find((n) => left.has(n.id))?.id;
    }
    alike.push(changes(walk));
  }
  console.log(
    `\nOrder: in an Inbox of 50 the collection changes ${mean(saved).toFixed(0)} times as saved, ${mean(alike).toFixed(0)} with the most alike next`,
  );
}

// --------------------------------------------------------------- the real stores

async function sortReally(
  core: Core,
  library: LibraryStore,
  pictures: readonly Picture[],
  collections: ReadonlyMap<string, CollectionID>,
): Promise<void> {
  const next = random(4);
  const tally = { all: 0, offers: 0, right: 0, listed: 0, late: 0 };
  const waits: number[] = [];
  for (let round = 0; round < 3; round++) {
    const inbox = new Set(
      shuffled(pictures, next)
        .slice(0, 50)
        .map((p) => p.id),
    );
    for (const [theme, id] of collections) {
      const inIt = pictures.filter((p) => p.theme === theme && inbox.has(p.id)).map((p) => p.id);
      if (inIt.length > 0) await removeFromCollection(core.client, id, inIt);
    }
    const sorting = new Sorting(library);
    sorting.start();
    for (let i = 0; i < 50; i++) {
      const snap = sorting.getSnapshot;
      if (i > 0 && !snap().current?.settled) tally.late++;
      waits.push(await until(() => snap().current?.settled === true, "an offer"));
      const { current } = snap();
      const picture = pictures.find((p) => p.id === current?.id);
      if (!current || !picture) throw new Error("the stage is empty before the Inbox is");
      const home = collections.get(picture.theme) as CollectionID;
      tally.all++;
      if (current.offer) tally.offers++;
      if (current.offer?.id === home) tally.right++;
      if (current.likely.some((c) => c.id === home)) tally.listed++;
      await sorting.settle({ collectionId: home }, (id) =>
        addToCollection(core.client, home, [id]),
      );
      // A person looks for a moment.
      await new Promise((r) => setTimeout(r, 150));
    }
    await until(() => sorting.getSnapshot().finished, "the end");
    sorting.dispose();
  }
  console.log(
    `\nThe store on the real core, 3 Inboxes of 50: offers ${share(tally.offers, tally.all)}, right ${share(tally.right, tally.offers)}, listed ${share(tally.listed, tally.all)}; not ready when the save came up: ${tally.late} of ${tally.all}`,
  );
}

function rediscover(library: LibraryStore, day: () => number, titles: ReadonlyMap<ItemID, string>) {
  let text = "null";
  return new Rediscover(library, {
    memory: {
      read: () => JSON.parse(text) as unknown,
      write: (kept: RediscoverKept) => {
        text = JSON.stringify(kept);
      },
    },
    now: () => ({ now: new Date(Date.now() + day() * DAY), locale: "en-US" }),
    nameOf: (item) => titles.get(item.id) ?? "",
  });
}

async function week(
  library: LibraryStore,
  pictures: readonly Picture[],
  near: ReadonlyMap<ItemID, readonly Near[]>,
): Promise<void> {
  const titles = new Map(pictures.map((p) => [p.id, p.title]));
  const themeOf = new Map(pictures.map((p) => [p.id, p.theme]));
  const apart = (a: ItemID, b: ItemID) => near.get(a)?.find((n) => n.id === b)?.distance ?? 2;
  let day = 0;
  const place = rediscover(library, () => day, titles);
  const steps: number[] = [];
  const seen: ItemID[] = [];
  const themes: number[] = [];
  let copies = 0;
  let broken = 0;
  console.log("\nRediscover on the real core");
  for (; day < 21; day++) {
    place.open();
    await until(() => {
      const s = place.getSnapshot();
      return s.status === "ready" && (s.of === 0 || s.ahead.length + 1 >= s.of);
    }, "a set");
    const set: ItemID[] = [];
    while (!place.getSnapshot().finished) {
      const { current } = place.getSnapshot();
      if (!current?.item) throw new Error("no save on the stage");
      const last = set.at(-1);
      const d = last && apart(last, current.id);
      if (d !== undefined) steps.push(d);
      if (/^From \w+ \d+$/.test(current.line)) broken++;
      if (set.some((id) => apart(id, current.id) < COPY_WITHIN)) copies++;
      if (day < 3) {
        const title = (titles.get(current.id) ?? "").slice(0, 44).padEnd(44);
        console.log(
          `  ${set.length === 0 ? `day ${day + 1}` : "     "}  ${title} ${(themeOf.get(current.id) ?? "").padEnd(15)} ${d?.toFixed(2) ?? "    "}  ${current.line}`,
        );
      }
      set.push(current.id);
      place.next();
    }
    seen.push(...set);
    themes.push(new Set(set.map((id) => themeOf.get(id))).size);
  }
  place.dispose();
  const pairs = pictures.flatMap((p) => (near.get(p.id) ?? []).map((n) => n.distance));
  const old = pictures.length - 14;
  console.log(
    `  ${day} days: ${seen.length} shown, ${new Set(seen).size} different of about ${old} old ones; one to the next ${mean(steps).toFixed(2)} apart (any two pictures ${mean(pairs).toFixed(2)}); ${broken} with no reason to say; ${copies} near-copies in one set; ${mean(themes).toFixed(1)} collections in a set`,
  );
  console.log(
    `  ${share(pairs.filter((d) => d <= ALIKE_WITHIN).length, pairs.length)} of all pairs are within ALIKE_WITHIN (${ALIKE_WITHIN}); ${pictures.filter((p) => (near.get(p.id)?.[0]?.distance ?? 2) > ALIKE_WITHIN).length} pictures have none that near`,
  );
}

// --------------------------------------------------------------------- the cost

/** What the core was asked since the last time, in words. */
function spent(core: Core): string {
  const by = new Map<string, number[]>();
  for (const { command, ms } of core.asked.splice(0))
    by.set(command, [...(by.get(command) ?? []), ms]);
  return [...by]
    .sort((a, b) => b[1].reduce((x, y) => x + y) - a[1].reduce((x, y) => x + y))
    .map(
      ([c, list]) =>
        `${c} ${list.length} x ${at(list, 0.5).toFixed(0)} ms (${Math.min(...list).toFixed(0)} to ${Math.max(...list).toFixed(0)})`,
    )
    .join(", ");
}

async function cost(core: Core): Promise<void> {
  const { client } = core;
  const info = await client.call("library.info");
  const rows: ItemID[] = [];
  for (let cursor: string | null | undefined; cursor !== null; ) {
    const page = await client.call(
      "items.query",
      cursor ? { cursor, limit: 5000 } : { limit: 5000 },
    );
    rows.push(...page.rows.map((r) => r[0]));
    cursor = page.cursor;
  }
  console.log(`${rows.length} items`);
  const existing = (await client.call("collections.list")).collections;
  const filed: CollectionID[] = existing.map((c) => c.id);
  while (filed.length < 20) {
    const made = await client.call("collections.create", { name: `Cost ${filed.length + 1}` });
    filed.push(made.collection.id);
  }
  /** Leaves the newest `inbox` items in no collection and spreads the rest over 20. */
  const leave = async (inbox: number) => {
    const newest = new Set(rows.slice(0, inbox));
    for (const [i, id] of filed.entries()) {
      const mine = rows.filter((_, n) => n >= inbox && n % filed.length === i);
      for (const part of chunk(mine, 5000)) {
        await client.call("collections.addItems", { id, itemIds: part });
      }
      const { rows: inIt } = await client.call("items.query", {
        filter: { collectionIds: [id] },
        limit: 5000,
      });
      const itemIds = inIt.map((r) => r[0]).filter((r) => newest.has(r));
      if (itemIds.length > 0) await client.call("collections.removeItems", { id, itemIds });
    }
  };
  for (const inbox of [40, Math.min(3000, rows.length >> 1), rows.length - 300]) {
    await leave(inbox);
    const library = new LibraryStore(client);
    await library.start();
    await new Promise((r) => setTimeout(r, 1500));
    core.asked.length = 0;
    const sorting = new Sorting(library);
    const from = performance.now();
    sorting.start();
    await until(() => sorting.getSnapshot().current !== null, "the first save", 120_000);
    const first = performance.now() - from;
    await until(() => sorting.getSnapshot().current?.settled === true, "the first offer", 120_000);
    const offer = performance.now() - from;
    const whole = await until(() => sorting.getSnapshot().ahead.length >= 2, "two ahead", 120_000);
    console.log(
      `\nSort, ${inbox} in the Inbox: the first save after ${first.toFixed(0)} ms, its offer after ${offer.toFixed(0)}, two more ready after ${(offer + whole).toFixed(0)}`,
    );
    console.log(`  asked: ${spent(core)}`);
    const steps: number[] = [];
    const ready: number[] = [];
    let late = 0;
    for (let i = 0; i < 12; i++) {
      const { current } = sorting.getSnapshot();
      if (!current?.settled) late++;
      const to = filed[i % filed.length] as CollectionID;
      const pressed = performance.now();
      const done = sorting.settle({ collectionId: to }, (id) => addToCollection(client, to, [id]));
      steps.push(performance.now() - pressed);
      await done;
      await until(
        () => {
          const s = sorting.getSnapshot();
          return s.current?.settled === true && s.ahead.length >= 2;
        },
        "the next",
        120_000,
      );
      ready.push(performance.now() - pressed);
      // One a second and a half is a fast person.
      await new Promise((r) => setTimeout(r, Math.max(0, 1500 - (performance.now() - pressed))));
    }
    console.log(
      `  a key takes ${at(steps, 0.5).toFixed(1)} ms (most ${Math.max(...steps).toFixed(1)}); two are ready behind it again after ${at(ready, 0.5).toFixed(0)} ms (most ${Math.max(...ready).toFixed(0)}); ${late} of 12 came up without their offer`,
    );
    console.log(`  asked, for 12: ${spent(core)}`);
    sorting.dispose();
    library.dispose();
  }

  const library = new LibraryStore(client);
  await library.start();
  await new Promise((r) => setTimeout(r, 1500));
  for (const days of [0, 45]) {
    core.asked.length = 0;
    const place = rediscover(library, () => days, new Map());
    const from = performance.now();
    place.open();
    const done = () => place.getSnapshot().status === "ready";
    await until(
      () => done() && (place.getSnapshot().current !== null || place.getSnapshot().young !== null),
      "the first",
      120_000,
    );
    const first = performance.now() - from;
    await until(
      () => {
        const s = place.getSnapshot();
        return s.of === 0 || s.ahead.length + 1 >= s.of;
      },
      "the set",
      120_000,
    );
    const { of, young } = place.getSnapshot();
    console.log(
      `\nRediscover, ${days} days from now: the first after ${first.toFixed(0)} ms, the set of ${of} after ${(performance.now() - from).toFixed(0)}${young ? ` ("${young}")` : ""}`,
    );
    console.log(`  asked: ${spent(core)}`);
    place.dispose();
  }
  library.dispose();
  console.log(
    `\nlibrary of ${info.itemCount}; load ${loadavg()[0]?.toFixed(0)} on ${cpus().length} cores`,
  );
}

// ------------------------------------------------------------------------- main

if (!existsSync(args.core)) {
  console.error(`no core at ${args.core}: build it first (see the top of this file)`);
  process.exit(2);
}
const scratch = mkdtempSync(join(tmpdir(), "squurl-choosing-"));
if (args.keep !== undefined) mkdirSync(args.keep, { recursive: true });
let core: Core | undefined;
try {
  const own = join(args.keep ?? scratch, "Choosing.squurllibrary");
  core = await openCore(args.cost ?? own, scratch);
  if (args.cost !== undefined) await cost(core);
  else {
    const pictures = await addPictures(core);
    const made = (await core.client.call("collections.list")).collections;
    const collections = new Map<string, CollectionID>();
    for (const theme of [...new Set(pictures.map((p) => p.theme))].sort()) {
      const collection =
        made.find((c) => c.name === theme) ??
        (await core.client.call("collections.create", { name: theme })).collection;
      collections.set(theme, collection.id);
      const ids = pictures.filter((p) => p.theme === theme).map((p) => p.id);
      await addToCollection(core.client, collection.id, ids);
    }
    console.log(
      `${pictures.length} pictures in ${collections.size} collections, compared by the real core`,
    );
    const near = await measure(core, pictures, collections);
    offers(pictures, near);
    order(pictures, near);
    const library = new LibraryStore(core.client);
    await library.start();
    await sortReally(core, library, pictures, collections);
    await week(library, pictures, near);
    library.dispose();
  }
} finally {
  await core?.close();
  rmSync(scratch, { recursive: true, force: true });
}
