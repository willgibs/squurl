import { expect, test, vi } from "vitest";
import type { HostFiles, HostIntake } from "../host.ts";
import { takeOpenedFiles } from "./opened.ts";

function fakeIntake(batches: string[][]) {
  let listener: (() => void) | undefined;
  const none = async (): Promise<HostFiles> => ({ paths: [] });
  const intake: HostIntake = {
    drop: none,
    paste: none,
    choose: none,
    opened: async () => ({ paths: batches.shift() ?? [] }),
    onOpened: (l) => {
      listener = l;
      return () => {
        listener = undefined;
      };
    },
  };
  return { intake, fire: () => listener?.(), listening: () => listener !== undefined };
}

test("opened files are asked for at start and on each event, through the drop's ingest", async () => {
  const { intake, fire, listening } = fakeIntake([["/tmp/a.png"], ["/tmp/b.mov"]]);
  const taken: (readonly string[])[] = [];
  const ingest = vi.fn((native: () => Promise<HostFiles>) => {
    void native().then((f) => taken.push(f.paths));
  });
  const off = takeOpenedFiles(intake, ingest);
  await vi.waitFor(() => expect(taken).toEqual([["/tmp/a.png"]]));
  fire();
  await vi.waitFor(() => expect(taken).toEqual([["/tmp/a.png"], ["/tmp/b.mov"]]));
  expect(ingest).toHaveBeenCalledTimes(2);
  off?.();
  expect(listening()).toBe(false);
});

test("a host with no opened files is left alone", () => {
  const ingest = vi.fn();
  const none = async (): Promise<HostFiles> => ({ paths: [] });
  expect(takeOpenedFiles({ drop: none, paste: none, choose: none }, ingest)).toBeUndefined();
  expect(takeOpenedFiles(undefined, ingest)).toBeUndefined();
  expect(ingest).not.toHaveBeenCalled();
});
