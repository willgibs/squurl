// Searches somebody kept (packages/app/src/searches): the offer, a kept one opened, changed and empty,
// one that asks for something deleted, and the sidebar with many of them. They are kept in the mock
// core as a person would keep them, over the museum library.
import { COLOR_WORDS } from "@squurl/api/search-words";
import type { ItemID, KeptSearch, SearchCondition, SearchID } from "@squurl/api/types";
import { App, type HostServices, type InitialState } from "@squurl/app";
import { samplePicture } from "@squurl/app/sample";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { type Condition, type SearchPicks, SearchPictures, searchQuery } from "@squurl/data";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { MUSEUM_BOARDS } from "../../museum/boards.ts";
import museum from "../../museum/library.json";
import { storyPreferences } from "./fakeHost.ts";

declare global {
  interface Window {
    /** For the tests: what another client, or the command line, would do. */
    __keptSearches?: {
      client: CoreClient;
      /** The commands the window has sent since it opened. */
      sent: string[];
    };
  }
}

/** The day it is, in the library and in the window: "this year" must hold all of it. */
const DAY = Date.UTC(2026, 10, 13, 9);
const CLOCK = { now: () => new Date(DAY), timeZone: "UTC", locale: "en-US" };

const FILES = new Map(museum.items.map((i) => [i.sourceUrl, i.file]));

const color = (word: string) => ({
  type: "color" as const,
  word,
  color: COLOR_WORDS.find(([w]) => w === word)?.[1] ?? 0,
});
const TEAL = color("teal");
const THIS_YEAR: Condition = { type: "added", range: "thisYear" };

/** What a kept search asks for, by the names the library has. */
interface Asks {
  words?: string;
  tags?: string[];
  colors?: string;
  range?: "this_year" | "last_30_days";
  /** The title of the picture it is for the like of. */
  like?: string;
  kinds?: ("url" | "image")[];
  untagged?: boolean;
}

const FOUR: [string, Asks][] = [
  ["Teal, this year", { colors: "teal", range: "this_year" }],
  ["Flower", { words: "flower" }],
  ["Like Folding Armchair", { like: "Folding Armchair" }],
  ["For the spring card", { colors: "red", range: "this_year" }],
];
const POSTERS: [string, Asks] = ["Poster art", { tags: ["poster"] }];
const ELEVEN: [string, Asks][] = [
  ...FOUR,
  POSTERS,
  ["Glass", { words: "glass" }],
  ["Last 30 days", { range: "last_30_days" }],
  ["Black lithographs", { colors: "black", tags: ["lithograph"] }],
  ["Untagged links", { untagged: true, kinds: ["url"] }],
  ["Yellow, for the shop window in the autumn", { colors: "yellow" }],
  ["Birds", { words: "bird" }],
];

interface Setup {
  searches: [string, Asks][];
  /** The kept search that shows, by its place among them. */
  open?: number;
  /** What the search field holds beside what was kept, or alone. */
  chips?: Condition[];
  words?: string;
  mode?: InitialState["mode"];
  /** A tag deleted after the searches were kept. */
  deleteTag?: string;
  /** The name of one that a newer Squurl wrote, with a condition this one does not know. */
  newer?: string;
}

interface Env {
  client: CoreClient;
  host: HostServices;
  initial: InitialState;
}

/** The picture each is known by since it was opened first, as the app chose it then. */
async function marksOf(client: CoreClient, ids: readonly SearchID[]): Promise<SearchPicks> {
  const { searches } = await client.call("searches.list", {});
  const pictures = new SearchPictures(client);
  let marks: SearchPicks = [];
  pictures.remember([], (picks) => {
    marks = picks;
  });
  pictures.follow(searches);
  for (const kept of searches) {
    if (kept.likeId || !ids.includes(kept.id)) continue;
    const query = searchQuery(kept, { ...CLOCK, now: CLOCK.now() });
    const { rows } = await client.call("items.query", { ...query, limit: 60 });
    pictures.found(
      kept.id,
      rows.map((r) => r[0]),
      true,
    );
    while (pictures.get(kept.id) === undefined) await new Promise((r) => setTimeout(r, 0));
  }
  pictures.dispose();
  return marks;
}

