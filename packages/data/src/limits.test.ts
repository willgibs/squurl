import { commandsByName, LAYOUT_PAGE_DEFAULT, MAX_REQUEST_BYTES } from "@squurl/api";
import { expect, it } from "vitest";
import { LIMITS } from "./limits.ts";

const items = (n: number) => Array(n).fill(`itm_${"0".repeat(26)}`);
const data = { kind: "data", mime: "image/png" };

/** For each limit, a request that holds `n` of what it counts. */
const REQUESTS: Record<
  Exclude<keyof typeof LIMITS, "pageSize" | "requestBytes">,
  [command: string, params: (n: number) => unknown]
> = {
  getIds: ["items.get", (n) => ({ ids: items(n) })],
  ids: ["items.trash", (n) => ({ ids: items(n) })],
  filterIds: [
    "items.query",
    (n) => ({ filter: { tagIds: Array(n).fill(`tag_${"0".repeat(26)}`) } }),
  ],
  searchText: ["items.query", (n) => ({ filter: { text: "x".repeat(n) } })],
  matchIds: ["items.matches", (n) => ({ ids: items(n), text: "x" })],
  mediaIds: ["items.media", (n) => ({ ids: items(n), variant: "original" })],
  addInputs: ["items.add", (n) => ({ inputs: Array(n).fill({ kind: "note", text: "x" }) })],
  base64Chars: ["items.add", (n) => ({ inputs: [{ ...data, base64: "A".repeat(n) }] })],
};

it.each(Object.entries(REQUESTS))(
  "%s is the most the contract takes",
  (limit, [command, params]) => {
    const most = LIMITS[limit as keyof typeof REQUESTS];
    const takes = (n: number) => commandsByName.get(command)?.params.safeParse(params(n)).success;
    expect(takes(most)).toBe(true);
    expect(takes(most + 1)).toBe(false);
  },
);

it("a page and a request are the contract's", () => {
  expect(LIMITS.pageSize).toBe(LAYOUT_PAGE_DEFAULT);
  expect(LIMITS.requestBytes).toBe(MAX_REQUEST_BYTES);
});
