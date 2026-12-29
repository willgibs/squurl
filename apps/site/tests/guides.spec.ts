// The three guides (/agents, /iphone, /privacy) and their list, against the built site and,
// for the Shortcut, the fixture build (playwright.config.ts).
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { qrMatrix, qrPath } from "../src/content/qr.ts";
import { SHORTCUT_URL } from "../src/site.config.ts";
import { FIXTURE_SHORTCUT_URL, fixturePort } from "./port.ts";
import { seen } from "./seen.ts";

const FIXTURE = `http://127.0.0.1:${fixturePort()}`;

const GUIDES = {
  "/agents": [
    "Let your AI agent work with your library",
    "Connect an app",
    "Things to ask",
    "Say what each picture is for",
    "What an agent can do",
    "What it cannot do",
    "Undo what it did",
    "The command line",
  ],
  "/iphone": [
    "Save from your iPhone",
    "Set it up",
    "What it needs",
    "If something does not arrive",
  ],
  "/work": [
    "Work with what you saved",
    "Keep a picture in sight",
    "Say what each picture is for",
    "Show a board to someone",
    "Screenshots of one app",
    "One project at a time",
    "Folders you already have",
    "Keep a collection out of sight",
    "Who made it",
  ],
  "/privacy": [
    "Your library stays on your Mac",
    "What stays on your Mac",
    "Keep it on another disk",
    "The three things Squurl fetches",
    "The Chrome extension",
    "Agents",
    "Your iPhone",
    "This site",
  ],
} as const;

const headings = (page: Page) =>
  page.locator("main :is(h1, h2):not(.part *)").evaluateAll((hs) => hs.map((h) => h.textContent));

for (const [route, [title, ...sections]] of Object.entries(GUIDES)) {
  test(`${route} reads with JavaScript off: its title, then every section in order`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(route);
    expect(await headings(page)).toEqual([title, ...sections]);
    await expect(page.locator("main")).not.toContainText("stub");
    await context.close();
  });
}

test("/agents: the steps, the requests with their scopes, and every fragment's words", async ({
  page,
}) => {
  await page.goto("/agents");
  const main = page.locator("main");
  await expect(main.locator(".guide-steps li")).toHaveText([
    "1In Squurl, open Settings, then Agents, and turn on Allow agents.",
    "2Choose Connect an App, pick your app and copy the setup into it. Squurl does not change other apps’ settings.",
    "3The first time your app reaches Squurl, Squurl asks. Choose Read, Add or Organize, then Allow. Each app asks once.",
  ]);
  await expect(main.locator(".guide-ask span")).toHaveText([
    "Needs Read",
    "Needs Read",
    "Needs Organize",
    "Needs Organize",
    "Needs Read",
    "Needs Organize",
  ]);
  await expect(main.locator(".guide-ask").first()).toHaveText(
    "“Make the header like the ones I have selected in Squurl.”Needs Read",
  );
  await expect(main.locator(".guide-ask").last()).toHaveText(
    "“Tag everything in my Inbox that has hand-drawn lettering as lettering.”Needs Organize",
  );
  await expect(main.locator(".guide-mini li")).toHaveText(
    ["Claude Desktop", "Claude Code", "Cursor", "VS Code"].map((n) => `${n[0]}${n}Copy Setup`),
  );
  // What an agent reads is what the sample library's board says under that picture.
  await expect(main.locator(".read")).toHaveCount(1);
  await expect(main.locator(".read-lead")).toHaveText("Color");
  await expect(main.locator(".read-colors li")).toHaveText(Array(4).fill(/^#[0-9a-f]{6}\d+%$/));
  // The app's own request, with its own words: the three levels a person chooses from.
  await expect(main.locator(".consent-plate .sq-pairing-level")).toHaveText([
    /^Read/,
    /^Add/,
    /^Organize/,
  ]);
  await expect(main.locator(".guide-row-tall")).toHaveText(
    "Allow agentsOff disconnects every app at once",
  );
  // The app's own list, which has the last change first, as the words beside it say.
  await expect(main.locator(".sq-activity-undo-session")).toHaveText("Undo Session");
  await expect(main.locator(".sq-activity-words")).toHaveText([
    /^Tagged \d+ items with /,
    /^Added \d+ items to /,
    /^Created collection /,
  ]);
  const times = await main.locator(".sq-activity-time").allTextContents();
  expect(times).toEqual([...times].sort().reverse());
  await expect(main.locator(".code-line code")).toHaveText([
    "squurl search poster --json",
    "squurl search --color 1f6feb",
  ]);
  await expect(page.getByText("Squurl also has a command line,")).toHaveText(
    "Squurl also has a command line, squurl, for Terminal and scripts: search, add, tag, find similar, find by color and undo. It pairs like any other app, and its changes appear in Activity too.",
  );
});

test("what lies on a guide's plate lies on it whole, at every width", async ({ page }) => {
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of ["/agents", "/iphone", "/privacy"]) {
      await page.goto(route);
      const cut = await page.locator(".guide-frag").evaluateAll((plates) =>
        plates.flatMap((plate) => {
          const { left, right } = plate.getBoundingClientRect();
          return [
            ...plate.querySelectorAll(
              ".sq-pairing, .sq-pairing *, .sq-activity-panel, li, .code-line, button",
            ),
          ]
            .filter((e) => {
              const box = e.getBoundingClientRect();
              return box.width > 1 && (box.left < left + 12 || box.right > right - 12);
            })
            .map((e) => e.className || e.tagName);
        }),
      );
      expect(cut, `${route} at ${width}`).toEqual([]);
    }
  }
});

