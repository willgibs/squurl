import type { BoardID, NodeID } from "@squurl/api/types";
import { place } from "./look.ts";
import { added, expect, picture, test } from "./rig.ts";
import { ours } from "./shell.ts";

interface References {
  references: {
    nodeId: NodeID;
    take?: { kinds: string[]; words?: string };
    avoid?: true;
    part?: object;
    image?: { number: number };
    colors?: { hex: string; share: number }[];
  }[];
  words: { text: string }[];
}

test("a person says what each picture on a board is for, and an agent asks for just that", async ({
  squurl,
}) => {
  const { page, core } = squurl;
  const [plate, bowl] = await added(
    squurl,
    picture("food-02", "Plate"),
    picture("print-23", "Stairs"),
  );
  if (!plate || !bowl) throw new Error("two were added");
  const { board } = await core.call("boards.create", {
    name: "Label",
    itemIds: [plate, bowl],
  });
  const things = async (id: BoardID = board.id) =>
    (await core.call("boards.get", { id })).nodes.toSorted((a, b) => a.x - b.x || a.y - b.y);
  const [first, second] = await things();
  if (!first || !second) throw new Error("two are on the board");
  // The board shows a part of the first.
  const crop = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
  await core.call("boards.applyOps", {
    id: board.id,
    ops: [
      { op: "set", id: first.id, set: { item: { crop } } },
      {
        op: "add",
        node: { x: 0, y: -120, w: 300, h: 66, text: { text: "Nothing that shouts." } },
      },
    ],
  });

  // By hand: the picture, one key, a letter and a few words.
  await place(page, `boards/${board.id}`)
    .or(page.getByText("Label", { exact: true }))
    .first()
    .click();
  const shown = page.locator(`.sq-board-page [data-node-id="${first.id}"]`);
  await expect(shown).toBeVisible();
  await shown.click();
  await ours(page, "button", "take").click();
  await page.keyboard.press("t");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("how the rim is drawn");
  await page.keyboard.press("Enter");
  const taken = async (id: NodeID) => (await things()).find((n) => n.id === id)?.item?.take;
  await expect
    .poll(() => taken(first.id))
    .toEqual({ kinds: ["type"], words: "how the rim is drawn" });
  await expect(page.locator(".sq-take__line")).toHaveText("Type · how the rim is drawn");
  await page.keyboard.press("Escape");
  await page.locator(`.sq-board-page [data-node-id="${second.id}"]`).click();
  await page.keyboard.press("w");
  await page.keyboard.press("n");
  await page.keyboard.press("Enter");
  await expect.poll(() => taken(second.id)).toEqual({ kinds: ["not_this"] });

  // An agent that may organize.
  const agent = await squurl.agent("walker", "Walker");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+Comma");
  await place(page, "agents").click();
  await ours(page, "button", "turnOnAgents").click();
  await expect(page.getByRole("switch", { checked: true })).toBeVisible();
  await page.keyboard.press("Escape");
  const asked = agent.use("list_boards");
  const question = page.getByRole("alertdialog", { name: /^Walker / });
  await ours(question, "radio", "mayOrganize").click();
  // It takes no press in its first half second, which could be meant for what it came over.
  await expect(async () => {
    await ours(question, "button", "allow").click();
    await expect(question).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  const { boards } = (await asked).said as { boards: { id: BoardID; name: string }[] };
  const wanted = boards.find((b) => b.name === "Label");
  if (!wanted) throw new Error("the board is listed");

  const read = async () => {
    const { refused, said } = await agent.use("get_references", { id: wanted.id });
    expect(refused).toBe(false);
    return said as References;
  };
  await expect
    .poll(async () => (await read()).references.map((r) => r.image?.number))
    .toEqual([1, 2]);
  const { references, words } = await read();
  expect(references).toMatchObject([
    {
      nodeId: first.id,
      take: { kinds: ["type"], words: "how the rim is drawn" },
      part: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
    },
    { nodeId: second.id, take: { kinds: ["not_this"] }, avoid: true },
  ]);
  expect(words).toMatchObject([{ text: "Nothing that shouts." }]);
  // The colors are those of the part, as the core measures them.
  const { parts } = await core.call("items.partColors", { parts: [{ id: plate, crop }] });
  expect(references[0]?.colors).toEqual(
    parts[0]?.palette.map(({ color, share }) => ({
      hex: `#${color.toString(16).padStart(6, "0")}`,
      share: Math.max(1, Math.round(share / 10)),
    })),
  );
  expect(references[0]?.colors?.length).toBeGreaterThan(0);

  // What it proposes is one undo, and leaves what the person said of the other.
  const { said } = await agent.use("edit_board", {
    action: "take",
    id: wanted.id,
    takes: [{ nodeId: second.id, take: { kinds: ["mood"], words: "how quiet it is" } }],
  });
  const { activityId } = said as { activityId: string };
  await expect.poll(() => taken(second.id)).toEqual({ kinds: ["mood"], words: "how quiet it is" });
  expect((await agent.use("undo", { target: activityId })).refused).toBe(false);
  await expect.poll(() => taken(second.id)).toEqual({ kinds: ["not_this"] });
  expect(await taken(first.id)).toEqual({ kinds: ["type"], words: "how the rim is drawn" });
});
