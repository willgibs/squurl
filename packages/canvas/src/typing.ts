/**
 * Words on the board while they are typed: new ones, those of a text, a frame's title. They reach
 * the board when the typing ends, as one command. Whatever others do meanwhile, they stay in the
 * hand.
 */

import { BOARD_TEXT_MAX } from "@squurl/api/limits";
import type { BoardTextPatch } from "@squurl/api/types";
import { frameUnder, setOps } from "./edit.ts";
import type { BoardEngine, CommandKind } from "./engine.ts";
import { BoardDoc, type BoardNode, type NodeID, type Point, wordsRoom } from "./model.ts";
import type { NodeLayer } from "./nodes.ts";
import { applied, type BoardNodeInput, type BoardOp } from "./ops.ts";
import type { Labels } from "./overlay.ts";
import { NEW_WIDTH } from "./text.ts";
import type { WordsStyle } from "./view.ts";
import { WordsEditor } from "./words.ts";

export interface TypingHost {
  readonly engine: BoardEngine;
  readonly layer: NodeLayer;
  readonly labels: Labels;
  readonly zoom: number;
  /** Draws at once: the words need their element, or have a new size. */
  render(): void;
  change(kind: CommandKind, ops: readonly BoardOp[], say: string, select?: NodeID[]): boolean;
  /** The words take more room than before: as long as they fit, all of them stay in view. */
  grown(n: BoardNode): void;
  /** The free place nearest to a point for the middle of something of this size. */
  free(size: { w: number; h: number }, at: Point): Point;
  /** Command B. */
  bold(): void;
  /** Words that would make a text `length` long are too many, and none of them were taken. */
  tooLong(length: number, room: number): void;
  /** The typing ended, `refocus` when the board is to have the keyboard again. */
  ended(id: NodeID, refocus: boolean): void;
}

interface Session {
  id: NodeID;
  editor: WordsEditor;
  kind: "text" | "title";
  /** The thing as it was last, kept should someone remove it while it is typed. */
  node: BoardNode;
  /** It is not on the board yet. */
  isNew: boolean;
  /** It is as wide as its words, up to a line's usual length. */
  hugs: boolean;
  before: string;
}

/** A node in the frame its middle lies in. */
export function inFrame<T extends { x: number; y: number; w?: number; h?: number }>(
  doc: BoardDoc,
  node: T,
): T & { frameId?: NodeID } {
  const frameId = frameUnder(doc, { x: node.x, y: node.y, w: node.w ?? 0, h: node.h ?? 0 });
  return frameId ? { ...node, frameId } : node;
}

export class Typing {
  readonly #host: TypingHost;
  #now: Session | null = null;

  constructor(host: TypingHost) {
    this.#host = host;
  }

  get id(): NodeID | null {
    return this.#now?.id ?? null;
  }
  get node(): BoardNode | null {
    return this.#now?.node ?? null;
  }
  /** Where the words are typed. */
  get el(): HTMLElement | null {
    return this.#now?.editor.el ?? null;
  }
  has(target: Node): boolean {
    return this.#now?.editor.el.contains(target) ?? false;
  }

  /** What it lays over the board: the words' width, and the text itself while there is none. */
  laying(doc: BoardDoc): BoardOp[] {
    const t = this.#now;
    if (t?.kind !== "text") return [];
    if (!doc.nodes.has(t.id)) return [{ op: "add", node: t.node as BoardNodeInput }];
    return [{ op: "set", id: t.id, set: { x: t.node.x, w: t.node.w } }];
  }

