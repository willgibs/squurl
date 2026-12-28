import "@squurl/ui/styles.css";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useRef, useState } from "react";
import "../canvas.css";
import { placeAgain } from "@squurl/api/board-layout";
import { BoardEngine } from "../engine.ts";
import { type DrawItem, pictures } from "../faces.ts";
import type { Insets, Viewport } from "../geometry.ts";
import type { BoardNode, NodeID } from "../model.ts";
import type { BoardOp } from "../ops.ts";
import { BoardPicture } from "../picture.ts";
import { MemoryBoard } from "../testing/core.ts";
import { nid } from "../testing/gen.ts";
import { BoardView } from "../view.ts";
import {
  arrowsOnPictures,
  everything,
  greenRoom,
  greens,
  indigo,
  marks,
  references,
  type SampleBoard,
  takes,
  titled,
  titledFrames,
  vessels,
} from "./boards.ts";
import { srcOf, titleOf } from "./samples.ts";
import { markOf, WindowControls } from "./Window.tsx";

// Photographs make pictures too large to keep: only the stories without any are in the matrix. The
// index reads tags from this file as it stands, so they are written out, never made by a function.
export default { title: "Canvas/Board", tags: ["no-snap"] } satisfies Meta;
type Story = StoryObj;

/** What the interaction tests and the measurements read; stories only. */
export interface CanvasTestHooks {
  engine: BoardEngine;
  view: BoardView;
  core: MemoryBoard;
  frames: number[];
  sent: unknown[];
  opened: string[];
}
declare global {
  interface Window {
    __canvas?: CanvasTestHooks;
  }
}

/** Room for the controls that float over a board. */
const INSETS: Insets = { top: 76, right: 28, bottom: 92, left: 28 };
const BESIDE: Insets = { top: 84, right: 408, bottom: 110, left: 28 };

type Act = (h: CanvasTestHooks) => void | Promise<void>;
interface Props {
  board: () => SampleBoard;
  viewport?: Viewport | "fit";
  insets?: Insets;
  /** The app's controls around it; without them the board stands alone. */
  controls?: boolean;
  library?: readonly string[];
  agent?: string;
  /** Items in the Trash, or whose file is gone. */
  trashed?: readonly string[];
  missing?: readonly string[];
  /** Milliseconds each answer takes. */
  late?: number;
  /** A state reached through real events, so a picture shows it as a hand leaves it. */
  act?: Act;
  empty?: boolean;
}

function drawWith(missing: readonly string[]): DrawItem {
  const picture = pictures({
    src: srcOf,
    missing: (item) => missing.includes(item.id),
    mark: (item) =>
      item.trashedAt ? markOf("trash") : missing.includes(item.id) ? markOf("missing") : null,
  });
  // As the app will: its own cards for what has no picture.
  return (el, place) => {
    const { item } = place;
    if (item?.kind !== "note" && item?.kind !== "url") return picture(el, place);
    const card = document.createElement("div");
    card.className = "bw-card";
    if (item.kind === "note")
      card.textContent = "Glazes that sit still: matte, gray, one color to the foot.";
    else card.innerHTML = "<b>Type specimens to revisit</b><small>example.com</small>";
    el.append(card);
    return { update() {}, remove: () => card.remove() };
  };
}

function BoardStory(p: Props): ReactElement {
  const { board, viewport = "fit", insets = INSETS, controls, library, agent, act, late = 0 } = p;
  const { trashed = [], missing = [], empty } = p;
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<{ view: BoardView; name: string; core: MemoryBoard }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a story's props never change
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    host.dataset.settling = "";
    const made = board();
    const trashedAt = "2026-12-14T09:00:00.000Z";
    const core = new MemoryBoard(
      made.nodes,
      made.items.map((i) => (trashed.includes(i.id) ? { ...i, trashedAt } : i)),
    );
    const sent: unknown[] = [];
    const frames: number[] = [];
    const opened: string[] = [];
    const client = core.client(late);
    let n = 0;
    const engine = new BoardEngine(core.get(), {
      newID: () => nid(`new-${++n}`),
      read: client.read,
      send: (command) => {
        sent.push(command);
        return client.send(command);
      },
    });
    // The app's own Undo, which is the core's.
    const undo = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
      e.preventDefault();
      void engine.settled().then(() => (e.shiftKey ? core.redo() : core.undo()));
    };
    window.addEventListener("keydown", undo);
    const off = core.subscribe((e, by) => {
      setTimeout(() => engine.receive(e, by === "app" ? undefined : by), late);
    });
    const view = new BoardView(host, {
      engine,
      label: made.name,
      viewport,
      insets,
      draw: drawWith(missing),
      small: (item) => srcOf(item, 0),
      name: (item) => titleOf(item) ?? (item.kind === "note" ? "Note" : "Link"),
      open: (id) => opened.push(id),
      onFrame: (ms) => frames.push(ms),
    });
    const hooks = { engine, view, core, frames, sent, opened };
    window.__canvas = hooks;
    setOpen({ view, name: made.name, core });
    let gone = false;
    void (async () => {
      await settled(view.root);
      await act?.(hooks);
      await settled(view.root);
      if (!gone) delete host.dataset.settling;
    })();
    return () => {
      gone = true;
      off();
      window.removeEventListener("keydown", undo);
      view.destroy();
      engine.close();
    };
  }, []);
  const tidy = (layout: "rows" | "columns" | "grid") =>
    open && arrange(open.view, open.core, layout);
  return (
    <div style={{ position: "fixed", inset: 0 }}>
      <div ref={ref} style={{ position: "absolute", inset: 0 }} />
      {empty && (
        <div className="bw-empty" style={{ right: library ? 392 : 0 }}>
          <b>Drag something here</b>
          From the library, the Finder or your browser.
          <br />
          Or press T and start with words.
        </div>
      )}
      {controls && open && (
        <WindowControls
          view={open.view}
          name={open.name}
          tidy={tidy}
          {...(library ? { library } : {})}
          {...(agent ? { agent } : {})}
        />
      )}
    </div>
  );
}

