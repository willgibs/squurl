import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardEngine, type BoardEvent, type EngineOptions, GATHER_MS } from "./engine.ts";
import type { NodeID } from "./model.ts";
import type { BoardOp } from "./ops.ts";
import { MemoryBoard, Refusal } from "./testing/core.ts";
import { adding, int, nid, randomOps, rng, thing, words } from "./testing/gen.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const move = (id: string, x: number): BoardOp => ({ op: "set", id: nid(id), set: { x } });
const x = (engine: BoardEngine, id: string) => engine.doc.get(nid(id))?.x;

/** A page on a board in memory, whose answers and events wait until they are let through. */
function page(core: MemoryBoard, over: Partial<EngineOptions> = {}) {
  const calls: { ops: BoardOp[]; answer(): void; lose(): void; refuse(e: unknown): void }[] = [];
  const events: BoardEvent[] = [];
  core.subscribe((e) => events.push(e));
  const engine = new BoardEngine(core.get(), {
    send: ({ ops }) =>
      new Promise((resolve, reject) => {
        calls.push({
          ops,
          answer: () => {
            try {
              resolve(core.applyOps(ops));
            } catch (e) {
              reject(e);
            }
          },
          // The core did it, and the connection went before the answer came.
          lose: () => {
            core.applyOps(ops);
            reject(new Refusal("APP_NOT_RUNNING", undefined, true));
          },
          refuse: reject,
        });
      }),
    read: async () => core.get(),
    newID: () => nid("mine"),
    ...over,
  });
  const deliver = (n = events.length) => {
    for (const e of events.splice(0, n)) engine.receive(e);
  };
  return { engine, calls, events, deliver };
}
const tick = () => vi.advanceTimersByTimeAsync(0);

describe("a gesture", () => {
  it("shows at once, is one command, and stays shown until the board holds it", async () => {
    const core = new MemoryBoard([thing("a"), thing("b")]);
    const { engine, calls, deliver } = page(core);
    const seen: number[] = [];
    engine.subscribe(() => seen.push(x(engine, "a") as number));
    engine.change("move", [move("a", 50), move("b", 60)]);
    expect(x(engine, "a")).toBe(50);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.ops).toEqual([move("a", 50), move("b", 60)]);
    calls[0]?.answer();
    await tick();
    deliver();
    expect(engine.unanswered).toBe(0);
    expect(engine.rev).toBe(2);
    // Never back to 0 in between, and nothing said twice.
    expect(seen).toEqual([50]);
  });

  it("waits for the one before it, so they arrive in order", async () => {
    const core = new MemoryBoard([thing("a")]);
    const { engine, calls } = page(core);
    engine.change("add", [adding(thing("n", { x: 1 }))]);
    engine.change("move", [move("n", 2)]);
    expect(calls).toHaveLength(1);
    expect(x(engine, "n")).toBe(2);
    calls[0]?.answer();
    await tick();
    expect(calls).toHaveLength(2);
    calls[1]?.answer();
    await tick();
    expect(core.doc.get(nid("n"))?.x).toBe(2);
  });

  it("gathers key presses on the same things, and sends them before anything else", async () => {
    const core = new MemoryBoard([thing("a"), thing("b")]);
    const { engine, calls } = page(core);
    for (const at of [1, 2, 3]) {
      engine.change("move", [move("a", at)], { gather: true });
      await vi.advanceTimersByTimeAsync(GATHER_MS - 1);
    }
    expect(x(engine, "a")).toBe(3);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls.map((c) => c.ops)).toEqual([[move("a", 3)]]);
    calls[0]?.answer();
    await tick();
    // Another selection, or another kind of change, ends the gathering.
    engine.change("move", [move("a", 4)], { gather: true });
    engine.change("move", [move("b", 5)], { gather: true });
    expect(calls[1]?.ops).toEqual([move("a", 4)]);
    calls[1]?.answer();
    const done = vi.fn();
    void engine.settled().then(done);
    await tick();
    expect(calls[2]?.ops).toEqual([move("b", 5)]);
    expect(done).not.toHaveBeenCalled();
    calls[2]?.answer();
    await tick();
    expect(done).toHaveBeenCalled();
  });
});

