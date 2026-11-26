import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { CoreClient } from "@squurl/core-client";
import { expect, it } from "vitest";
import { sampleHost } from "../../sample/host.ts";

// A store refetches when the transport reaches the core again (`onReconnect`). A wrapper around a
// CoreClient that leaves it out hides every reconnect from the stores behind it.

it("the sample host passes reconnects through", () => {
  const handlers = new Set<() => void>();
  const inner: CoreClient = {
    call: (() => Promise.reject(new Error("unused"))) as CoreClient["call"],
    subscribe: () => () => {},
    onReconnect: (h) => {
      handlers.add(h);
      return () => handlers.delete(h);
    },
  };
  const reconnect = () => {
    for (const h of handlers) h();
  };
  const { client } = sampleHost(inner);
  let seen = 0;
  const off = client.onReconnect?.(() => seen++);
  reconnect();
  expect(seen).toBe(1);
  off?.();
  reconnect();
  expect(seen).toBe(1);
});

const root = join(import.meta.dirname, "..", "..", "..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.(test|stories)\.tsx?$/.test(name) ? [path] : [];
  });
}

it("every CoreClient wrapper in the interface passes onReconnect", () => {
  const files = ["app", "data", "ui"].flatMap((p) => sources(join(root, p)));
  const missing = files
    .filter((f) => {
      const text = readFileSync(f, "utf8");
      // A wrapper is an object literal typed as a CoreClient with its own `subscribe`.
      return /:\s*CoreClient\s*=\s*\{/.test(text) && !text.includes("onReconnect");
    })
    .map((f) => relative(root, f));
  expect(missing).toEqual([]);
  expect(files.length).toBeGreaterThan(10);
});