test("a section without a picture has its words beside its heading, and none leaves a half empty", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const route of ["/agents", "/iphone", "/privacy"]) {
    await page.goto(route);
    const reach = await page.locator(".guide-sec").evaluateAll((sections) =>
      sections.map((section) => {
        const { left, width } = section.getBoundingClientRect();
        const right = section.lastElementChild?.getBoundingClientRect();
        return ((right?.left ?? left) - left) / width;
      }),
    );
    for (const at of reach) expect(at, route).toBeGreaterThan(0.49);
  }
});

test("a word of code has the code's face, in a sentence and in a line of its own", async ({
  page,
}) => {
  await page.goto("/agents");
  const faces = await page
    .locator("main code")
    .evaluateAll((all) => all.map((el) => getComputedStyle(el).fontFamily));
  expect(faces.length).toBeGreaterThan(1);
  for (const face of faces) expect(face).toMatch(/SF Mono|ui-monospace/);
});

test("/agents: Copy copies the command line once and reads Copied for 2 seconds", async ({
  page,
}) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const copied: string[] = [];
    Object.assign(window, { __copied: copied });
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (t: string) => void copied.push(t) },
    });
  });
  await page.goto("/agents");
  const copied = () => page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);
  const lines = ["squurl search poster --json", "squurl search --color 1f6feb"];
  for (const index of lines.keys()) {
    const button = page.locator(".code-copy").nth(index);
    await button.dblclick();
    await expect(button).toHaveText("Copied");
    await page.clock.runFor(2100);
    await expect(button).toHaveText("Copy");
    // Each button adds its own line, once, and nothing else.
    expect(await copied()).toEqual(lines.slice(0, index + 1));
  }
});

test("/iphone without the Shortcut's address: no QR code and no Add the Shortcut", async ({
  page,
}) => {
  expect(SHORTCUT_URL, "the committed config has no Shortcut yet").toBeNull();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/iphone");
    await expect(page.locator("main svg[aria-label='QR code']")).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText("Point your iPhone’s camera");
    await expect(page.locator("main")).not.toContainText("Add the Shortcut.");
    await expect(page.getByRole("link", { name: "Add the Shortcut" })).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText("Opens the Shortcuts app.");
  }
});

