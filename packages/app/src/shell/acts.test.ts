import { describe, expect, test, vi } from "vitest";
import { lazyPart } from "../lazy.ts";
import { doWith } from "./acts.ts";

/** A part that comes, or does not, when the test says so. */
function held() {
  let come = () => {};
  let fail = () => {};
  let asked = 0;
  const part = lazyPart(() => {
    asked++;
    return new Promise<{ id: string }>((resolve, reject) => {
      come = () => resolve({ id: "code" });
      fail = () => reject(new Error("no such file"));
    });
  });
  return { part, come: () => come(), fail: () => fail(), asked: () => asked };
}
const turns = () => new Promise((r) => setTimeout(r));

describe("doWith", () => {
  test("runs at once, in the same turn, with code that is here", async () => {
    const a = held();
    const loading = a.part.load();
    a.come();
    await loading;
    const did: string[] = [];
    const answer = doWith(a.part, () => did.push("done"));
    expect(did).toEqual(["done"]);
    expect(await answer).toBe(1);
  });

  test("does what was asked for sooner once, in the order asked, whichever code is here first", async () => {
    const [a, b] = [held(), held()];
    const did: string[] = [];
    const first = doWith(a.part, () => did.push("first"));
    void doWith(b.part, () => did.push("second"));
    void doWith(a.part, () => did.push("third"));
    await turns();
    // The second's code is here before the first's.
    void b.part.load();
    b.come();
    await turns();
    expect(did).toEqual([]);
    a.come();
    await first;
    await turns();
    expect(did).toEqual(["first", "second", "third"]);
    expect(a.asked()).toBe(1);
  });

  test("a long one does not hold up the next", async () => {
    const a = held();
    const did: string[] = [];
    void doWith(a.part, () => new Promise(() => did.push("long")));
    void doWith(a.part, () => did.push("next"));
    await turns();
    a.come();
    await turns();
    expect(did).toEqual(["long", "next"]);
    // Never answered, so it would keep Undo waiting in every test after this one.
    vi.resetModules();
  });

  test("a refusal is the caller's, and the line goes on", async () => {
    vi.resetModules();
    const line = await import("./acts.ts");
    const a = held();
    const refused = line.doWith(a.part, () => Promise.reject(new Error("refused")));
    const next = line.doWith(a.part, () => "next");
    await turns();
    a.come();
    await expect(refused).rejects.toThrow("refused");
    expect(await next).toBe("next");
  });

  test("code that does not come is said, does nothing, and is asked for again by the next act", async () => {
    vi.resetModules();
    const line = await import("./acts.ts");
    const a = held();
    const say = vi.fn();
    const stop = line.onLost(say);
    const run = vi.fn();
    const lost = line.doWith(a.part, run);
    await turns();
    a.fail();
    expect(await lost).toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(say).toHaveBeenCalledTimes(1);
    const again = line.doWith(a.part, () => "done");
    await turns();
    a.come();
    expect(await again).toBe("done");
    expect(say).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe("afterActs", () => {
  test("is at once where nothing had to wait", async () => {
    vi.resetModules();
    const line = await import("./acts.ts");
    const run = vi.fn();
    line.afterActs(run);
    expect(run).toHaveBeenCalledTimes(1);
  });

  test("comes after what was asked for before it is done, and before what is asked for after", async () => {
    vi.resetModules();
    const line = await import("./acts.ts");
    const a = held();
    const did: string[] = [];
    void line.doWith(a.part, async () => {
      did.push("trash sent");
      await turns();
      did.push("trash done");
    });
    line.afterActs(() => did.push("undo"));
    void line.doWith(a.part, () => did.push("tag"));
    await turns();
    a.come();
    await vi.waitFor(() => expect(did).toHaveLength(4));
    expect(did).toEqual(["trash sent", "trash done", "undo", "tag"]);
  });
});