async function prepare(o: Setup): Promise<Env> {
  const library = new MockLibrary({
    library: { ...museum, boards: MUSEUM_BOARDS },
    startTime: DAY,
  });
  const core = createCoreClient(inProcessTransport(library.connect()));
  const sent: string[] = [];
  /** The mock core keeps no such condition, so its answers are made to say what the Mac's core says. */
  const asNewer = <S extends KeptSearch>(s: S): S =>
    s.name === o.newer
      ? { ...s, newer: true, filter: { ...s.filter, addedBefore: new Date(0).toISOString() } }
      : s;
  const client: CoreClient = {
    ...core,
    call: (async (command: string, ...rest: unknown[]) => {
      sent.push(command);
      const answer = await (core.call as (...args: unknown[]) => Promise<unknown>)(
        command,
        ...rest,
      );
      if (command !== "searches.list" || o.newer === undefined) return answer;
      const { searches, ...more } = answer as { searches: KeptSearch[] };
      return { ...more, searches: searches.map(asNewer) };
    }) as CoreClient["call"],
    subscribe: core.subscribe.bind(core),
  };
  window.__keptSearches = { client, sent };
  const { id } = await client.call("library.info", {});
  const { tags } = await client.call("tags.list", {});
  const { rows } = await client.call("items.query", { limit: 200 });
  const { items } = await client.call("items.get", { ids: rows.map((r) => r[0]) });
  const conditionsOf = (a: Asks): SearchCondition[] => [
    ...(a.like
      ? [{ type: "like" as const, id: items.find((i) => i.title === a.like)?.id as ItemID }]
      : []),
    ...(a.tags ?? []).flatMap((name) => {
      const tag = tags.find((t) => t.name === name);
      return tag ? [{ type: "tag" as const, id: tag.id }] : [];
    }),
    ...(a.kinds ? [{ type: "kinds" as const, kinds: a.kinds }] : []),
    ...(a.range ? [{ type: "added" as const, range: a.range }] : []),
    ...(a.colors ? [color(a.colors)] : []),
    ...(a.untagged ? [{ type: "untagged" as const }] : []),
  ];
  const ids: SearchID[] = [];
  for (const [name, asks] of o.searches) {
    const { search } = await client.call("searches.create", {
      name,
      conditions: conditionsOf(asks),
      ...(asks.words ? { words: asks.words } : {}),
    });
    ids.push(search.id);
  }
  const marks = await marksOf(client, ids);
  const gone = tags.find((t) => t.name === o.deleteTag);
  if (gone) await client.call("tags.delete", { id: gone.id });
  const open = o.open === undefined ? undefined : ids[o.open];
  sent.length = 0;
  return {
    client,
    host: {
      mediaUrl: (item, use, size) => {
        const file = FILES.get(item.sourceUrl ?? "");
        return file ? samplePicture(file, use, size) : undefined;
      },
      preferences: storyPreferences({ [`searches.marks:${id}`]: JSON.stringify(marks) }),
    },
    initial: {
      ...(o.mode ? { mode: o.mode } : {}),
      ...(open ? { view: `search:${open}` as const } : {}),
      ...(o.words ? { search: o.words } : {}),
      conditions: [
        ...(o.chips ?? []),
        // A tag that is deleted has no name any more, and its chip says so.
        ...(gone ? [{ type: "tag" as const, id: gone.id }] : []),
      ],
    },
  };
}

function KeptSearches(props: Setup): ReactElement {
  const [env, setEnv] = useState<Env | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a story is made once.
  useEffect(() => {
    void prepare(props).then(setEnv);
  }, []);
  if (!env) return <div data-settling="" />;
  return <App client={env.client} host={env.host} initial={env.initial} search={CLOCK} />;
}

export default {
  title: "App/Kept Searches",
  component: KeptSearches,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide", "no-snap"],
} satisfies Meta<typeof KeptSearches>;
type Story = StoryObj<typeof KeptSearches>;

/** A search that has found something, and nothing kept yet. */
export const Offered: Story = {
  args: { searches: [], chips: [TEAL, THIS_YEAR] },
  tags: ["!no-snap", "snap-height-500"],
};
export const Opened: Story = {
  args: { searches: FOUR, open: 0, chips: [TEAL, THIS_YEAR] },
};
/** With a chip more than it was kept with. */
export const Changed: Story = {
  args: { searches: FOUR, open: 0, chips: [TEAL, THIS_YEAR, { type: "kinds", kinds: ["image"] }] },
  tags: ["!no-snap", "snap-height-500"],
};
export const Many: Story = { args: { searches: ELEVEN, open: 1, words: "flower" } };
/** One beyond the first five is open. */
export const ManyLastOpen: Story = { args: { searches: ELEVEN, open: 10, words: "bird" } };
export const Empty: Story = {
  args: {
    searches: [...FOUR, ["Magenta lighthouses", { words: "lighthouse", colors: "magenta" }]],
    open: 4,
    words: "lighthouse",
    chips: [color("magenta")],
  },
};
export const DeletedTag: Story = {
  args: {
    searches: [...FOUR, ["Teal posters", { colors: "teal", tags: ["poster"] }]],
    open: 4,
    chips: [TEAL],
    deleteTag: "poster",
  },
  tags: ["!no-snap", "snap-height-500"],
};
/** A newer Squurl asked for more than this one can read. */
export const Newer: Story = {
  args: {
    searches: [...FOUR, ["Teal, wide", { words: "vase", colors: "teal" }]],
    open: 4,
    words: "vase",
    chips: [TEAL],
    newer: "Teal, wide",
  },
};
/** After the collections, each with what it finds now. */
export const Shelves: Story = {
  args: {
    searches: [
      ["Teal, this year", { colors: "teal", range: "this_year" }],
      ["For the spring card", { colors: "red", range: "this_year" }],
      ["Like Folding Armchair", { like: "Folding Armchair" }],
      POSTERS,
      ["Lighthouses", { words: "lighthouse" }],
    ],
    mode: "collections",
  },
};
/** The library as it opens, with none kept and with twenty. */
export const NoneKept: Story = { args: { searches: [] } };
export const TwentyKept: Story = {
  args: {
    searches: [
      ...ELEVEN,
      ...ELEVEN.slice(0, 9).map(([name, asks]): [string, Asks] => [`${name}, again`, asks]),
    ],
  },
};
/** One takes what is dropped on it, the others fill themselves. */
export const Takes: Story = { args: { searches: [...FOUR, POSTERS] } };
