import { readFileSync } from "node:fs";
import { defineConfig } from "wxt";
import { noticesModules } from "../../scripts/notices-modules-plugin.mjs";
import { pemBody } from "./src/build-check.ts";

/**
 * Development and end-to-end builds pin the unpacked extension's id with this public key, so the
 * app's development build can list it in the host manifest's `allowed_origins`. The private key
 * was discarded; only the public key is needed for the id. The production build has no `key`
 * (the Web Store assigns the id), and scripts/check-build.ts fails the build if it ever does.
 */
const DEV_KEY_MODES = new Set(["development", "e2e"]);
const devKey = () =>
  pemBody(readFileSync(new URL("./dev-public-key.txt", import.meta.url), "utf8"));

export default defineConfig({
  // No module-preload polyfill: it is a fetch() the popup never needs (it preloads nothing).
  vite: () => ({
    build: { modulePreload: { polyfill: false } },
    plugins: [noticesModules("extension")],
  }),
  srcDir: "src",
  manifest: ({ mode }) => ({
    name: "Squurl",
    description: "Save images, links and pages to Squurl.",
    action: { default_title: "Squurl" },
    // contextMenus: the three menu items. nativeMessaging: the host. activeTab: the title of the
    // tab where the menu was just used, and nothing else. storage: only `storage.session`, the
    // last save the popup explains (gone when the browser closes; no install warning). No host
    // permissions or scripting: the extension never reads page content, and the app fetches what
    // is saved.
    permissions: ["activeTab", "contextMenus", "nativeMessaging", "storage"],
    ...(DEV_KEY_MODES.has(mode) ? { key: devKey() } : {}),
  }),
});