  /** New words with the caret where the hand pressed. */
  begin(at: Point, style: WordsStyle): void {
    const node: BoardNode = {
      id: this.#host.engine.newID(),
      x: Math.round(at.x),
      y: Math.round(at.y - 16),
      w: 2,
      h: 1,
      z: Number.MAX_SAFE_INTEGER,
      text: { ...style, text: " " },
    };
    this.#start(node, true);
  }
  edit(n: BoardNode): void {
    this.#start(n, false);
  }
  /** Words that come whole, in a box as wide as they run, in the free place nearest to a point. */
  paste(at: Point, style: WordsStyle, text: string): void {
    const { length } = [...text];
    const room = wordsRoom(this.#host.engine.doc);
    if (length > room) {
      this.#host.tooLong(length, room);
      return;
    }
    this.begin(at, style);
    const t = this.#now;
    if (!t) return;
    t.editor.el.textContent = text;
    this.#typed();
    const { offsetHeight: h } = t.editor.el.parentElement as HTMLElement;
    const { x, y } = this.#host.free({ w: t.node.w, h }, at);
    t.node = { ...t.node, x, y };
    this.end(true);
  }

  #start(node: BoardNode, isNew: boolean): void {
    const { layer, labels } = this.#host;
    const kind = node.text ? "text" : "title";
    const before = isNew ? "" : (node.text?.text ?? node.frame?.title ?? "");
    // The element is made first, and left to the editor from then on.
    if (kind === "title") labels.editing = node.id;
    else layer.editing = node.id;
    const session = { id: node.id, kind, node, isNew, hugs: isNew, before } as Session;
    this.#now = session;
    this.#host.render();
    const el = kind === "title" ? labels.titleOf(node.id) : layer.mounted.get(node.id)?.inner;
    if (!el) {
      this.#now = null;
      return;
    }
    el.textContent = before;
    if (node.text && !isNew) {
      const most = NEW_WIDTH[node.text.size];
      session.hugs = Math.abs(this.#natural(el, most) - node.w) <= 6;
    }
    session.editor = new WordsEditor(el, {
      label: kind === "text" ? "Text" : "Frame title",
      lines: kind === "text",
      typed: () => this.#typed(),
      // Changing words for fewer is always possible, whatever the board holds.
      fits: (length) => length <= Math.max(this.#room(), [...session.before].length),
      tooLong: (length) => this.#host.tooLong(length, this.#room()),
      done: (keep, refocus) => this.end(keep, refocus),
      ...(kind === "text" ? { bold: () => this.#host.bold() } : {}),
    });
    this.#typed();
  }

  #room(): number {
    return this.#now?.kind === "text"
      ? wordsRoom(this.#host.engine.doc, this.#now.id)
      : BOARD_TEXT_MAX;
  }

  /**
   * How wide the words run by themselves, in the board's px, up to a line's usual length. Read from
   * the words and not from their box: while a letter is typed, WebKit still gives a box of
   * `max-content` the width its words had before that letter. A style changed on the words
   * themselves makes it work the width out anew.
   */
  #natural(el: HTMLElement, most: number): number {
    const s = el.style;
    // Where words change their ink at an edge, they paint a little past their box (canvas.css).
    s.padding = "0";
    s.width = "max-content";
    s.maxWidth = `${most}px`;
    const wide = Math.ceil(el.getBoundingClientRect().width / this.#host.zoom + 0.5);
    s.width = "";
    s.maxWidth = "";
    s.padding = "";
    return Math.max(2, wide);
  }

  /** Keeps the box as wide as its words, its left, middle or right staying where it is. */
  #typed(): void {
    const t = this.#now;
    if (t?.node.text && t.hugs) {
      const w = this.#natural(t.editor.el, NEW_WIDTH[t.node.text.size]);
      const share = { left: 0, center: 0.5, right: 1 }[t.node.text.align];
      if (w !== t.node.w) t.node = { ...t.node, w, x: t.node.x + (t.node.w - w) * share };
    }
    this.#host.render();
    if (t?.node.text && t.editor.read() !== t.before) this.#host.grown(t.node);
  }

  /** The style of what is typed; false when the board has it and is to be told. */
  restyle(patch: BoardTextPatch): boolean {
    const t = this.#now;
    if (!t?.node.text) return true;
    const set: BoardOp = { op: "set", id: t.id, set: { text: patch } };
    t.node = applied(BoardDoc.of([t.node]), [set]).get(t.id) as BoardNode;
    return !this.#host.engine.doc.nodes.has(t.id);
  }
  restyled(): void {
    if (!this.#now) return;
    // WebKit takes the focus from the words when a button beside the board is pressed.
    this.#now.editor.el.focus({ preventScroll: true });
    this.#host.render();
    this.#typed();
  }

  /** The board changed under it. */
  boardChanged(doc: BoardDoc): void {
    const t = this.#now;
    if (!t) return;
    const now = doc.get(t.id);
    if (t.kind === "title" && !now) this.end(false);
    if (!now?.text || !t.node.text) return;
    const { text } = now.text;
    // Someone changed its words: with nothing typed yet, theirs are the ones to type in.
    if (text !== t.before && t.editor.read() === t.before) {
      t.before = text;
      t.editor.el.textContent = text;
      t.editor.selectAll();
    }
    t.node = { ...now, x: t.node.x, w: t.node.w };
  }

  end(keep: boolean, refocus = true): void {
    const t = this.#now;
    if (!t) return;
    const { engine, layer, labels } = this.#host;
    const text = t.editor.read();
    const h = Math.max(1, (t.editor.el.parentElement as HTMLElement).offsetHeight);
    t.editor.end();
    this.#now = null;
    layer.editing = null;
    labels.editing = null;
    if (t.kind === "text" && keep) this.#keep(t, text, h);
    else if (keep && engine.doc.nodes.has(t.id)) {
      const title = text.trim().slice(0, 200);
      const ops = setOps(engine.doc, new Map([[t.id, { frame: { title } }]]));
      this.#host.change("words", ops, "Renamed the frame");
    }
    // What the editor left in the element is written again from the board.
    const m = layer.mounted.get(t.id);
    if (m) m.node = null;
    this.#host.ended(t.id, refocus);
  }

  #keep(t: Session, text: string, h: number): void {
    const { engine } = this.#host;
    const { x, y, w } = t.node;
    const empty = text.trim() === "";
    if (engine.doc.nodes.has(t.id)) {
      if (empty) {
        this.#host.change("remove", [{ op: "remove", id: t.id }], "Removed the text", []);
        return;
      }
      const now = engine.doc.get(t.id)?.text;
      if (now && text !== t.before && now.text !== t.before && now.text !== text) {
        this.#part(t, text, h);
        return;
      }
      const set = { ...(text === t.before ? {} : { x, w, h }), text: { text } };
      const ops = setOps(engine.doc, new Map([[t.id, set]])).map(
        // Refused, not written over, when another's words are there by the time it arrives.
        (op): BoardOp =>
          op.op === "set" && op.set.text ? { ...op, expect: { text: { text: t.before } } } : op,
      );
      this.#host.change("words", ops, "Saved");
      return;
    }
    // Someone removed it while nothing new was typed: it is gone.
    if (empty || (!t.isNew && text === t.before)) return;
    // Words typed into a text that someone removed are not lost: they are a text of their own.
    const id = t.isNew ? t.id : engine.newID();
    const style = t.node.text as NonNullable<BoardNode["text"]>;
    const node = inFrame(engine.doc, { id, x, y, w, h, text: { ...style, text } });
    this.#host.change("words", [{ op: "add", node }], "Added text", [id]);
  }

  /** Another's words stay where they are, and these stand under them as a text of their own. */
  #part(t: Session, text: string, h: number): void {
    const { engine } = this.#host;
    const there = engine.doc.get(t.id) as BoardNode;
    const { w } = t.node;
    const under = { x: there.x + w / 2, y: there.y + there.h + h / 2 };
    const { x, y } = this.#host.free({ w, h }, under);
    const id = engine.newID();
    const style = t.node.text as NonNullable<BoardNode["text"]>;
    const node = inFrame(engine.doc, { id, x, y, w, h, text: { ...style, text } });
    this.#host.change("words", [{ op: "add", node }], "Added text", [id]);
    engine.parted();
  }
}
