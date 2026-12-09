// /appcast.xml and /install.sh: served from the release's files when they exist (the fixture
// build), as text a browser shows; absent before the first release (the committed build).
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { fixturePort } from "./port.ts";

const FIXTURE = `http://127.0.0.1:${fixturePort()}`;
const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

for (const [path, type] of [
  ["/install.sh", "text/plain; charset=utf-8"],
  ["/appcast.xml", "application/xml"],
] as const) {
  test(`${path} is served as it was written, as ${type}`, async ({ request }) => {
    const r = await request.get(`${FIXTURE}${path}`);
    expect(r.status()).toBe(200);
    expect(r.headers()["content-type"]).toBe(type);
    expect(await r.text()).toBe(fixture(path.slice(1)));
  });

  test(`${path} is not there before the first release`, async ({ request }) => {
    expect((await request.get(path)).status()).toBe(404);
  });
}
