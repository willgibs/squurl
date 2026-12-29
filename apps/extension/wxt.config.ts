import { readFileSync } from "node:fs";
import { defineConfig } from "wxt";
import { noticesModules } from "../../scripts/notices-modules-plugin.mjs";
import { extensionVersion, ICON_SIZES, MINIMUM_CHROME, pemBody } from "./src/build-check.ts";

/**
 * Development and end-to-end builds pin the unpacked extension's id with this public key, so the
 * app's development build can list it in the host manifest's `allowed_origins`. The private key
 * was discarded; only the public key is needed for the id. The production build has no `key`
 * (the Web Store assigns the id), and scripts/check-build.ts fails the build if it ever does.
 */
const DEV_KEY_MODES = new Set(["development", "e2e"]);
const devKey = () =>
  pemBody(readFileSync(new URL("./dev-public-key.txt", import.meta.url), "utf8"));

/**
 * The extension's version is the app's (AppVersion.swift, the one place it is kept) as three
 * numbers, in every mode, so every upload to the store is higher than the last and the native
 * host's floor can read it. package.json's `version` is unused.
 */
const VERSION = extensionVersion(
  readFileSync(
    new URL("../../native/Sources/SquurlModels/AppVersion.swift", import.meta.url),
    "utf8",
  ),
);

const ICONS = Object.fromEntries(ICON_SIZES.map((size) => [size, `icon/${size}.png`]));

export default defineConfig({
  // No module-preload polyfill: it is a fetch() the popup never needs (it preloads nothing).
  vite: () => ({
    build: { modulePreload: { polyfill: false } },
    plugins: [noticesModules("extension")],
  }),
  srcDir: "src",
  // `just extension-package`: the zip the Chrome Web Store takes, squurl-<version>-chrome.zip.
  zip: { artifactTemplate: "squurl-{{version}}-{{browser}}.zip" },
  manifest: ({ mode }) => ({
    name: "Squurl",
    // The store's short line too: held equal to store/listing.md by scripts/check-build.ts.
    description:
      "Save images, videos, links and pages to Squurl, the free design library on your Mac.",
    version: VERSION,
    minimum_chrome_version: MINIMUM_CHROME,
    // The solid mark on its tile, made from brand/kit/icon/ by `just icons` (public/icon/).
    icons: ICONS,
    action: { default_title: "Squurl", default_icon: ICONS },
    // contextMenus: the four menu items. nativeMessaging: the host. activeTab: the address, title
    // and picture of the tab where the menu was just used or the popup opened, and nothing else.
    // storage: `storage.session`, the last save the popup explains (gone when the browser closes),
    // and the one choice src/kept.ts keeps; no install warning. No host permissions: the app fetches
    // what is saved.
    permissions: ["activeTab", "contextMenus", "nativeMessaging", "storage"],
    // The extension runs nothing in a page, except when a person presses Capture Whole Page or Choose
    // Pictures… or saves a picture, a video or the page: it asks for this inside the press and gives it back when the page is done, stopped or
    // failed (src/scripting.ts).
    optional_permissions: ["scripting"],
    ...(DEV_KEY_MODES.has(mode) ? { key: devKey() } : {}),
  }),
});
