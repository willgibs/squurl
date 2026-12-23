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
//     --pictures <folder>   <id>.webp (or .jpg, .png); the workbench's museum pictures by default
//     --manifest <file>     { "pictures": [{ "id", "theme", "title"? }] }: the theme is the collection
//                           a picture belongs in; the museum's by default. Or a library as the mock
//                           is given one, { "items": [{ "file", "collections"?, "title" }] }: those
//                           in no collection are left out, as nobody has said where they belong
//     --sweep               also the settings around the ones in use: how many offers against how
//                           many right
//     --keep <folder>       keeps the library there, and uses it the next time: reading the pictures
//                           takes minutes, the rest does not
//
// The two sets a number is chosen on, each checked on the other: the museum's pictures (the default)
// and the sample library's:
//     --pictures "$PWD/apps/site/src/static/samples/full" \
//     --manifest packages/core-mock/src/sample/library.json
//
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
  ByLook,
  type FiledNear,
  LIKELY_MOST,
  OFFER,
  type OfferRule,
  SIMILAR_WITHIN,
  type Suggestion,
} from "../src/offers.ts";
import { Rediscover } from "../src/rediscover.ts";
import { Sorting } from "../src/sorting.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const { values: args } = parseArgs({
  options: {
    core: { type: "string", default: join(ROOT, "native/.build/debug/squurl") },
    pictures: { type: "string", default: join(ROOT, "apps/workbench/museum/full") },
    manifest: { type: "string", default: join(ROOT, "apps/workbench/museum/manifest.json") },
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
  /** The file's name, without its ending. */
  file: string;
  title: string;
  /** Every collection it belongs in; the first is its `theme`. */
  collections: readonly string[];
  theme: string;
}
type Given = Pick<Picture, "file" | "title" | "collections">;

function givenPictures(): Given[] {
  const given = JSON.parse(readFileSync(args.manifest, "utf8")) as {
    pictures?: { id: string; theme: string; title?: string }[];
    items?: { file: string; collections?: string[]; title: string }[];
  };
  const all = given.items
    ? given.items.map(({ file, title, collections = [] }) => ({ file, title, collections }))
    : (given.pictures ?? []).map(({ id, theme, title = id }) => ({
        file: id,
        title,
        collections: [theme],
      }));
  return all.filter((p) => p.collections.length > 0);
}

