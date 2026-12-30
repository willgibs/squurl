import type { Event } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { expect, test, vi } from "vitest";
import { ReadStore } from "./readStore.ts";

/** A store of one word, whose reads are answered by hand, in any order. */
class Word extends ReadStore<string, { status: string; word: string }> {
  readonly asked: { answer: (word: string) => void; refuse: () => void }[] = [];
  private word = "";
  protected read(): Promise<string> {
    return new Promise((answer, reject) =>
      this.asked.push({ answer, refuse: () => reject(new Error("no core")) }),
    );
  }
  protected take(word: string): void {
    this.word = word;
  }
  protected compute() {
    return { status: this.status, word: this.word };
  }
  protected hears(event: Event): boolean {
    return event.event === "inbox.arrived";
  }
  change(): void {
    this.overtake();
  }
}

function open() {
  const hear = new Set<(event: Event) => void>();
  const again = new Set<() => void>();
  const join = <F>(set: Set<F>, fn: F) => {
    set.add(fn);
    return () => set.delete(fn);
  };
  const client = {
    subscribe: (fn: (event: Event) => void) => join(hear, fn),
    onReconnect: (fn: () => void) => join(again, fn),
  } as unknown as CoreClient;
  const store = new Word(client);
  const shown = vi.fn();
  store.subscribe(shown);
  void store.start();
  const say = (event: string) => {
    for (const fn of hear) fn({ event } as Event);
  };
  const settle = () => new Promise((r) => setTimeout(r));
  return { store, shown, say, settle, hear, again };
}

test("the latest read wins, whatever order the answers come in", async () => {
  const { store, say, settle } = open();
  say("inbox.arrived");
  say("agent.activity");
  expect(store.asked).toHaveLength(2);
  store.asked[1]?.answer("new");
  await settle();
  store.asked[0]?.answer("old");
  await settle();
  expect(store.getSnapshot()).toEqual({ status: "ready", word: "new" });
});

test("a read that began before a change is not the last word", async () => {
  const { store, shown, settle } = open();
  store.change();
  store.asked[0]?.answer("before");
  await settle();
  expect(shown).not.toHaveBeenCalled();
  expect(store.getSnapshot()).toEqual({ status: "loading", word: "" });
});

test("a failed read keeps what was shown, and is an error only when nothing was", async () => {
  const { store, again, settle } = open();
  store.asked[0]?.refuse();
  await settle();
  expect(store.getSnapshot().status).toBe("error");
  for (const word of ["a", null]) {
    for (const fn of again) fn();
    if (word) store.asked.at(-1)?.answer(word);
    else store.asked.at(-1)?.refuse();
    await settle();
    expect(store.getSnapshot()).toEqual({ status: "ready", word: "a" });
  }
});

test("a closed store hears, asks and says nothing more", async () => {
  const { store, shown, hear, again, settle } = open();
  store.dispose();
  store.asked[0]?.answer("late");
  await store.refresh();
  await settle();
  expect(store.asked).toHaveLength(1);
  expect(shown).not.toHaveBeenCalled();
  expect([hear.size, again.size]).toEqual([0, 0]);
});