/** `boards.arrange`, near enough for a story. */
function arrange(view: BoardView, core: MemoryBoard, layout: "rows" | "columns" | "grid"): void {
  const { selection } = window.__canvas?.engine ?? { selection: new Set<NodeID>() };
  const things = [...selection]
    .flatMap((id) => core.doc.get(id) ?? [])
    .filter((n) => n.item || n.color);
  const shapes = things.map((n) => {
    const item = core.doc.itemOf(n);
    const ratio = item && item.height > 0 ? item.width / item.height : n.w / n.h;
    return { ratio, area: n.w * n.h };
  });
  const { boxes } = placeAgain(layout, shapes, things, 16);
  core.applyOps(things.map((n, i): BoardOp => ({ op: "set", id: n.id, set: { ...boxes[i] } })));
  view.root.focus();
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Every thing is in the page and every picture has loaded, or failed. */
async function settled(root: HTMLElement): Promise<void> {
  for (let i = 0; i < 900; i++) {
    await frame();
    if ("mounting" in root.dataset) continue;
    const waiting = [...root.querySelectorAll<HTMLImageElement>("img.sq-picture")];
    if (waiting.every((img) => img.complete)) break;
  }
  await frame();
}

// --- a hand, for states only a hand can make ---

type At = { clientX: number; clientY: number };
function pointer(target: Element, type: string, at: At, more: PointerEventInit = {}): void {
  target.dispatchEvent(
    new PointerEvent(type, {
      ...at,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      bubbles: true,
      cancelable: true,
      ...more,
    }),
  );
}
const middleOfEl = (el: Element): At => {
  const r = el.getBoundingClientRect();
  return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
};
const find = (root: Element, what: string) => root.querySelector(what) as Element;
const node = (root: Element, id: string) => find(root, `.sq-node[data-node-id="${id}"]`);

/** Presses on something, moves in steps and holds there. */
async function holdAt(root: HTMLElement, target: Element, dx: number, dy: number, more = {}) {
  const from = middleOfEl(target);
  pointer(target, "pointerdown", from, more);
  for (const k of [0.3, 0.7, 1, 1]) {
    pointer(
      root,
      "pointermove",
      { clientX: from.clientX + dx * k, clientY: from.clientY + dy * k },
      more,
    );
    await frame();
  }
  // The last few px of a stop ease in.
  for (let i = 0; i < 12; i++) await frame();
  return { clientX: from.clientX + dx, clientY: from.clientY + dy };
}

const select =
  (...ids: string[]): Act =>
  ({ engine, view }) => {
    engine.select(ids.map(nid));
    view.root.focus();
  };

const full = { layout: "fullscreen" } as const;
const story = (props: Props): Story => ({
  parameters: full,
  render: () => <BoardStory {...props} />,
});

const SHELF = [
  "cma-680110",
  "met-422002",
  "aic-6488",
  "aic-13496",
  "met-446648",
  "aic-46247",
  "aic-25201",
  "cma-159058",
  "met-447013",
  "met-447014",
  "met-441755",
  "aic-154235",
  "cma-153760",
  "aic-25192",
  "met-337306",
  "aic-26735",
  "met-267087",
  "aic-8499",
];

// --- the design's pictures (boards-1), by their numbers ---

/** 01: covers in the list, drawn by the board's own code from what the core lists. */
export const Covers: Story = {
  parameters: full,
  render: () => (
    <div className="bw-covers">
      {[indigo(), vessels(), greens(), greenRoom(), marks()].map((b) => (
        <Cover key={b.name} board={b} />
      ))}
    </div>
  ),
};
function Cover({ board }: { board: SampleBoard }): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    const size = { w: host.clientWidth, h: host.clientHeight };
    const picture = new BoardPicture(host, { draw: drawWith([]), size });
    picture.show(board.nodes, board.items);
    return () => picture.destroy();
  }, [board]);
  return <div className="bw-cover" ref={ref} />;
}

