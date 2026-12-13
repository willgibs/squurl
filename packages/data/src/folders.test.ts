import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MOCK_PHONE_FOLDER, MOCK_WATCHED_FOLDERS, MockLibrary } from "@squurl/core-mock";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FoldersStore } from "./index.ts";

const tick = () => new Promise((r) => setTimeout(r, 0));
const disposers: (() => void)[] = [];
afterEach(() => {
  for (const d of disposers.splice(0)) d();
  vi.useRealTimers();
});

function setup() {
  const lib = new MockLibrary({ items: 0, seed: 1 });
  const client = createCoreClient(inProcessTransport(lib.connect()), { validate: true });
  const reads = { n: 0 };
  const call = client.call.bind(client);
  client.call = ((command: string, ...args: unknown[]) => {
    if (command === "inbox.folders") reads.n++;
    return (call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
  }) as typeof client.call;
  const store = new FoldersStore(client);
  disposers.push(() => store.dispose());
  return { lib, store, reads };
}

describe("FoldersStore", () => {
  it("reads the folders and the iPhone's apart, and iCloud Drive", async () => {
    const { lib, store } = setup();
    lib.service.folders.set([...MOCK_WATCHED_FOLDERS, MOCK_PHONE_FOLDER]);
    lib.service.folders.iCloudDrive = "off";
    await store.start();
    const s = store.getSnapshot();
    expect(s.status).toBe("ready");
    expect(s.folders.map((f) => f.name)).toEqual(MOCK_WATCHED_FOLDERS.map((f) => f.name));
    expect(s.phone?.displayPath).toBe("iCloud Drive/Shortcuts/Squurl");
    expect(s.iCloudDrive).toBe("off");
  });

  it("reads again on inbox.arrived and never on a timer", async () => {
    vi.useFakeTimers({ toFake: ["setInterval"] });
    const { lib, store, reads } = setup();
    lib.service.folders.set([MOCK_WATCHED_FOLDERS[0] as never]);
    await store.start();
    expect(reads.n).toBe(1);
    vi.advanceTimersByTime(10 * 60_000);
    expect(reads.n).toBe(1);
    const id = MOCK_WATCHED_FOLDERS[0]?.id as never;
    await lib.service.folders.arrive(id, [{ kind: "url", url: "https://example.com/a" } as never]);
    await tick();
    await tick();
    expect(reads.n).toBe(2);
    expect(store.getSnapshot().folders[0]?.added).toBe(215);
  });

  it("each change reads the list again; a refusal rethrows the contract's words", async () => {
    const { lib, store, reads } = setup();
    await store.start();
    await store.add(`${lib.service.folders.home}/Watch/01`);
    await tick();
    expect(store.getSnapshot().folders.map((f) => f.name)).toEqual(["01"]);
    await expect(store.add(lib.service.folders.home)).rejects.toThrow(
      "Choose a folder inside your home folder, not the home folder itself.",
    );
    const id = store.getSnapshot().folders[0]?.id as never;
    await store.setAfter(id, "trash");
    await tick();
    expect(store.getSnapshot().folders[0]?.after).toBe("trash");
    await store.remove(id);
    await tick();
    expect(store.getSnapshot().folders).toEqual([]);
    await store.restore(id);
    await tick();
    expect(store.getSnapshot().folders.map((f) => f.id)).toEqual([id]);
    await store.addPhone();
    await tick();
    expect(store.getSnapshot().phone?.added).toBe(0);
    expect(reads.n).toBe(7);
  });

  it("a seventeenth folder is refused with the sentence the page's tip says", async () => {
    const { lib, store } = setup();
    await store.start();
    for (let i = 1; i <= 16; i++) {
      await store.add(`${lib.service.folders.home}/Watch/${String(i).padStart(2, "0")}`);
    }
    await expect(store.add(`${lib.service.folders.home}/Watch/17`)).rejects.toThrow(
      "Squurl can watch at most 16 folders.",
    );
  });
});
