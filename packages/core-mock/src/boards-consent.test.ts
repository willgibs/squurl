import { commandsByName } from "@squurl/api";
import type { ResponseEnvelope } from "@squurl/api/types";
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";

/** An app the person allowed before the levels named boards, in a library that has one. */
async function before() {
  const lib = new MockLibrary({ items: 0, agentAccess: true });
  const app = lib.connect({ kind: "app", name: "Squurl" });
  const tool = lib.connect({
    kind: "cli",
    name: "Tool",
    scopes: ["read", "add", "organize", "canvas"],
  });
  for (const row of lib.service.records.values()) row.consent = 1;
  const send = (as: typeof app, command: string, params: unknown = {}) =>
    as.handle({ v: 1, id: "r", command, params }) as Promise<ResponseEnvelope>;
  const made = await send(app, "boards.create", { name: "Secret plans" });
  if (made.status !== "ok") throw new Error("no board");
  return { lib, app, tool, send, made: made.result as { activityId: string } };
}

test("an app allowed before boards reaches none, whatever its scopes", async () => {
  const { tool, send } = await before();
  for (const command of [...commandsByName.keys()].filter((c) => c.startsWith("boards."))) {
    expect(await send(tool, command), command).toMatchObject({
      error: { code: "SCOPE_DENIED", details: { reason: "boards_not_allowed" } },
    });
  }
});

test("neither through an undo, the activity list nor the change feed", async () => {
  const { tool, send, made } = await before();
  expect(
    await send(tool, "history.undo", { target: { kind: "activity", id: made.activityId } }),
  ).toMatchObject({ error: { details: { reason: "boards_not_allowed" } } });
  const list = await send(tool, "history.list");
  expect(list).toMatchObject({
    result: { activities: [{ id: made.activityId, command: "boards.create" }] },
  });
  expect(JSON.stringify(list)).not.toContain("Secret");
  expect(JSON.stringify(list)).not.toContain("brd_");
  const feed = await send(tool, "sync.changes");
  expect(feed).toMatchObject({ status: "ok" });
  expect(JSON.stringify(feed)).not.toContain("brd_");
});
