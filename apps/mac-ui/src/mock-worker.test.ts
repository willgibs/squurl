import { expect, test, vi } from "vitest";
import type { FromWorker, ToWorker } from "./mock-worker.ts";

/** The worker module against a stand-in `self`: what it posts, and a way to ask it. */
async function worker() {
  const posted: FromWorker[] = [];
  const self = { postMessage: (m: FromWorker) => posted.push(m), onmessage: null } as {
    postMessage: (m: FromWorker) => void;
    onmessage: ((e: { data: ToWorker }) => void) | null;
  };
  vi.stubGlobal("self", self);
  vi.resetModules();
  await import("./mock-worker.ts");
  const send = (m: ToWorker) => self.onmessage?.({ data: m });
  const call = async (command: string, params: unknown) => {
    const id = `t-${posted.length}-${command}`;
    send({ type: "req", json: JSON.stringify({ v: 1, id, command, params }) });
    await vi.waitFor(() => {
      if (!posted.some((m) => m.type === "res" && JSON.parse(m.json).id === id)) throw 0;
    });
    const res = posted.find((m) => m.type === "res" && JSON.parse(m.json).id === id);
    return JSON.parse(res?.json ?? "{}").result;
  };
  return { posted, send, call };
}

test("the museum samples hold the site's 184 works in eleven collections; pictures come first", async () => {
  const w = await worker();
  w.send({ type: "init", items: 0, latency: 0, museum: true });
  expect(w.posted[0]?.type).toBe("pictures");
  const pictures = JSON.parse(w.posted[0]?.json ?? "[]") as [string, string][];
  expect(pictures).toHaveLength(184);
  expect(pictures.map(([, file]) => file)).toContain("cma-122190");
  const all = await w.call("items.query", { filter: { scope: "library" }, limit: 1 });
  expect(all.total).toBe(184);
  const { collections } = await w.call("collections.list", {});
  expect(collections.map((c: { name: string }) => c.name)).toContain("Woodblock prints");
  expect(collections).toHaveLength(11);
  vi.unstubAllGlobals();
});

test("a browser's samples stay generated, as many as asked", async () => {
  const w = await worker();
  w.send({ type: "init", items: 40, latency: 0 });
  expect(w.posted.some((m) => m.type === "pictures")).toBe(false);
  const all = await w.call("items.query", { filter: { scope: "library" }, limit: 1 });
  expect(all.total).toBeLessThanOrEqual(40);
  expect(all.total).toBeGreaterThan(30);
  vi.unstubAllGlobals();
});
