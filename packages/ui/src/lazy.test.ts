import { act, createElement, useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bring, lazyPart, usePart } from "./lazy.ts";

describe("bringing a part to a component that was drawn without it", () => {
  it("draws again when the part came between the drawing and the effect", async () => {
    const part = lazyPart(async () => "the page");
    const drawn = part.ready() !== null;
    await part.load();
    const draw = vi.fn();
    bring(part, drawn, draw);
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("does not draw again what was drawn with it", async () => {
    const part = lazyPart(async () => "the page");
    await part.load();
    const draw = vi.fn();
    bring(part, part.ready() !== null, draw);
    expect(draw).not.toHaveBeenCalled();
  });

  it("draws when its own fetch comes in, and not once it is stopped", async () => {
    const part = lazyPart(async () => "the page");
    const [seen, left] = [vi.fn(), vi.fn()];
    bring(part, false, seen);
    bring(part, false, left)?.();
    await part.load();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(left).not.toHaveBeenCalled();
  });

  it("asks again for a part that could not be fetched, and says so meanwhile", async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn(async () => "the page").mockRejectedValueOnce(new Error("offline"));
      const part = lazyPart(fetch);
      const draw = vi.fn();
      bring(part, false, draw);
      await vi.advanceTimersByTimeAsync(0);
      expect([draw.mock.calls.length, part.failed()]).toEqual([1, true]);
      await vi.advanceTimersByTimeAsync(1000);
      expect([draw.mock.calls.length, part.ready()]).toEqual([2, "the page"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a component that uses a part", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** As much of a page as React asks for to run a component that draws nothing. */
  async function run(component: () => null): Promise<() => Promise<void>> {
    vi.stubGlobal("window", { HTMLIFrameElement: class {} });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const node = { addEventListener() {}, removeEventListener() {}, textContent: "" };
    const ownerDocument = { ...node, nodeType: 9, nodeName: "#document" };
    const container = { ...node, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument };
    const { createRoot } = await import("react-dom/client");
    const root = createRoot(container as unknown as HTMLElement);
    await act(async () => root.render(createElement(component)));
    return () => act(async () => root.unmount());
  }

  it("runs what hangs on the part, whatever it was being drawn for as the part came in", async () => {
    let land: (page: string) => void = () => {};
    const part = lazyPart(() => new Promise<string>((resolve) => (land = resolve)));
    const seen: (string | null)[] = [];
    let set: (n: number) => void = () => {};
    const end = await run(() => {
      const page = usePart(part);
      [, set] = useState(0);
      useEffect(() => void seen.push(page), [page]);
      return null;
    });
    await act(async () => set(1));
    // Told first, and draws it for a change that is none: React keeps such a drawing's inputs and
    // leaves its effects out.
    const { flushSync } = await import("react-dom");
    part.subscribe(() => flushSync(() => set(1)));
    await act(async () => land("the page"));
    expect(seen).toEqual([null, "the page"]);
    await end();
  });
});
