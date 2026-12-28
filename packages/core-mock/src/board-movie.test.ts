import { BOARD_MOVIE_SECONDS_MAX } from "@squurl/api/limits";
import type { ResponseEnvelope } from "@squurl/api/types";
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";

type Client = Parameters<MockLibrary["connect"]>[0];

/** A board of `count` frames, each with a color in it, and how to ask about it. */
async function framed(count: number, client: Client = { kind: "app", name: "Squurl" }) {
  const library = new MockLibrary({ items: 0 });
  const [app, asker] = [
    library.connect({ kind: "app", name: "Squurl" }),
    library.connect(client),
  ] as const;
  const send = async (command: string, params: unknown, by = app) =>
    (await by.handle({ v: 1, id: "r", command, params })) as ResponseEnvelope;
  const made = await send("boards.create", { name: "Long" });
  if (made.status !== "ok") throw new Error("no board");
  const { id } = (made.result as { board: { id: string } }).board;
  const ops = Array.from({ length: count }, (_, i) => [
    { op: "add", node: { x: i * 300, y: 0, w: 200, h: 200, frame: {} } },
    { op: "add", node: { x: i * 300 + 50, y: 50, w: 50, h: 50, color: { color: "#1b3c6e" } } },
  ]).flat();
  if (count > 0) expect(await send("boards.applyOps", { id, ops })).toMatchObject({ status: "ok" });
  return (more: object = {}, command = "boards.movie") => send(command, { id, ...more }, asker);
}

test("a movie has the pixels of its shape, and is shorter when it goes quickly", async () => {
  const movie = await framed(3);
  const calm = await movie();
  expect(calm).toMatchObject({ result: { width: 1920, height: 1080, stands: [] } });
  expect(await movie({ shape: "square" })).toMatchObject({ result: { width: 1080, height: 1080 } });
  const tall = await movie({ shape: "tall", pace: "quick" });
  expect(tall).toMatchObject({ result: { width: 1080, height: 1920 } });
  const seconds = [calm, tall].map((m) =>
    m.status === "ok" ? (m.result as { seconds: number }).seconds : 0,
  ) as [number, number];
  expect(seconds[1]).toBeLessThan(seconds[0]);
});

test("one that is too long says how long it would be, and an empty board that it is empty", async () => {
  expect(await (await framed(300))()).toMatchObject({
    error: {
      code: "CONFLICT",
      details: { reason: "board_too_large", most: BOARD_MOVIE_SECONDS_MAX },
    },
  });
  expect(await (await framed(0))()).toMatchObject({
    error: { code: "CONFLICT", details: { reason: "board_empty" } },
  });
});

test("only the app has one made, or asks how long things play", async () => {
  const movie = await framed(1, { kind: "cli", name: "squurl" });
  for (const command of ["boards.movie", "boards.loops"]) {
    expect(await movie({}, command)).toMatchObject({ error: { code: "SCOPE_DENIED" } });
  }
});
