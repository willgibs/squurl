// The permission to run something in a page: optional, asked for in one file, used in one way.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  ASKER,
  checkProductionBuild,
  checkSources,
  ICON_SIZES,
  OPTIONAL_PERMISSIONS,
  PERMISSIONS,
} from "./build-check.ts";
import { inPage } from "./in-page.ts";
import { picturesInPage } from "./in-page-pictures.ts";

const icons = Object.fromEntries(ICON_SIZES.map((s) => [s, `icon/${s}.png`]));
const png = Object.fromEntries(Object.values(icons).map((path) => [path, ""]));
const prod: Record<string, unknown> = {
  permissions: [...PERMISSIONS],
  optional_permissions: [...OPTIONAL_PERMISSIONS],
  icons,
  action: { default_popup: "popup.html", default_icon: icons },
};
const RUN =
  "let[r]=await chrome.scripting.executeScript({target:{tabId:e},func:N,args:[t,n]});await chrome.permissions.remove({permissions:[`scripting`]})";

describe("the manifest", () => {
  test("is installed with four permissions, and exactly one more may be asked for", () => {
    expect(PERMISSIONS).toEqual(["activeTab", "contextMenus", "nativeMessaging", "storage"]);
    expect(OPTIONAL_PERMISSIONS).toEqual(["scripting"]);
    expect(checkProductionBuild(prod, png)).toEqual([]);
    for (const optional of [undefined, [], ["scripting", "tabs"], ["tabs"], "scripting"]) {
      expect(checkProductionBuild({ ...prod, optional_permissions: optional }, png)).toEqual([
        "optional_permissions must be exactly scripting",
      ]);
    }
    const required = { ...prod, permissions: [...PERMISSIONS, "scripting"] };
    expect(checkProductionBuild(required, png)).toHaveLength(1);
  });
});

describe("the build check on what reaches a page", () => {
  const built = (text: string) => checkProductionBuild(prod, { "background.js": text, ...png });

  test("one function with two numbers, in the top frame of one tab", () => {
    expect(built(RUN)).toEqual([]);
  });

  test("anything else fails it", () => {
    for (const text of [
      "chrome.scripting.executeScript({target:{tabId:e,allFrames:!0},func:N,args:[t,n]})",
      "chrome.scripting.executeScript({target:{tabId:e},files:[`a.js`]})",
      "chrome.scripting.executeScript({target:{tabId:e},func:N,args:[t,n],world:`MAIN`})",
      "chrome.scripting.executeScript(e)",
      "chrome.scripting.insertCSS({target:{tabId:e},css:t})",
      "chrome.scripting.registerContentScripts([e])",
      "let{scripting:s}=chrome",
      "chrome[`scripting`].executeScript(e)",
      "chrome.permissions.request({permissions:[`tabs`]})",
      "chrome.permissions.request({permissions:[`scripting`],origins:[`https://*/*`]})",
      "chrome.permissions.request(e)",
    ]) {
      expect(built(`${RUN};${text}`), text).toEqual([
        "background.js reaches into pages in a way this check does not know",
      ]);
    }
  });

  test("only src/scripting.ts may name it, and that file does no more than it says", () => {
    const own = readFileSync(new URL(`./${ASKER}`, import.meta.url), "utf8");
    expect(own).toContain("chrome.scripting.executeScript(");
    expect(checkSources({ [ASKER]: own })).toEqual([]);
    expect(checkSources({ "save.ts": own })).toEqual(["src/save.ts reaches into pages"]);
    expect(
      checkSources({ [ASKER]: `${own}\nchrome.scripting.insertCSS({ target, css })` }),
    ).toEqual([`src/${ASKER} reaches into pages`]);
  });
});

test("what runs in a page reads no text, field or address, and changes no element", () => {
  const code = inPage.toString();
  for (const word of [
    "textContent",
    "innerText",
    "innerHTML",
    "outerHTML",
    "value",
    "location",
    "href",
    "src",
    "cookie",
    "title",
    "fetch",
    "postMessage",
    "dispatchEvent",
    "setAttribute",
    "getAttribute",
    "classList",
    "dataset",
    "append",
  ]) {
    expect(code.match(new RegExp(`\\b${word}\\b`)), word).toBeNull();
  }
  expect(code).not.toMatch(/\.style\b/);
});

test("what looks for pictures reads no text and no field, sends nothing and changes no element", () => {
  const code = picturesInPage.toString();
  for (const word of [
    "textContent",
    "innerText",
    "innerHTML",
    "outerHTML",
    "value",
    "cookie",
    "localStorage",
    "fetch",
    "XMLHttpRequest",
    "sendBeacon",
    "postMessage",
    "dispatchEvent",
    "setAttribute",
    "classList",
    "append",
    "click",
  ]) {
    expect(code.match(new RegExp(`\\b${word}\\b`)), word).toBeNull();
  }
  expect(code).not.toMatch(/\.style\b/);
});