describe("words that two change at once", () => {
  const typed: BoardOp = {
    op: "set",
    id: nid("a"),
    set: { text: { text: "mine" } },
    expect: { text: { text: "before" } },
  };
  it("are both on the board: the other's in their place, those typed here under them", async () => {
    const core = new MemoryBoard([thing("a", { y: 100, h: 40, text: words("before") })]);
    const parted = vi.fn();
    const refused = vi.fn();
    const { engine, calls, deliver } = page(core, { parted, refused });
    core.applyOps([{ op: "set", id: nid("a"), set: { text: { text: "theirs" } } }], "agent");
    engine.change("words", [typed]);
    calls[0]?.answer();
    await tick();
    calls[1]?.answer();
    await tick();
    deliver();
    expect(core.doc.get(nid("a"))?.text?.text).toBe("theirs");
    expect(core.doc.get(nid("mine"))).toMatchObject({ y: 156, text: { text: "mine" } });
    expect([...engine.doc.nodes.values()]).toEqual([...core.doc.nodes.values()]);
    expect(parted).toHaveBeenCalledOnce();
    expect(refused).not.toHaveBeenCalled();
  });
  it("are simply written when nobody else has touched them", async () => {
    const core = new MemoryBoard([thing("a", { text: words("before") })]);
    const { engine, calls } = page(core);
    engine.change("words", [typed]);
    calls[0]?.answer();
    await tick();
    expect(engine.doc.get(nid("a"))?.text?.text).toBe("mine");
    expect(calls).toHaveLength(1);
  });
});

describe("changes from elsewhere", () => {
  it("come in under a gesture on its way: other fields are kept, the same one waits", async () => {
    const core = new MemoryBoard([thing("a")]);
    const { engine, calls, deliver } = page(core);
    engine.change("move", [move("a", 50)]);
    core.applyOps([{ op: "set", id: nid("a"), set: { x: 7, w: 300 } }], "agent");
    deliver();
    expect(engine.doc.get(nid("a"))).toMatchObject({ x: 50, w: 300 });
    calls[0]?.answer();
    await tick();
    expect(engine.doc.get(nid("a"))).toMatchObject({ x: 50, w: 300 });
    expect(engine.doc.get(nid("a"))).toEqual(core.doc.get(nid("a")));
  });

  it("win when they come after a gesture whose event is here and whose answer is not", async () => {
    const core = new MemoryBoard([thing("a")]);
    let answer = () => {};
    const { engine, deliver } = page(core, {
      send: ({ ops }) => {
        const said = core.applyOps(ops);
        return new Promise((resolve) => {
          answer = () => resolve(said);
        });
      },
    });
    engine.change("move", [move("a", 50)]);
    core.applyOps([move("a", 99)], "agent");
    deliver();
    expect(x(engine, "a")).toBe(99);
    answer();
    await tick();
    expect(x(engine, "a")).toBe(99);
    expect(engine.unanswered).toBe(0);
  });

  it("wait for the one before them; an answer may overtake an event", async () => {
    const core = new MemoryBoard([thing("a"), thing("b")]);
    const { engine, calls, events, deliver } = page(core);
    const read = vi.spyOn(core, "get");
    engine.change("move", [move("a", 50)]);
    core.applyOps([move("b", 5)], "agent");
    calls[0]?.answer();
    await tick();
    expect(engine.rev).toBe(1);
    expect(x(engine, "a")).toBe(50);
    deliver();
    expect(events).toEqual([]);
    expect(engine.rev).toBe(3);
    expect(x(engine, "b")).toBe(5);
    await vi.advanceTimersByTimeAsync(2000);
    expect(read).not.toHaveBeenCalled();
  });

  it("missed for good, or too many for an event: the board is read again", async () => {
    const core = new MemoryBoard([thing("a"), thing("b")]);
    const { engine, events, deliver } = page(core);
    core.applyOps([move("a", 1)], "agent");
    events.length = 0;
    core.applyOps([move("b", 2)], "agent");
    deliver();
    expect(x(engine, "b")).toBe(0);
    await vi.advanceTimersByTimeAsync(300);
    expect([x(engine, "a"), x(engine, "b"), engine.rev]).toEqual([1, 2, 3]);

    core.applyOps([move("a", 9)], "agent");
    const e = events.splice(0)[0] as BoardEvent;
    engine.receive({ ...e, nodes: [], items: [], truncated: true });
    await tick();
    expect(x(engine, "a")).toBe(9);
  });

  it("tell the view who did it, and prune the selection", () => {
    const core = new MemoryBoard([thing("a"), thing("b")]);
    const { engine, events } = page(core);
    engine.select([nid("a"), nid("b")]);
    const seen: unknown[] = [];
    engine.subscribe((e) => seen.push([e.origin, e.by, e.selection]));
    core.applyOps([{ op: "remove", id: nid("a") }], "agent");
    engine.receive(events[0] as BoardEvent, "Claude");
    expect(seen).toEqual([["elsewhere", "Claude", true]]);
    expect([...engine.selection]).toEqual(["b"]);
  });

  it("say when the board itself is gone", () => {
    const gone = vi.fn();
    const { engine } = page(new MemoryBoard([thing("a")]), { gone });
    engine.receive({
      rev: 2,
      previousRev: 1,
      nodes: [],
      removedIds: [],
      items: [],
      truncated: false,
    });
    expect(gone).toHaveBeenCalledOnce();
    expect(engine.change("move", [move("a", 1)])).toBe(false);
  });
});

