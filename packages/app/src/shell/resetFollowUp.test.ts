import type { CoreClient } from "@squurl/core-client";
import { describe, expect, it } from "vitest";
import { stopWatchingAll } from "./resetFollowUp.ts";

/** A client that lists `ids` and refuses to remove those in `refuse`; it records each call. */
function fake(ids: string[], refuse: string[] = [], listFails = false) {
  const calls: string[] = [];
  const client = {
    call: async (command: string, params: { id?: string }) => {
      calls.push(params.id ? `${command} ${params.id}` : command);
      if (command === "inbox.folders") {
        if (listFails) throw new Error("The list could not be read.");
        return { folders: ids.map((id) => ({ id })), iCloudDrive: "on" };
      }
      if (params.id && refuse.includes(params.id)) throw new Error(`No folder ${params.id}.`);
      return { folder: { id: params.id } };
    },
  } as unknown as CoreClient;
  return { client, calls };
}

describe("after a Reset, the page stops watching", () => {
  it("every folder and the iPhone's entry, one at a time", async () => {
    const { client, calls } = fake(["wf_a", "wf_b", "wf_phone"]);
    expect(await stopWatchingAll(client)).toEqual([]);
    expect(calls).toEqual([
      "inbox.folders",
      "inbox.removeFolder wf_a",
      "inbox.removeFolder wf_b",
      "inbox.removeFolder wf_phone",
    ]);
  });

  it("the others when one is refused, and gives the refusal", async () => {
    const { client, calls } = fake(["wf_a", "wf_b", "wf_phone"], ["wf_a"]);
    const refusals = await stopWatchingAll(client);
    expect(refusals.map((e) => (e as Error).message)).toEqual(["No folder wf_a."]);
    expect(calls).toHaveLength(4);
  });

  it("nothing when the list cannot be read, and says so", async () => {
    const { client, calls } = fake(["wf_a"], [], true);
    expect((await stopWatchingAll(client)).map((e) => (e as Error).message)).toEqual([
      "The list could not be read.",
    ]);
    expect(calls).toEqual(["inbox.folders"]);
  });

  it("nothing when nothing is watched", async () => {
    const { client, calls } = fake([]);
    expect(await stopWatchingAll(client)).toEqual([]);
    expect(calls).toEqual(["inbox.folders"]);
  });
});
