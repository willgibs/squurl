import { BOARD_PDF_PAGES_MAX } from "@squurl/api/limits";
import type { ResponseEnvelope } from "@squurl/api/types";
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";

/** The answer for a board of `count` frames, each with a color in it. */
async function pdfOf(count: number) {
  const app = new MockLibrary({ items: 0 }).connect({ kind: "app", name: "Squurl" });
  const send = async (command: string, params: unknown) =>
    (await app.handle({ v: 1, id: "r", command, params })) as ResponseEnvelope;
  const made = await send("boards.create", { name: "Long" });
  if (made.status !== "ok") throw new Error("no board");
  const { id } = (made.result as { board: { id: string } }).board;
  const ops = Array.from({ length: count }, (_, i) => [
    { op: "add", node: { x: i * 300, y: 0, w: 200, h: 200, frame: {} } },
    { op: "add", node: { x: i * 300 + 50, y: 50, w: 50, h: 50, color: { color: "#1b3c6e" } } },
  ]).flat();
  expect(await send("boards.applyOps", { id, ops })).toMatchObject({ status: "ok" });
  return send("boards.pdf", { id });
}

test("a PDF has so many pages at most, and says how many there would be", async () => {
  const most = BOARD_PDF_PAGES_MAX;
  expect(await pdfOf(most)).toMatchObject({ result: { pages: most } });
  expect(await pdfOf(most + 1)).toMatchObject({
    error: {
      code: "CONFLICT",
      details: { reason: "board_too_large", pages: most + 1, most },
    },
  });
});
