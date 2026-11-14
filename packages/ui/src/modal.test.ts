import { describe, expect, it } from "vitest";
import { MODAL_SELECTOR, type ModalLevel, modalOpen } from "./modal.ts";

// A page as a list of elements by their attributes, matched as the DOM matches the attribute
// selectors used here: `[name]` and `[name='value']`, in comma lists. `closest` looks at the
// element itself only; what it sits inside is not modelled.
type El = Readonly<Record<string, string>>;
const matches = (el: El, selector: string) =>
  selector
    .split(",")
    .some((part) =>
      [...part.trim().matchAll(/\[([\w-]+)(?:='([^']*)')?\]/g)].every(
        ([, name = "", value]) => name in el && (value === undefined || el[name] === value),
      ),
    );
function page(...els: El[]): Pick<ParentNode, "querySelectorAll"> {
  const querySelectorAll = (selector: string) =>
    els
      .filter((el) => matches(el, selector))
      .map((el) => ({ closest: (s: string) => (matches(el, s) ? el : null) }));
  return { querySelectorAll } as unknown as Pick<ParentNode, "querySelectorAll">;
}

const PAIRING: El = { role: "alertdialog" };
const SETTINGS: El = { role: "dialog", "data-sq-modal": "" };
const PALETTE: El = { role: "dialog", "aria-modal": "true" };
const PALETTE_CLOSED: El = { ...PALETTE, inert: "" }; // mounted while closed, inert
const FOCUSED_VIEW: El = { role: "dialog", "aria-modal": "true", class: "sq-morph" };
const MENU: El = { role: "menu" };
const POPOVER: El = { role: "dialog" }; // Base UI sets no aria-modal on popovers or dialogs
const TOAST: El = { role: "dialog", "aria-modal": "false" };

const LEVELS: ModalLevel[] = ["consent", "panel", "surface"];
const openAt = (...els: El[]) => LEVELS.filter((level) => modalOpen(level, page(...els)));

describe("modalOpen", () => {
  it.each<[string, El[], ModalLevel[]]>([
    ["nothing", [], []],
    ["a menu, a popover and a toast", [MENU, POPOVER, TOAST], []],
    ["the command palette, closed", [PALETTE_CLOSED], []],
    ["the command palette", [PALETTE], ["surface"]],
    ["the focused view", [FOCUSED_VIEW], ["surface"]],
    ["Settings", [SETTINGS], ["panel", "surface"]],
    ["Settings, hidden", [{ ...SETTINGS, hidden: "" }], []],
    ["the pairing panel", [PAIRING], ["consent", "panel", "surface"]],
    ["the pairing panel over Settings", [SETTINGS, PAIRING], ["consent", "panel", "surface"]],
  ])("%s is open at %j", (_name, els, levels) => {
    expect(openAt(...els)).toEqual(levels);
  });

  it("asks about modal panels by default: the library is locked under Settings, not the palette", () => {
    expect(modalOpen(undefined, page(SETTINGS))).toBe(true);
    expect(modalOpen(undefined, page(PALETTE))).toBe(false);
  });

  it("takes in the levels above at each level", () => {
    expect(MODAL_SELECTOR.panel.startsWith(MODAL_SELECTOR.consent)).toBe(true);
    expect(MODAL_SELECTOR.surface.startsWith(MODAL_SELECTOR.panel)).toBe(true);
  });
});