test("/iphone: the Capture page's iPhone section after set-up, each line in order", async ({
  page,
}) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/iphone");
    await expect(page.locator("main .guide-mini")).toHaveText(
      "From your iPhoneLast arrived 2 minutes ago · 14 itemsEach one leaves iCloud Drive › Shortcuts › Squurl once it is added.",
    );
    await expect(page.locator("main .guide-mini strong")).toHaveText([
      "From your iPhone",
      "Last arrived 2 minutes ago · 14 items",
    ]);
    await expect(page.locator("main .guide-steps li").first()).toHaveText(
      "1Add the shortcut, then tap Add Shortcut.",
    );
    await expect(page.locator("main .doc-lede")).toContainText("A shortcut on your iPhone");
  }
});

test("/iphone with an address: the QR code wide, the button on a phone", async ({ page }) => {
  await page.goto(`${FIXTURE}/iphone`);
  const qr = page.locator("main svg[aria-label='QR code']");
  await expect(qr).toBeVisible();
  await expect(
    page.getByText("Point your iPhone’s camera here to add the shortcut."),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Add the Shortcut" })).toBeHidden();
  // The drawn modules are exactly qrcode-generator's code for the address (decoded once by
  // Vision during lane SW3; this keeps the drawing tied to the matrix).
  expect(await qr.locator("path").getAttribute("d")).toBe(qrPath(qrMatrix(FIXTURE_SHORTCUT_URL)));
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(qr).toBeHidden();
  const add = page.getByRole("link", { name: "Add the Shortcut" });
  await expect(add).toBeVisible();
  await expect(add).toHaveAttribute("href", FIXTURE_SHORTCUT_URL);
  await expect(page.getByText("Opens the Shortcuts app.")).toBeVisible();
});

test("no byte of qrcode-generator ships", () => {
  for (const dist of ["../dist/", `../${"node_modules/.site-fixture"}/`]) {
    const root = fileURLToPath(new URL(dist, import.meta.url));
    const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((n) =>
      /\.(html|js|css)$/.test(n),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const n of files) {
      const text = readFileSync(`${root}${n}`, "utf8");
      expect(text, n).not.toMatch(/qrcode|Kazuhiko|getModuleCount|createSvgTag/i);
    }
  }
});

test("/privacy: the Chrome extension sees a page only when it is used", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.locator("[aria-labelledby=chrome] .doc-p")).toHaveText([
    "It sees a page only when you use it there: when you right-click and choose Save to Squurl, or open its panel. When you save the page itself, it also takes a picture of what the tab shows, unless you turn that off in its panel. What you save goes to Squurl on this Mac and nowhere else. It does not read your history or any other page.",
    "It runs nothing in a page until you save something there or press one of two buttons. With a picture, a video or the page, it reads who the page says made it. Capture Whole Page scrolls the page to its end and back. Choose Pictures looks for the page’s pictures and videos, their sizes, descriptions and makers, and Chrome loads them once more, without cookies, to show them to you.",
  ]);
});

test("on a page shorter than its window the footer stands at the window's foot", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  for (const route of ["/changes", "/guides", "/no-such-page"]) {
    await page.goto(route);
    const foot = await page.locator("footer").evaluate((e) => e.getBoundingClientRect().bottom);
    expect(foot, route).toBeCloseTo(1100, 0);
    expect(await page.evaluate(() => document.documentElement.scrollHeight), route).toBe(1100);
  }
});

for (const [width, space] of [
  [1440, 96],
  [390, 64],
] as const) {
  test(`at ${width}, every short page ends the same way above the footer`, async ({ browser }) => {
    // A window shorter than any of them.
    const context = await browser.newContext({ viewport: { width, height: 400 } });
    const page = await context.newPage();
    for (const route of ["/agents", "/iphone", "/privacy", "/guides", "/download", "/changes"]) {
      await page.goto(route);
      const left = await page.evaluate(() => {
        const last = document.querySelector("main > .doc")?.lastElementChild as HTMLElement;
        const foot = document.querySelector("footer") as HTMLElement;
        return foot.getBoundingClientRect().top - last.getBoundingClientRect().bottom;
      });
      expect(Math.round(left), route).toBe(space);
    }
    await context.close();
  });
}

