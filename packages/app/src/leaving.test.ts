import { type CommandName, commandNames, commandTable } from "@squurl/api/commands";
import type { CoreClient } from "@squurl/core-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHANGES, onLeaving, watchChanges } from "./leaving.ts";

/** A core whose answers the test gives, in the order they were asked for. */
function core() {
  const asked: { command: CommandName; answer(): void; refuse(code?: string): void }[] = [];
  const client = {
    call: (command: CommandName) =>
      new Promise((answer, refuse) => {
        asked.push({
          command,
          answer: () => answer({}),
          refuse: (code) => refuse(code ? Object.assign(new Error("no"), { code }) : new Error()),
        });
      }),
    subscribe: () => () => {},
  } as unknown as CoreClient;
  return { asked, ...watchChanges(client) };
}

/** The page's field that has the keys; `left` is what leaving it does. */
const typing = (left: () => void) => vi.stubGlobal("document", { activeElement: { blur: left } });
const settled = async (p: Promise<unknown>) =>
  Promise.race([p.then(() => true), new Promise((r) => setTimeout(() => r(false), 30))]);

afterEach(() => vi.unstubAllGlobals());

describe("leaving", () => {
  it("knows exactly the commands that change the library", () => {
    expect([...CHANGES].sort()).toEqual(commandNames.filter((c) => commandTable[c].mutates).sort());
  });

  it("leaves the field in use, and waits until what that sends is answered", async () => {
    const { asked, client, leave } = core();
    typing(() => void client.call("items.update", {} as never));
    const left = leave(2000);
    expect(asked.map((a) => a.command)).toEqual(["items.update"]);
    expect(await settled(left)).toBe(false);
    asked[0]?.answer();
    expect(await left).toEqual([]);
  });

  it("waits for the change an answer sets going", async () => {
    const { asked, client, leave } = core();
    typing(() => {
      void client
        .call("tags.add", {} as never)
        .then(() => Promise.resolve())
        .then(() => client.call("tags.update", {} as never));
    });
    const left = leave(2000);
    asked[0]?.answer();
    expect(await settled(left)).toBe(false);
    expect(asked[1]?.command).toBe("tags.update");
    asked[1]?.answer();
    expect(await left).toEqual([]);
  });

  it("does not wait for what is only read", async () => {
    const { client, leave } = core();
    typing(() => void client.call("items.query", {} as never));
    expect(await leave(2000)).toEqual([]);
  });

  it("waits for a change that was under way before", async () => {
    const { asked, client, leave } = core();
    typing(() => {});
    void client.call("items.trash", {} as never);
    const left = leave(2000);
    expect(await settled(left)).toBe(false);
    asked[0]?.answer();
    expect(await left).toEqual([]);
  });

  it("says what was refused and what was not answered in time, and no word of what was typed", async () => {
    const { asked, client, leave } = core();
    typing(() => {
      client.call("items.update", { note: "secret" } as never).catch(() => {});
      client.call("tags.rename", { name: "secret" } as never).catch(() => {});
      client.call("boards.applyOps", {} as never).catch(() => {});
    });
    const left = leave(40);
    asked[0]?.refuse("LIBRARY_LOCKED");
    asked[1]?.refuse();
    expect(await left).toEqual(["items.update LIBRARY_LOCKED", "tags.rename", "boards.applyOps"]);
  });

  it("has whatever holds a change back send it, after the field was left", async () => {
    const { client, leave } = core();
    const order: string[] = [];
    typing(() => order.push("field"));
    let done = () => {};
    const off = onLeaving("boards.applyOps", () => {
      order.push("board");
      return new Promise<void>((r) => {
        done = r;
      });
    });
    const left = leave(2000);
    expect(order).toEqual(["field", "board"]);
    expect(await settled(left)).toBe(false);
    done();
    expect(await left).toEqual([]);
    off();
    expect(await leave(2000)).toEqual([]);
    expect(order).toEqual(["field", "board", "field"]);
    void client;
  });

  it("names a holder that failed or has not finished, and lets no holder keep the others waiting", async () => {
    const { leave } = core();
    typing(() => {});
    const offs = [
      onLeaving("details.add", () => {
        throw new Error("no");
      }),
      onLeaving("boards.applyOps", () => new Promise(() => {})),
    ];
    expect(await leave(40)).toEqual(["details.add", "boards.applyOps"]);
    for (const off of offs) off();
  });

  it("waits for the others when one holder fails", async () => {
    const { asked, client, leave } = core();
    typing(() => void client.call("items.update", {} as never));
    const off = onLeaving("details.add", () => {
      throw new Error("no");
    });
    const left = leave(2000);
    expect(await settled(left)).toBe(false);
    asked[0]?.answer();
    expect(await left).toEqual(["details.add"]);
    off();
  });

  it("needs no field to be in use", async () => {
    vi.stubGlobal("document", { activeElement: null });
    expect(await core().leave(2000)).toEqual([]);
  });

  it("passes everything on as it was", async () => {
    const answer = { deleted: 3 };
    const events = vi.fn(() => () => {});
    const { client } = watchChanges({
      call: async () => answer,
      subscribe: events,
    } as unknown as CoreClient);
    expect(await client.call("items.emptyTrash")).toBe(answer);
    client.subscribe(() => {});
    expect(events).toHaveBeenCalledOnce();
  });
});
