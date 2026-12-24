// What the extension keeps after Chrome closes, and the build check that holds it to that.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  checkProductionBuild,
  checkSources,
  ICON_SIZES,
  KEEPER,
  OPTIONAL_PERMISSIONS,
  PERMISSIONS,
} from "./build-check.ts";
import { addsPicture, beginWithPictures, keepAddsPicture } from "./kept.ts";

/** `chrome.storage.local` as a plain object, or one that fails. */
function area(items: Record<string, unknown>, fails = false) {
  const local = {
    get: async (key: string) => {
      if (fails) throw new Error("the disk");
      return key in items ? { [key]: items[key] } : {};
    },
    set: async (more: Record<string, unknown>) => {
      if (fails) throw new Error("the disk");
      Object.assign(items, more);
    },
  };
  vi.stubGlobal("chrome", { storage: { local } });
  return items;
}
afterEach(() => vi.unstubAllGlobals());

describe("whether a saved page comes with a picture", () => {
  test("installing it begins with on, and leaves a choice that is there", async () => {
    const items = area({});
    await beginWithPictures();
    expect(items).toEqual({ pagePicture: true });
    for (const there of [false, "yes"]) {
      const kept = area({ pagePicture: there });
      await beginWithPictures();
      expect(kept).toEqual({ pagePicture: there });
    }
    area({}, true);
    await expect(beginWithPictures()).rejects.toThrow();
  });

  test("it does when that was chosen, and the choice is kept as one value", async () => {
    const items = area({});
    await keepAddsPicture(true);
    expect(items).toEqual({ pagePicture: true });
    expect(await addsPicture()).toBe(true);
    await keepAddsPicture(false);
    expect(items).toEqual({ pagePicture: false });
    expect(await addsPicture()).toBe(false);
    await keepAddsPicture(true);
    expect(items).toEqual({ pagePicture: true });
    expect(await addsPicture()).toBe(true);
  });

  test("what cannot be read is off, never on", async () => {
    // Lost: Chrome gives nothing for a store that was damaged or deleted, and no error.
    area({});
    expect(await addsPicture()).toBe(false);
    for (const odd of ["true", 1, null, undefined, {}, [true]]) {
      area({ pagePicture: odd });
      expect(await addsPicture(), JSON.stringify(odd)).toBe(false);
    }
    area({ pagePicture: true }, true);
    expect(await addsPicture()).toBe(false);
    // Never answered.
    vi.useFakeTimers();
    vi.stubGlobal("chrome", { storage: { local: { get: () => new Promise(() => {}) } } });
    const read = addsPicture();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await read).toBe(false);
    vi.useRealTimers();
    area({ pagePicture: true }, true);
    await expect(keepAddsPicture(true)).rejects.toThrow();
  });
});