/** 03: a board the core just made from seven chosen pictures. */
export const JustMade = story({ board: vessels, controls: true });
/** 04: a full board with its controls. */
export const Full = story({ board: indigo, controls: true });
/** 05: the same board left alone. */
export const LeftAlone = story({ board: indigo });
/** 06: one picture chosen. Corners resize, edges crop. */
export const Selected = story({
  board: () => indigo({ wave: false }),
  controls: true,
  viewport: { zoom: 0.8, x: -388, y: 100 },
  act: select("crane"),
});
/** 07: several chosen, dropped anyhow. Tidy Up is in the bar. */
export const Several = story({
  board: greens,
  controls: true,
  viewport: { zoom: 0.78, x: 112, y: 98 },
  act: select(...greens().nodes.map((n) => n.id)),
});
/** 07, tidied: the same eight in even rows. */
export const Tidied = story({
  board: greens,
  controls: true,
  act: async (h) => {
    await select(...greens().nodes.map((n) => n.id))(h);
    arrange(h.view, h.core, "rows");
    await new Promise((r) => setTimeout(r, 50));
    h.view.fit(false);
    await Promise.all(h.view.root.getAnimations({ subtree: true }).map((a) => a.finished));
  },
});
/** 08a: a picture on its way from the library takes its place under the crane. */
export const FromTheLibrary = story({
  board: () => indigo({ frame: false, wave: false }),
  controls: true,
  library: SHELF,
  insets: BESIDE,
  act: async ({ view }) => {
    await frame();
    const from = find(document.body, '[data-sample="cma-680110"]');
    const crane = middleOfEl(node(view.root, "crane"));
    const bottom = node(view.root, "crane").getBoundingClientRect().bottom;
    pointer(from, "pointerdown", middleOfEl(from));
    for (const dy of [40, 60, 72, 72]) {
      const at = { clientX: crane.clientX + 8, clientY: bottom + dy };
      pointer(document.body, "pointermove", at);
      await frame();
    }
  },
});
/** 09: words being typed. */
export const Words = story({
  board: indigo,
  controls: true,
  viewport: { zoom: 1, x: 96, y: 128 },
  act: ({ view }) => {
    view.edit(nid("title"));
    const s = window.getSelection();
    s?.collapseToEnd();
  },
});
/** 10: an agent at work, its cursor on what it has in hand. */
export const AgentAtWork = story({
  board: greenRoom,
  controls: true,
  agent: "Claude",
  insets: { top: 92, right: 100, bottom: 104, left: 100 },
  act: async ({ core }) => {
    const n = core.doc.get(nid("now")) as BoardNode;
    core.applyOps([{ op: "remove", id: n.id }], "setup");
    core.activities.length = 0;
    await frame();
    core.applyOps([{ op: "add", node: n as Extract<BoardOp, { op: "add" }>["node"] }], "Claude");
    for (let i = 0; i < 34; i++) await frame();
  },
});
/** 11: an item in the Trash, one whose file is missing, one deleted forever. */
export const Gone = story({
  board: () => {
    const b = indigo({ frame: false });
    const nodes = b.nodes.map((n) => (n.id === "vats" ? { ...n, item: {} } : n));
    return { ...b, nodes };
  },
  controls: true,
  insets: { top: 76, right: 60, bottom: 96, left: 60 },
  trashed: ["cma-447759"],
  missing: ["met-813852"],
  act: select("vase"),
});
/** 12: nothing on it yet, the library open beside it. */
export const Empty = story({
  board: () => ({ name: "Untitled Board", nodes: [], items: [] }),
  controls: true,
  library: SHELF,
  insets: BESIDE,
  empty: true,
});
/** 15: a narrow window. */
export const Narrow = story({
  board: indigo,
  controls: true,
  viewport: { zoom: 0.6, x: 28, y: 122 },
});
/** 16: 1,204 pictures in fourteen frames, whose titles can still be read. */
export const VeryLarge = story({ board: () => everything(1204), controls: true });

