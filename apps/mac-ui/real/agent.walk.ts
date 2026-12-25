import { onCards, place, shows } from "./look.ts";
import { expect, test } from "./rig.ts";
import { ours } from "./shell.ts";

test("an agent asks, is let in, and what it adds comes into the open window under its name", async ({
  squurl,
}) => {
  const { page, core } = squurl;
  const agent = await squurl.agent("walker", "Walker");
  const note = { inputs: [{ kind: "note", text: "Brass handrail, seen in Ulm." }] };

  // Agents are off until the person turns them on, and then nobody is asked anything.
  expect((await agent.use("add_items", note)).refused).toBe(true);
  await shows(squurl, []);
  await page.keyboard.press("Meta+Comma");
  await place(page, "agents").click();
  await ours(page, "button", "turnOnAgents").click();
  await expect(page.getByRole("switch", { checked: true })).toBeVisible();
  await page.keyboard.press("Escape");

  const adding = agent.use("add_items", note);
  const question = page.getByRole("alertdialog", { name: /^Walker / });
  await expect(question).toBeVisible();
  // It names the program that asks, and nothing comes in before the answer.
  await expect(question).toContainText("/squurl");
  expect((await core.call("library.info", {})).itemCount).toBe(0);
  await ours(question, "radio", "mayAdd").click();
  // It takes no press in its first half second, which could be meant for what it came over.
  await expect(async () => {
    await ours(question, "button", "allow").click();
    await expect(question).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  expect((await adding).refused).toBe(false);

  await expect(page.getByRole("button", { name: /Walker/ })).toBeVisible();
  await shows(squurl, 1);
  await expect.poll(() => onCards(page)).toEqual(["Brasshandrail,seeninUlm."]);
  const { clients } = await core.call("clients.list", {});
  expect(clients).toMatchObject([{ name: "Walker", kind: "agent", scopes: ["read", "add"] }]);

  // It may add, and no more than that.
  expect(
    (await agent.use("edit_collection", { action: "create", name: "Handrails" })).refused,
  ).toBe(true);
  expect((await core.call("collections.list", {})).collections).toEqual([]);

  await page.keyboard.press("Meta+Comma");
  await place(page, "activity").click();
  const session = page.getByRole("listitem", { name: "Walker" });
  await expect(session).toHaveCount(1);
  const { activities } = await core.call("history.list", { limit: 10 });
  const [did] = activities.filter((it) => it.command === "items.add");
  expect(did).toMatchObject({ clientName: "Walker", clientKind: "agent" });
  await expect(session).toContainText(did?.summary ?? "?");
});
