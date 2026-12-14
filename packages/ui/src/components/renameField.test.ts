import { describe, expect, it } from "vitest";
import { type RenameAnswer, type RenameClose, renameSession } from "./renameField.ts";

/** A tag-like field: empty and in-use names answer a sentence, an unchanged one closes unsent. */
function field(opts: { stored?: string; taken?: string[]; later?: boolean } = {}) {
  const stored = opts.stored ?? "blue";
  const sent: string[] = [];
  const closed: RenameClose[] = [];
  const said: (string | null)[] = [];
  let release: (() => void) | null = null;
  const judge = (text: string): RenameAnswer => {
    const name = text.trim().slice(0, 100);
    if (!name) return "empty";
    if (name === stored) return null;
    if (opts.taken?.includes(name.toLowerCase())) return "taken";
    sent.push(name);
    return null;
  };
  const session = renameSession(() => ({
    keep: (text) =>
      opts.later
        ? new Promise<RenameAnswer>((resolve) => {
            release = () => resolve(judge(text));
          })
        : judge(text),
    close: (how) => closed.push(how),
    say: (m) => said.push(m),
  }));
  return { session, sent, closed, said, release: () => release?.() };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("the rename rule", () => {
  it("Return saves a new name once and closes", () => {
    const f = field();
    expect(f.session.key("Enter", false, "navy")).toBe(true);
    expect(f.sent).toEqual(["navy"]);
    expect(f.closed).toEqual(["kept"]);
  });

  it("a held Return, or a second press while the first is on its way, sends once", async () => {
    const f = field({ later: true });
    f.session.key("Enter", false, "navy");
    f.session.key("Enter", true, "navy");
    f.session.key("Enter", false, "navy");
    f.release();
    await flush();
    expect(f.sent).toEqual(["navy"]);
    expect(f.closed).toEqual(["kept"]);
    f.session.key("Enter", false, "navy");
    expect(f.sent).toEqual(["navy"]);
  });

  it("Escape cancels: nothing is sent, and a later blur does nothing", () => {
    const f = field();
    expect(f.session.key("Escape", false, "navy")).toBe(true);
    f.session.blur("navy");
    expect(f.sent).toEqual([]);
    expect(f.closed).toEqual(["canceled"]);
  });

  it("other keys are the field's own", () => {
    const f = field();
    expect(f.session.key("a", false, "navya")).toBe(false);
    expect(f.closed).toEqual([]);
  });

  it("losing focus with a name that can be saved saves it, as Return does", () => {
    const f = field();
    f.session.blur("navy");
    expect(f.sent).toEqual(["navy"]);
    expect(f.closed).toEqual(["left"]);
  });

  it("losing focus with an empty name closes, sends nothing and says nothing", () => {
    const f = field();
    f.session.blur("   ");
    expect(f.sent).toEqual([]);
    expect(f.closed).toEqual(["left"]);
    expect(f.said).toEqual([]);
  });

  it("losing focus with an unchanged name closes and sends nothing", () => {
    const f = field();
    f.session.blur("blue");
    expect(f.sent).toEqual([]);
    expect(f.closed).toEqual(["left"]);
  });

  it("losing focus with a name in use closes, sends nothing and says nothing", () => {
    const f = field({ taken: ["red"] });
    f.session.blur("Red");
    expect(f.sent).toEqual([]);
    expect(f.closed).toEqual(["left"]);
    expect(f.said).toEqual([]);
  });

  it("Return with an empty or in-use name says why and stays open, until focus leaves", () => {
    const f = field({ taken: ["red"] });
    f.session.key("Enter", false, "");
    f.session.key("Enter", false, "red");
    expect(f.said).toEqual(["empty", "taken"]);
    expect(f.closed).toEqual([]);
    f.session.blur("red");
    expect(f.closed).toEqual(["left"]);
    expect(f.sent).toEqual([]);
  });

  it("a name over its length is cut, never refused", () => {
    const f = field();
    f.session.blur("x".repeat(140));
    expect(f.sent).toEqual(["x".repeat(100)]);
    expect(f.closed).toEqual(["left"]);
  });

  it("focus leaving while a Return is on its way: the answer closes the field, with no sentence", async () => {
    const f = field({ later: true, taken: ["red"] });
    f.session.key("Enter", false, "red");
    f.session.blur("red");
    f.release();
    await flush();
    expect(f.said).toEqual([]);
    expect(f.closed).toEqual(["left"]);
  });

  it("a keep that fails closes the field", async () => {
    const closed: RenameClose[] = [];
    const s = renameSession(() => ({
      keep: () => Promise.reject(new Error("refused")),
      close: (how) => closed.push(how),
      say: () => {},
    }));
    s.key("Enter", false, "navy");
    await flush();
    expect(closed).toEqual(["kept"]);
  });
});