test("/privacy: what this site promises holds: no cookie, no other origin, only its own scripts", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const urls: string[] = [];
  context.on("request", (r) => {
    urls.push(r.url());
  });
  for (const route of ["/", "/privacy", "/agents", "/iphone", "/guides", "/download", "/changes"]) {
    const res = await page.goto(route);
    expect(res?.headers()["set-cookie"], route).toBeUndefined();
    const scripts = await page
      .locator("script")
      .evaluateAll((s) => s.map((e) => e.getAttribute("src")));
    for (const src of scripts)
      expect(src, route).toMatch(
        route === "/" ? /^\/assets\/(shell|index)-[\w-]+\.js$/ : /^\/assets\/shell-[\w-]+\.js$/,
      );
  }
  expect(await context.cookies()).toEqual([]);
  const origin = new URL(baseURL ?? "").origin;
  expect(urls.filter((u) => !u.startsWith(`${origin}/`))).toEqual([]);
  await context.close();
});

// Baselines (macOS Chromium only, as the home's).
for (const [name, url, width, scheme] of [
  ["agents-1440-light", "/agents", 1440, "light"],
  ["agents-1440-dark", "/agents", 1440, "dark"],
  ["agents-390-light", "/agents", 390, "light"],
  ["agents-390-dark", "/agents", 390, "dark"],
  ["iphone-1440-light", "/iphone", 1440, "light"],
  ["iphone-1440-dark", "/iphone", 1440, "dark"],
  ["iphone-390-light", "/iphone", 390, "light"],
  ["iphone-shortcut-1440-light", `${FIXTURE}/iphone`, 1440, "light"],
  ["work-1440-light", "/work", 1440, "light"],
  ["work-1440-dark", "/work", 1440, "dark"],
  ["work-390-light", "/work", 390, "light"],
  ["privacy-1440-light", "/privacy", 1440, "light"],
  ["privacy-1440-dark", "/privacy", 1440, "dark"],
  ["privacy-390-light", "/privacy", 390, "light"],
  ["guides-1440-light", "/guides", 1440, "light"],
  ["guides-1440-dark", "/guides", 1440, "dark"],
] as const) {
  test(`guide picture of ${name}`, async ({ browser, browserName }) => {
    test.skip(process.platform !== "darwin" || browserName !== "chromium", "macOS Chromium only");
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      colorScheme: scheme,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await seen(page, scheme);
    await page.goto(url);
    await expect(page).toHaveScreenshot(`${name}.png`, {
      fullPage: true,
    });
    await context.close();
  });
}

test("/guides answers without JavaScript, lists the guides in order and ends on What’s new", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  const res = await page.goto("/guides");
  expect(res?.status()).toBe(200);
  await expect(page).toHaveTitle("Guides · Squurl");
  await expect(page.locator("meta[name=description]")).toHaveAttribute(
    "content",
    "Every guide to Squurl, in one place.",
  );
  await expect(page.locator("link[rel=canonical]")).toHaveAttribute(
    "href",
    "https://squurl.com/guides",
  );
  const main = page.locator("main");
  await expect(main.locator("h1")).toHaveText("Guides");
  await expect(main.locator("h2 a")).toHaveText([
    "Save from your iPhone",
    "Work with what you saved",
    "Let your AI agent work with your library",
    "Your library stays on your Mac",
  ]);
  expect(
    await main.locator("h2 a").evaluateAll((as) => as.map((a) => a.getAttribute("href"))),
  ).toEqual(["/iphone", "/work", "/agents", "/privacy"]);
  await expect(main.locator("section p")).toHaveText([
    "Share a picture or a link on your iPhone, and it arrives in Squurl on your Mac.",
    "Keep a picture in sight over any app, say what each one is for, and file the screenshots of one app together.",
    "Connect an agent app, choose what it can do, and see and undo what it did.",
    "What Squurl keeps, the three things it fetches, and who can see what.",
  ]);
  await expect(main.locator("article > p")).toHaveText(
    "What changed in each version is in What’s New.",
  );
  await expect(main.getByRole("link", { name: "What’s New" })).toHaveAttribute("href", "/changes");
  await context.close();
});

test("the shortcut is written in lowercase", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.locator("main")).toContainText(
    "Items from the shortcut travel through your own iCloud Drive, from your iPhone to your Mac.",
  );
});