/** Adds every picture on a day of its own: 14 in the last ten days, the rest 45 to 845 days ago. */
async function addPictures(core: Core): Promise<Picture[]> {
  const given = givenPictures();
  const list = args.keep === undefined ? undefined : join(args.keep, "pictures.json");
  // Only what the core made is kept: where a picture belongs is read afresh.
  const kept = new Map<string, ItemID>(
    list && existsSync(list) ? (JSON.parse(readFileSync(list, "utf8")) as [string, ItemID][]) : [],
  );
  const files = new Map(readdirSync(args.pictures).map((f) => [f.replace(/\.[a-z]+$/, ""), f]));
  const next = random(1);
  const days = shuffled(given, next).map((p, i) => ({
    p,
    days: i < 14 ? Math.floor(next() * 10) : 45 + Math.floor(next() ** 1.1 * 800),
  }));
  days.sort((a, b) => b.days - a.days);
  const out: Picture[] = [];
  for (const { p, days: ago } of days) {
    let id = kept.get(p.file);
    if (id === undefined) {
      const file = files.get(p.file);
      if (!file) throw new Error(`no picture for ${p.file} in ${args.pictures}`);
      core.shift(-ago * DAY);
      const { outcomes } = await core.client.call("items.add", {
        inputs: [{ kind: "file", path: join(args.pictures, file), title: p.title.slice(0, 200) }],
      });
      const [added] = outcomes;
      if (added?.status !== "added") throw new Error(`${p.file}: ${JSON.stringify(added)}`);
      id = added.id;
      kept.set(p.file, id);
    }
    out.push({ ...p, id, theme: p.collections[0] as string });
  }
  core.shift(0);
  for (;;) {
    const { analysisPendingCount } = await core.client.call("library.info");
    if (analysisPendingCount === 0) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  if (list) writeFileSync(list, JSON.stringify([...kept]));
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
    // One that is in two collections is answered twice.
    const near = new Map<ItemID, Near>();
    for (const collection of collections.values()) {
      const res = await core.client.call("items.similar", {
        id,
        filter: { collectionIds: [collection] },
        limit: 200,
      });
      for (const [i, r] of res.rows.entries())
        near.set(r[0], { id: r[0], distance: res.distances[i] ?? 2 });
    }
    out.set(
      id,
      [...near.values()].sort((a, b) => a.distance - b.distance),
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
  /** One collection, another each time, does not exist yet: an offer for its pictures is wrong. */
  homeless?: boolean;
  /**
   * Three collections of four pictures each, and an Inbox with as many pictures for them as for
   * none.
   */
  young?: boolean;
  /** Nothing is filed at the start, and a collection is made when its first picture comes. */
  growing?: boolean;
}
const TRIALS: Trial[] = [
  { name: "50 in the Inbox, the rest filed", inbox: 50 },
  { name: "the same, one collection not made yet", inbox: 50, homeless: true },
  { name: "50 in the Inbox, 60 filed", inbox: 50, filed: 60 },
  { name: "30 in the Inbox, 30 filed", inbox: 30, filed: 30 },
  { name: "three collections of four, and 20 in the Inbox", inbox: 20, young: true },
  { name: "a library that starts with 70 in the Inbox", inbox: 70, growing: true },
];

type Decide = (filed: readonly FiledNear[], sizes: ReadonlyMap<CollectionID, number>) => Suggestion;

/** The rule, reading no farther than it asks to. */
const byLook =
  (rule: OfferRule = OFFER): Decide =>
  (filed, sizes) => {
    const look = new ByLook(sizes, rule);
    for (const f of filed) {
      if (f.distance > look.horizon) break;
      look.add(f);
    }
    return look.suggestion;
  };

/** To compare with: the nearest eight vote, the nearer the more, and three quarters decide. */
const vote: Decide = (filed) => {
  const voters = filed.slice(0, 8);
  const nearest = voters[0]?.distance ?? 2;
  const votes = new Map<CollectionID, { weight: number; backing: number }>();
  let all = 0;
  for (const f of voters) {
    const weight = Math.exp((nearest - f.distance) / 0.05);
    all += weight;
    for (const c of f.collectionIds) {
      const v = votes.get(c) ?? { weight: 0, backing: 0 };
      votes.set(c, { weight: v.weight + weight, backing: v.backing + 1 });
    }
  }
  const similar = new Set(
    voters.flatMap((f) => (f.distance <= SIMILAR_WITHIN ? f.collectionIds : [])),
  );
  const ranked = [...votes]
    .filter(([c]) => similar.has(c))
    .sort((a, b) => b[1].weight - a[1].weight);
  const [first, second] = ranked;
  const sure =
    first !== undefined &&
    voters.length >= 5 &&
    first[1].weight >= 0.75 * all &&
    first[1].backing >= 2 &&
    first[1].weight - (second?.[1].weight ?? 0) > 1e-9;
  return { offer: sure ? first[0] : null, likely: ranked.slice(0, LIKELY_MOST).map(([c]) => c) };
};

/** One picture that came up: what was said, and what would have been right. */
interface Answer {
  picture: ItemID;
  offered: boolean;
  /** The offer is one of its collections; and the first of them. */
  right: boolean;
  first: boolean;
  /** One of its collections exists; and is on the short list. */
  home: boolean;
  listed: boolean;
}

/** Sorts an Inbox many times over, filing each picture where it belongs. */
function play(
  trial: Trial,
  decide: Decide,
  pictures: readonly Picture[],
  near: ReadonlyMap<ItemID, readonly Near[]>,
  rounds = 120,
): Answer[] {
  const next = random(2);
  const by = new Map(pictures.map((p) => [p.id, p]));
  const names = [...new Set(pictures.flatMap((p) => p.collections))];
  const out: Answer[] = [];
  for (let round = 0; round < rounds; round++) {
    const order = shuffled(pictures, next);
    let inbox = order.slice(0, trial.inbox);
    let rest = order.slice(trial.inbox, trial.filed && trial.inbox + trial.filed);
    let made = new Set(names);
    if (trial.homeless) made.delete(names[round % names.length] as string);
    if (trial.growing) {
      rest = [];
      made = new Set();
    }
    if (trial.young) {
      const big = names.filter((n) => order.filter((p) => p.theme === n).length >= 6);
      made = new Set(shuffled(big, next).slice(0, 3));
      rest = [...made].flatMap((n) => order.filter((p) => p.theme === n).slice(0, 4));
      const others = order.filter((p) => !rest.includes(p));
      const own = others.filter((p) => made.has(p.theme)).slice(0, trial.inbox / 2);
      const none = others.filter((p) => !p.collections.some((c) => made.has(c)));
      inbox = shuffled([...own, ...none.slice(0, trial.inbox / 2)], next);
    }
    const filed = new Map<ItemID, CollectionID[]>();
    const sizes = new Map<CollectionID, number>();
    const file = (p: Picture) => {
      const ids = p.collections.filter((c) => made.has(c)) as CollectionID[];
      if (ids.length > 0) filed.set(p.id, ids);
      for (const id of ids) sizes.set(id, (sizes.get(id) ?? 0) + 1);
    };
    rest.forEach(file);
    const left = new Set(inbox.map((p) => p.id));
    // Every second round comes in the order Sort brings them in, the other as they were saved.
    const alike = round % 2 === 0;
    for (let p = inbox[0]; p !== undefined; ) {
      left.delete(p.id);
      const around = near.get(p.id) ?? [];
      const { offer, likely } = decide(
        around.flatMap((n) => {
          const collectionIds = filed.get(n.id);
          return collectionIds ? [{ distance: n.distance, collectionIds }] : [];
        }),
        sizes,
      );
      const homes = p.collections.filter((c) => made.has(c));
      out.push({
        picture: p.id,
        offered: offer !== null,
        right: offer !== null && homes.includes(offer),
        first: offer !== null && homes[0] === offer,
        home: homes.length > 0,
        listed: likely.some((c) => homes.includes(c)),
      });
      if (trial.growing) for (const c of p.collections) made.add(c);
      file(p);
      const [saved] = left;
      const following = (alike ? around.find((n) => left.has(n.id))?.id : undefined) ?? saved;
      p = following && by.get(following);
    }
  }
  return out;
}

const count = (answers: readonly Answer[], is: (a: Answer) => boolean) =>
  answers.reduce((n, a) => n + (is(a) ? 1 : 0), 0);

/**
 * How far "right when offered" may be off, 9 times in 10: the same with the pictures drawn anew
 * from these, since the same picture comes up in many rounds and is wrong in all of them.
 */
function between(answers: readonly Answer[]): string {
  const by = new Map<ItemID, { offers: number; right: number }>();
  for (const a of answers) {
    const p = by.get(a.picture) ?? { offers: 0, right: 0 };
    by.set(a.picture, {
      offers: p.offers + (a.offered ? 1 : 0),
      right: p.right + (a.right ? 1 : 0),
    });
  }
  const all = [...by.values()];
  const next = random(5);
  const shares = Array.from({ length: 1000 }, () => {
    const drawn = all.map(() => all[Math.floor(next() * all.length)] as (typeof all)[number]);
    return mean(drawn.map((p) => p.right)) / Math.max(1e-9, mean(drawn.map((p) => p.offers)));
  });
  return `${Math.round(100 * at(shares, 0.05))} to ${Math.round(100 * at(shares, 0.95))}`;
}

function offers(pictures: readonly Picture[], near: ReadonlyMap<ItemID, readonly Near[]>): void {
  console.log(
    "\nOffers: made; right when made (9 times in 10 it is between), and the picture's first collection; one of its collections on the short list",
  );
  const row = (name: string, decide: Decide, trial: Trial) => {
    const all = play(trial, decide, pictures, near);
    const offered = count(all, (a) => a.offered);
    const lost = all.filter((a) => !a.home);
    const none =
      lost.length > 0
        ? `, offered with no right one ${share(
            count(lost, (a) => a.offered),
            lost.length,
          )}`
        : "";
    const cell = (n: number, of: number) => share(n, of).padStart(4);
    console.log(
      `  ${name.padEnd(20)} ${cell(offered, all.length)}  ${cell(
        count(all, (a) => a.right),
        offered,
      )} (${between(all)}), first ${cell(
        count(all, (a) => a.first),
        offered,
      )}  ${cell(
        count(all, (a) => a.listed),
        count(all, (a) => a.home),
      )}${none}`,
    );
  };
  for (const trial of TRIALS) {
    console.log(` ${trial.name}`);
    row("the rule", byLook(), trial);
    row("a vote of eight", vote, trial);
  }
  if (!args.sweep) return;
  console.log("\nSettings around it (made / right, all six together, each counting the same)");
  const aparts = [1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.35, 1.4, 1.5];
  console.log(`  apart     ${aparts.map((a) => a.toFixed(2).padStart(10)).join("")}`);
  for (const within of [0.26, 0.28, 0.3, 0.32, 0.34, 0.36, 0.38]) {
    const cells = aparts.map((apart) => {
      const decide = byLook({ ...OFFER, near: within, apart });
      const each = TRIALS.map((trial) => {
        const all = play(trial, decide, pictures, near, 40);
        return {
          made: count(all, (a) => a.offered) / all.length,
          right: count(all, (a) => a.right) / all.length,
        };
      });
      const made = mean(each.map((e) => e.made));
      return `${share(made, 1)} /${share(mean(each.map((e) => e.right)), made).padStart(4)}`;
    });
    console.log(`  near ${within.toFixed(2)} ${cells.map((c) => c.padStart(10)).join("")}`);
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
  for (let round = 0; round < 3; round++) {
    const inbox = new Set(
      shuffled(pictures, next)
        .slice(0, 50)
        .map((p) => p.id),
    );
    for (const [name, id] of collections) {
      const inIt = pictures
        .filter((p) => p.collections.includes(name) && inbox.has(p.id))
        .map((p) => p.id);
      if (inIt.length > 0) await removeFromCollection(core.client, id, inIt);
    }
    const sorting = new Sorting(library);
    sorting.start();
    for (let first = true; ; first = false) {
      const snap = sorting.getSnapshot;
      if (!first && !snap().finished && !snap().current?.settled) tally.late++;
      await until(() => snap().finished || snap().current?.settled === true, "an offer");
      // A person looks for a moment.
      await new Promise((r) => setTimeout(r, 150));
      const { current } = snap();
      const picture = pictures.find((p) => p.id === current?.id);
      if (!current) break;
      if (!picture) {
        // In the library that was kept, and in none of these collections.
        sorting.next();
        continue;
      }
      const homes = picture.collections.map((c) => collections.get(c) as CollectionID);
      tally.all++;
      if (current.offer) tally.offers++;
      if (current.offer && homes.includes(current.offer.id)) tally.right++;
      if (current.likely.some((c) => homes.includes(c.id))) tally.listed++;
      const [home, ...others] = homes as [CollectionID, ...CollectionID[]];
      for (const other of others)
        await sorting.stay(other, true, (id) => addToCollection(core.client, other, [id]));
      await sorting.settle(home, (id) => addToCollection(core.client, home, [id]));
    }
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
      write: (kept) => {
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
      return s.young !== null || (s.current !== null && s.ahead.length + 1 >= s.of);
    }, "a set");
    const set: ItemID[] = [];
    while (!place.getSnapshot().end) {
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
      const done = sorting.settle(to, (id) => addToCollection(client, to, [id]));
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
    await until(
      () => place.getSnapshot().current !== null || place.getSnapshot().young !== null,
      "the first",
      120_000,
    );
    const first = performance.now() - from;
    await until(
      () => {
        const s = place.getSnapshot();
        return s.young !== null || s.ahead.length + 1 >= s.of;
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
    for (const { id } of (await core.client.call("collections.list")).collections)
      await core.client.call("collections.delete", { id });
    const collections = new Map<string, CollectionID>();
    for (const name of [...new Set(pictures.flatMap((p) => p.collections))].sort()) {
      const { collection } = await core.client.call("collections.create", { name });
      collections.set(name, collection.id);
      const ids = pictures.filter((p) => p.collections.includes(name)).map((p) => p.id);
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