describe("a gesture the core refuses", () => {
  it("is sent again without the things that were removed meanwhile", async () => {
    const refused = vi.fn();
    const core = new MemoryBoard([thing("a"), thing("b"), thing("f", { frame: { title: "" } })]);
    const { engine, calls } = page(core, { refused });
    engine.change("move", [
      move("a", 50),
      { op: "set", id: nid("b"), set: { x: 60, frameId: nid("f") } },
    ]);
    core.applyOps(
      [
        { op: "remove", id: nid("a") },
        { op: "remove", id: nid("f") },
      ],
      "agent",
    );
    calls[0]?.answer();
    await tick();
    calls[1]?.answer();
    await tick();
    calls[2]?.answer();
    await tick();
    expect(calls[2]?.ops).toEqual([move("b", 60)]);
    expect(core.doc.get(nid("b"))).toMatchObject({ x: 60 });
    expect(refused).not.toHaveBeenCalled();
  });

  it("is taken back when it is refused for itself, and what followed it still goes", async () => {
    const refused = vi.fn();
    const core = new MemoryBoard([thing("a"), thing("b")]);
    const { engine, calls } = page(core, { refused });
    engine.change("move", [move("a", 50)]);
    engine.change("move", [move("b", 60)]);
    const error = new Refusal("CONFLICT", { reason: "in_trash" });
    calls[0]?.refuse(error);
    await tick();
    expect([x(engine, "a"), x(engine, "b")]).toEqual([0, 60]);
    expect(refused).toHaveBeenCalledWith({ kind: "move", ops: [move("a", 50)] }, error);
    calls[1]?.answer();
    await tick();
    expect(core.doc.get(nid("b"))?.x).toBe(60);
  });
});

describe("words typed into a text that someone removes", () => {
  it("are kept as a text of their own", async () => {
    const core = new MemoryBoard([thing("t", { x: 7, text: words("Before") })]);
    const { engine, calls, deliver } = page(core);
    engine.change("words", [{ op: "set", id: nid("t"), set: { text: { text: "Mine" } } }]);
    core.applyOps([{ op: "remove", id: nid("t") }], "agent");
    calls[0]?.answer();
    await tick();
    calls[1]?.answer();
    await tick();
    deliver();
    expect([...core.doc.nodes.values()]).toMatchObject([
      { id: "mine", x: 7, text: { text: "Mine" } },
    ]);
    expect(engine.doc.paint).toEqual(["mine"]);
  });
});