/** Words with no color of their own, on pictures, colors and the bare board. */
export const OnPictures = story({ board: titled, viewport: { zoom: 1, x: 20, y: 90 } });
/** The titles of frames that lie on pictures and on a color. */
export const ArrowsOnPictures = story({
  board: arrowsOnPictures,
  viewport: { zoom: 1, x: 20, y: 60 },
});

/** The same as a whole, in the smallest window: the picture that is compared. */
export const ArrowsSmall: Story = {
  ...story({
    board: arrowsOnPictures,
    insets: { top: 20, right: 20, bottom: 20, left: 20 },
    // The shade on the busy picture comes once it has been looked at.
    act: async ({ view }) => {
      for (let i = 0; i < 600 && !view.root.querySelector(".sq-node__shade path"); i++)
        await frame();
    },
  }),
  tags: ["!no-snap", "snap-wide", "snap-width-720", "snap-height-460"],
};

export const FramesOnPictures = story({
  board: titledFrames,
  viewport: { zoom: 1, x: 20, y: 90 },
});

// --- what a hand does ---

const marksView: Viewport = { zoom: 1, x: 20, y: 90 };

/** Everything a board draws by itself, no pictures: words, colors, arrows, a frame, empty places. */
export const Marks: Story = {
  ...story({ board: marks, viewport: marksView }),
  tags: ["!no-snap", "snap-wide"],
};
/** Held between two colors: as far from each as they are from their neighbors. */
export const EqualGaps: Story = {
  ...story({
    board: marks,
    viewport: marksView,
    act: async ({ view }) => void (await holdAt(view.root, node(view.root, "c4"), 4, -3)),
  }),
  tags: ["!no-snap", "snap-wide"],
};
/** Several made larger together, from a corner of them all. */
export const ResizingSeveral: Story = {
  ...story({
    board: marks,
    viewport: marksView,
    act: async (h) => {
      await select("c0", "c1", "c2", "s")(h);
      await frame();
      await holdAt(h.view.root, find(h.view.root, '[data-handle="ne"]'), 60, -40);
    },
  }),
  tags: ["!no-snap", "snap-wide"],
};
/** An arrow chosen: its ends and the middle of its line. */
export const ArrowSelected: Story = {
  ...story({ board: marks, viewport: marksView, act: select("bowed") }),
  tags: ["!no-snap", "snap-wide"],
};
/** A thing over a frame that will hold it. */
export const IntoAFrame: Story = {
  ...story({
    board: marks,
    viewport: marksView,
    act: async ({ view }) => void (await holdAt(view.root, node(view.root, "c4"), 420, 0)),
  }),
  tags: ["!no-snap", "snap-wide"],
};
/** Focus moved with Tab: the thing that has it. */
export const KeyboardFocus: Story = {
  ...story({
    board: marks,
    viewport: marksView,
    act: async ({ view }) => {
      view.root.focus();
      for (let i = 0; i < 3; i++) {
        view.root.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
      }
      await frame();
    },
  }),
  tags: ["!no-snap", "snap-wide"],
};
/** A picture being cropped: the rest of it stays in sight. */
export const Cropping = story({
  board: () => indigo({ wave: false }),
  controls: true,
  viewport: { zoom: 0.8, x: -388, y: 100 },
  act: async ({ engine, view }) => {
    engine.select([nid("crane")]);
    view.startCrop();
    await frame();
    const at = await holdAt(view.root, find(view.root, '[data-handle="n"]'), 0, 150);
    pointer(view.root, "pointerup", at);
    await frame();
  },
});
/** A box drawn over the board. */
export const Marquee = story({
  board: greens,
  viewport: { zoom: 0.78, x: 112, y: 98 },
  act: async ({ view }) => {
    pointer(view.root, "pointerdown", { clientX: 1240, clientY: 780 });
    pointer(view.root, "pointermove", { clientX: 620, clientY: 330 });
    await frame();
    await frame();
  },
});

// --- for tests and measurements ---

/** The marks to work on, with a core that answers a little late. */
export const Playground = story({ board: marks, viewport: marksView, late: 30 });
/** The full board to work on. */
export const Workbench = story({ board: indigo, controls: true, late: 10 });
export const Large = story({ board: () => everything(300, true), controls: true });
export const Huge = story({ board: () => everything(5000, true), controls: true });

/** What each picture is for, under it: every shape, one kind and many, and Not This. */
export const Takes = story({ board: takes, controls: true });
/** The same laid out by the core's own rule, which keeps room for the captions. */
export const TakesInRows = story({ board: () => references("rows"), controls: true });
export const TakesInColumns = story({ board: () => references("columns"), controls: true });
export const TakesInAGrid = story({ board: () => references("grid"), controls: true });
