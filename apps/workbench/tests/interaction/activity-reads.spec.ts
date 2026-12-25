import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// An agent that only reads: no change follows, so the Activity page and Recent activity must hear
// of the read itself. The whole app on the mock core (the Trash story lends its library); the same
// on the real core is the smoke check's (ServiceSmoke+Activity.swift).

test.use({ viewport: { width: 1280, height: 800 } });

const rows = (page: Page) => page.locator(".sq-activity-row");
const fetches = (page: Page) =>
  page.evaluate(() => window.__trashMock?.calls.filter((c) => c === "history.list").length ?? -1);

/** One connected agent, held by the page; `act` sends commands as it, one after the other. */
async function connect(page: Page): Promise<void> {
  await page.evaluate(() => {
    const session = window.__trashMock?.library.connect({
      kind: "agent",
      name: "Claude Desktop",
      scopes: ["read", "add", "organize"],
    });
    (window as unknown as { __agent: unknown }).__agent = session;
  });
}
const act = (page: Page, command: string, params: object, times = 1) =>
  page.evaluate(
    async ({ command, params, times }) => {
      const agent = (
        window as unknown as { __agent: { handle(r: unknown): Promise<{ status: string }> } }
      ).__agent;
      for (let i = 0; i < times; i++) {
        const r = await agent.handle({ v: 1, id: `read-${i}`, command, params });
        if (r.status !== "ok") throw new Error(JSON.stringify(r));
      }
    },
    { command, params, times },
  );

async function settings(page: Page, name: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+Comma");
  await page.getByRole("dialog", { name: "Settings" }).getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

test("a read shows on the Activity page while nothing else happens, and a hundred cost few fetches", async ({
  page,
}) => {
  await openStory(page, "app-trash--open");
  await connect(page);
  await settings(page, "Activity");
  await expect(page.getByText("Nothing yet")).toBeVisible();
  await act(page, "items.query", { limit: 1 });
  await expect(rows(page)).toHaveCount(1, { timeout: 2000 });
  await expect(rows(page)).toContainText("Searched the library");
  const before = await fetches(page);
  await act(page, "items.query", { limit: 1 }, 100);
  await expect(rows(page)).toContainText("Searched the library 101 times", { timeout: 5000 });
  await expect(rows(page)).toHaveCount(1);
  expect((await fetches(page)) - before).toBeLessThan(10);
});

test("a read shows in Recent activity, and not under a pointer on Undo", async ({ page }) => {
  await openStory(page, "app-trash--open");
  await connect(page);
  await settings(page, "Agents");
  await act(page, "collections.create", { name: "Posters" });
  await expect(rows(page)).toHaveCount(1);
  const undo = page.getByRole("button", { name: /^Undo: / });
  await undo.hover();
  const at = await undo.boundingBox();
  await act(page, "items.query", { limit: 1 });
  // Guard: the row under the pointer must not move; only its absence can be checked.
  await page.waitForTimeout(1500);
  await expect(rows(page)).toHaveCount(1);
  expect(await undo.boundingBox()).toEqual(at);
  await page.getByRole("heading", { level: 1, name: "Agents" }).hover();
  // The read is a session of its own, and the page shows the last one alone.
  await expect(rows(page)).toHaveText([/Reading changes nothing/], { timeout: 2000 });
});