describe("a connection that goes", () => {
  it("sends a gesture again that never arrived", async () => {
    const core = new MemoryBoard([thing("a")]);
    const { engine, calls } = page(core);
    engine.change("move", [move("a", 50)]);
    calls[0]?.refuse(new Refusal("APP_NOT_RUNNING", undefined, true));
    await vi.advanceTimersByTimeAsync(600);
    calls[1]?.answer();
    await tick();
    expect(core.doc.get(nid("a"))?.x).toBe(50);
  });

  it("does not repeat one whose answer was lost, over what came after it", async () => {
    const core = new MemoryBoard([thing("a")]);
    const { engine, calls, deliver } = page(core);
    engine.change("move", [move("a", 50)]);
    calls[0]?.lose();
    await tick();
    deliver();
    core.applyOps([move("a", 99)], "agent");
    deliver();
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toHaveLength(1);
    expect(x(engine, "a")).toBe(99);
    expect(engine.unanswered).toBe(0);
  });

  it("takes an add that turns out to be there for done", async () => {
    const core = new MemoryBoard([thing("a")]);
    const refused = vi.fn();
    const { engine, calls } = page(core, { refused });
    engine.change("add", [adding(thing("n")), move("a", 3)]);
    calls[0]?.lose();
    core.applyOps([move("a", 9)], "agent");
    await vi.advanceTimersByTimeAsync(600);
    calls[1]?.answer();
    await tick();
    expect(engine.doc.nodes.size).toBe(2);
    // What is left of it goes again: nothing here can tell that the core had done that too.
    expect(calls[2]?.ops).toEqual([move("a", 3)]);
    calls[2]?.answer();
    await tick();
    expect(refused).not.toHaveBeenCalled();
    expect(engine.unanswered).toBe(0);
  });
});

describe("two people and an agent at once, over a slow and careless line", () => {
  // Answers and events late, out of step and now and then lost; every page must end as the core.
  it.each(Array.from({ length: 100 }, (_, i) => i + 1))(
    "ends the same everywhere (%i)",
    async (seed) => {
      const r = rng(seed);
      const core = new MemoryBoard([
        thing("a"),
        thing("b"),
        thing("f", { frame: { title: "" }, w: 400 }),
      ]);
      let ids = 0;
      const newID = () => nid(`n${seed}-${ids++}`) as NodeID;
      let calm = false;
      const late = () => new Promise((done) => setTimeout(done, calm ? 0 : int(r, 0, 40)));
      const adds = new Map<NodeID, number>();
      const repeated: NodeID[] = [];
      const pages = [0, 1].map(() => {
        const heard = new Set<number>();
        const engine: BoardEngine = new BoardEngine(core.get(), {
          send: async ({ ops }) => {
            const heardThen = new Set(heard);
            await late();
            if (!calm && r() < 0.1) throw new Refusal("LIBRARY_LOCKED", undefined, true);
            const answer = core.applyOps(ops);
            for (const op of ops) {
              if (op.op !== "add") continue;
              const id = op.node.id as NodeID;
              const before = adds.get(id);
              // Again only when nothing could say that it was there: its answer was lost, its event
              // had not come, and someone had removed it since.
              if (before !== undefined && heardThen.has(before)) repeated.push(id);
              adds.set(id, answer.board.rev);
            }
            await late();
            if (!calm && r() < 0.1) throw new Refusal("APP_NOT_RUNNING", undefined, true);
            return answer;
          },
          newID,
          read: async () => {
            await late();
            if (!calm && r() < 0.2) throw new Refusal("APP_NOT_RUNNING", undefined, true);
            const board = core.get();
            await late();
            return board;
          },
        });
        // Events keep their order, a frame or two behind, and one in twenty is lost.
        let line = Promise.resolve();
        core.subscribe((e) => {
          const lost = !calm && r() < 0.05;
          line = line.then(late).then(() => {
            if (lost) return;
            heard.add(e.rev);
            engine.receive(e);
          });
        });
        return engine;
      });
      for (let step = 0; step < 60; step++) {
        const who = int(r, 0, 2);
        const engine = pages[who];
        if (engine) {
          const ops = randomOps(r, engine.doc, newID);
          engine.change("move", ops, { gather: ops.every((op) => op.op === "set") && r() < 0.5 });
        } else {
          const ops = randomOps(r, core.doc, newID);
          try {
            core.applyOps(ops, "agent");
          } catch {
            // Two operations of its own that do not go together: refused whole.
          }
        }
        await vi.advanceTimersByTimeAsync(int(r, 0, 60));
      }
      calm = true;
      for (const engine of pages) engine.flush();
      await vi.advanceTimersByTimeAsync(120_000);
      core.applyOps([adding(thing("last"))], "agent");
      await vi.advanceTimersByTimeAsync(5_000);
      for (const engine of pages) {
        expect(engine.unanswered).toBe(0);
        expect(engine.rev).toBe(core.rev);
        expect(engine.doc.paint).toEqual(core.doc.paint);
        for (const [id, n] of core.doc.nodes) expect(engine.doc.get(id)).toEqual(n);
      }
      expect(repeated).toEqual([]);
    },
  );
});
