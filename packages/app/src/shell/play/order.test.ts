import { describe, expect, it } from "vitest";
import { Order } from "./order.ts";

const ids = ["a", "b", "c", "d", "e"];
/** Goes `by` places on, as a step does. */
const go = (order: Order<string>, by: number) => {
  order.goTo(order.peek(by) as string);
  return order.current;
};
const round = (order: Order<string>) => ids.map(() => go(order, 1));

describe("the order of what is played", () => {
  it("begins where it is told, else with the first, and goes round both ways", () => {
    expect(new Order(ids, undefined, false).current).toBe("a");
    // What was chosen has left the grid since.
    expect(new Order(ids, "z", false).current).toBe("a");
    const order = new Order(ids, "d", false);
    expect([order.current, go(order, 1), go(order, 1), go(order, -1)]).toEqual([
      "d",
      "e",
      "a",
      "e",
    ]);
  });

  it("leaves out what cannot be seen, and stands where it stood", () => {
    const order = new Order(ids, "c", false);
    order.leaveOut("a");
    order.leaveOut("d");
    expect([order.current, order.peek(1), order.peek(-1)]).toEqual(["c", "e", "b"]);
    // The one that stands itself: the next has its place, also from the end.
    order.leaveOut("c");
    expect(order.current).toBe("e");
    order.leaveOut("e");
    expect(order.current).toBe("b");
    order.leaveOut("b");
    expect([order.current, order.peek(1)]).toEqual([undefined, undefined]);
  });

  it("shuffles all the others behind the one that stands, the same way every round", () => {
    const chances = [0.7, 0.4, 0.1];
    const order = new Order(ids, "b", false, () => chances.shift() ?? 0);
    order.shuffle(true);
    expect(order.current).toBe("b");
    const first = round(order);
    expect([...first].sort()).toEqual(ids);
    expect(first).not.toEqual(["c", "d", "e", "a", "b"]);
    expect(round(order)).toEqual(first);
    // Back leads to what was there before.
    const next = go(order, 1);
    expect([go(order, 1), go(order, -1)][1]).toBe(next);
  });

  it("goes on in the grid's order once it is no longer shuffled", () => {
    const order = new Order(ids, "b", true);
    order.leaveOut("d");
    order.goTo("c");
    order.shuffle(false);
    expect([order.current, order.peek(1), order.peek(-1)]).toEqual(["c", "e", "b"]);
  });
});