describe("the build check on what is kept", () => {
  const icons = Object.fromEntries(ICON_SIZES.map((s) => [s, `icon/${s}.png`]));
  const prod = {
    permissions: [...PERMISSIONS],
    optional_permissions: [...OPTIONAL_PERMISSIONS],
    icons,
    action: { default_popup: "popup.html", default_icon: icons },
  };
  const png = Object.fromEntries(Object.values(icons).map((path) => [path, ""]));
  const built = (path: string, text: string) =>
    checkProductionBuild(prod, { [path]: text, ...png });

  const READ = "let e=await chrome.storage.local.get(`pagePicture`)";
  const WRITE = "await chrome.storage.local.set({pagePicture:e===!0})";
  const POPUP = "chunks/popup-BdXjNTmy.js";

  test("the one key, read and set to true or false, in the worker and the popup", () => {
    expect(built("background.js", READ)).toEqual([]);
    expect(built(POPUP, `${READ};${WRITE};chrome.storage.session.get(x)`)).toEqual([]);
    expect(built("background.js", 'chrome.storage.local.get("pagePicture")')).toEqual([]);
  });

  test("the same calls in any other file fail it", () => {
    for (const path of ["chunks/other-BdXjNTmy.js", "popup.html", "content.js", "x/background.js"])
      expect(built(path, READ), path).toEqual([`${path} uses storage.local`]);
  });

  test("any other key, any other kind of value and any other call fail it", () => {
    for (const text of [
      "chrome.storage.local.get(`lastSave`)",
      "chrome.storage.local.get(null)",
      "chrome.storage.local.get([`pagePicture`,`lastSave`])",
      "chrome.storage.local.set({lastSave:e===!0})",
      "chrome.storage.local.set({pagePicture:e})",
      "chrome.storage.local.set({pagePicture:`https://a.example/`})",
      "chrome.storage.local.set({pagePicture:{url:e}})",
      "chrome.storage.local.set({pagePicture:e===!0,url:t})",
      "chrome.storage.local.set({pagePicture:e===!0?t:n})",
      "chrome.storage.local.set(e)",
      "chrome.storage.local.onChanged.addListener(e)",
      "var K=chrome.storage.local",
    ])
      expect(built("background.js", `${READ};${text}`), text).toEqual([
        "background.js uses storage.local",
      ]);
  });

  test("synced and managed storage fail it anywhere", () => {
    for (const area of ["storage.sync", "storage.managed"]) {
      for (const path of ["background.js", POPUP, "chunks/other.js"])
        expect(built(path, `chrome.${area}.get(\`pagePicture\`)`)).toEqual([
          `${path} uses ${area}`,
        ]);
      expect(checkSources({ [KEEPER]: `chrome.${area}.get("pagePicture")` })).toEqual([
        `src/${KEEPER} uses ${area}`,
      ]);
    }
  });

  test("storage reached by another way fails it", () => {
    for (const text of [
      "chrome.storage[`local`].set({a:1})",
      "let{local:e}=chrome.storage",
      "chrome[`storage`].local",
      "let{storage:e}=chrome",
      "navigator.storage.persist()",
    ])
      expect(built("background.js", text), text).toHaveLength(1);
  });

  test("every other store fails it, by whatever name it goes on", () => {
    for (const [store, texts] of Object.entries({
      localStorage: ["localStorage.x=1", "window[`localStorage`].x=1"],
      indexedDB: ["indexedDB.open(`a`)"],
      caches: [
        "caches.open(`a`)",
        "caches?.open(e)",
        "let c=caches;c.open(e)",
        "let{caches:e}=self",
      ],
      cookie: ["document.cookie=`a=1`", "let d=document;d.cookie=`a=1`"],
      webkitRequestFileSystem: ["self.webkitRequestFileSystem(1,1e6,e)"],
      showSaveFilePicker: ["await showSaveFilePicker()"],
      download: ["a.download=`a.txt`,a.click()"],
    }))
      for (const text of texts)
        for (const path of ["background.js", POPUP, "popup.html", "assets/popup-DDjMEkhp.css"])
          expect(built(path, text), `${path}: ${text}`).toEqual([`${path} uses ${store}`]);
    // A word that only holds one of them is none of them.
    expect(built(POPUP, "e.cookieless=caches1")).toEqual([]);
  });

  test("a kind of file that is not read fails it, and a picture does not", () => {
    for (const path of ["x.mjs", "x.txt", "x", "x.wasm", "x.svg", "data.json", "x.js.map"])
      expect(built(path, "")).toEqual([`${path} is a kind of file this check does not know`]);
    expect(built("icon/x.png", "\u0089PNG download")).toEqual([]);
  });

  test("only src/kept.ts may name it, and that file does no more than it says", () => {
    const kept = readFileSync(new URL(`./${KEEPER}`, import.meta.url), "utf8");
    expect(kept).toContain("chrome.storage.local.set(");
    expect(checkSources({ [KEEPER]: kept })).toEqual([]);
    expect(checkSources({ "save.ts": kept })).toEqual(["src/save.ts uses storage.local"]);
    expect(checkSources({ "entrypoints/kept.ts": kept })).toEqual([
      "src/entrypoints/kept.ts uses storage.local",
    ]);
    expect(checkSources({ [KEEPER]: `${kept}\nchrome.storage.local.clear()` })).toHaveLength(1);
  });
});
