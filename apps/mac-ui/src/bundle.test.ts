// The built interface (after `just build-ui`): the first JavaScript stays under its budget and the
// sample library's list rides only in the worker's chunk. Without a build there is nothing to read.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import museum from "@squurl/app/sample-library";
import { expect, test } from "vitest";

const assets = new URL("../dist/assets/", import.meta.url);
const built = existsSync(assets);

test.skipIf(!built)(
  "the built index chunk is under 300 KB gzipped and holds no sample title",
  () => {
    const files = readdirSync(assets).filter((f) => f.endsWith(".js"));
    const index = files.filter((f) => f.startsWith("index-"));
    expect(index).toHaveLength(1);
    const source = readFileSync(new URL(index[0] as string, assets));
    expect(gzipSync(source, { level: 6 }).length).toBeLessThan(300_000);
    const text = source.toString();
    const longest = museum.items.map((i) => i.title).sort((a, b) => b.length - a.length)[0];
    for (const title of [longest, "Long Sampler"]) expect(text).not.toContain(title);
    // The worker's chunk does hold it.
    const worker = files.find((f) => f.startsWith("mock-worker-")) as string;
    expect(readFileSync(new URL(worker, assets), "utf8")).toContain("Long Sampler");
  },
);
