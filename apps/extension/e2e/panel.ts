// The panel over a page as a person has it: opened by Chrome's own action, which grants
// `activeTab`, and pressed through the DevTools protocol, which counts as a press.
import { type CDPSession, expect } from "@playwright/test";

type Target = { type: string; url: string; targetId: string };
const targets = async (cdp: CDPSession) =>
  ((await cdp.send("Target.getTargets", { filter: [{}] })) as { targetInfos: Target[] })
    .targetInfos;

/** The panel over the page, opened by Chrome's own action, and pressed as a person presses it: only
 * that lets the extension ask for its permission. */
export class Panel {
  private next = 1;
  private readonly waiting = new Map<number, (answer: Record<string, unknown>) => void>();
  private constructor(
    private readonly cdp: CDPSession,
    private readonly sessionId: string,
  ) {
    cdp.on("Target.receivedMessageFromTarget", (event) => {
      if (event.sessionId !== sessionId) return;
      const { id, result, error } = JSON.parse(event.message);
      this.waiting.get(id)?.(result ?? error);
    });
  }

  static async open(cdp: CDPSession, id: string, url: string): Promise<Panel> {
    const tab = (await targets(cdp)).find((t) => t.type === "tab" && t.url === url);
    if (tab === undefined) throw new Error("the page's tab is not open");
    const send = cdp.send.bind(cdp) as unknown as (m: string, p: object) => Promise<unknown>;
    await send("Extensions.triggerAction", { id, targetId: tab.targetId });
    const shown = async () =>
      (await targets(cdp)).find((t) => t.type === "page" && t.url.endsWith("/popup.html"));
    await expect.poll(async () => (await shown()) !== undefined).toBe(true);
    const { sessionId } = await cdp.send("Target.attachToTarget", {
      targetId: ((await shown()) as Target).targetId,
      flatten: false,
    });
    const panel = new Panel(cdp, sessionId);
    await expect.poll(() => panel.ask("document.getElementById('rows').hidden")).toBe(false);
    return panel;
  }

  private send(method: string, params: object = {}): Promise<Record<string, unknown>> {
    const id = this.next++;
    return new Promise((done) => {
      this.waiting.set(id, done);
      const message = JSON.stringify({ id, method, params });
      this.cdp
        .send("Target.sendMessageToTarget", { sessionId: this.sessionId, message })
        .catch(() => {
          done({});
        });
    });
  }

  async ask(expression: string): Promise<unknown> {
    const answer = await this.send("Runtime.evaluate", { expression, returnByValue: true });
    return (answer["result"] as { value?: unknown } | undefined)?.value;
  }

  /** A press on what `expression` finds, given as the source of a function of the panel's page. */
  pressOn = (expression: string, modifiers = 0) =>
    this.point(expression, ["mouseMoved", "mousePressed", "mouseReleased"], modifiers);
  /** The pointer goes to what `expression` finds and rests there. */
  moveTo = (expression: string) => this.point(expression, ["mouseMoved"]);

  private async point(expression: string, types: string[], modifiers = 0): Promise<void> {
    const at = (await this.ask(`(() => {
      const found = (${expression})();
      if (!found) return null;
      found.scrollIntoView({ block: "nearest" });
      const box = found.getBoundingClientRect();
      const frame = found.ownerDocument === document ? { x: 0, y: 0 } : document.querySelector("iframe").getBoundingClientRect();
      return [frame.x + box.x + box.width / 2, frame.y + box.y + box.height / 2];
    })()`)) as [number, number] | null;
    if (at === null) throw new Error(`nothing to point at: ${expression}`);
    const [x, y] = at;
    for (const type of types) {
      const button = type === "mouseMoved" ? "none" : "left";
      const clickCount = type === "mouseMoved" ? 0 : 1;
      await this.send("Input.dispatchMouseEvent", { type, x, y, button, clickCount, modifiers });
    }
  }

  press = (words: string) =>
    this.pressOn(
      `() => [document, document.querySelector("iframe")?.contentDocument].flatMap((d) => d ? [...d.querySelectorAll("button")] : []).find((b) => b.textContent.trim() === ${JSON.stringify(words)})`,
    );

  /** One of the keys the panel knows, or a letter; `modifiers` as the protocol counts them. */
  async key(key: string, modifiers = 0): Promise<void> {
    const codes: Record<string, number> = {
      Escape: 27,
      Enter: 13,
      Tab: 9,
      " ": 32,
      End: 35,
      Home: 36,
      ArrowLeft: 37,
      ArrowUp: 38,
      ArrowRight: 39,
      ArrowDown: 40,
    };
    const windowsVirtualKeyCode = codes[key] ?? key.toUpperCase().charCodeAt(0);
    const code = key === " " ? "Space" : key;
    for (const type of ["rawKeyDown", "keyUp"]) {
      const event = { type, key, code, windowsVirtualKeyCode, modifiers };
      await this.send("Input.dispatchKeyEvent", event);
    }
  }

  /** What the browser has drawn of the panel, as a PNG. */
  async picture(): Promise<Buffer> {
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    return Buffer.from(String(data), "base64");
  }

  /** Asks for the permission to run something in the page, as a press in the panel would. */
  async askForPage(): Promise<void> {
    const expression = `chrome.permissions.request({ permissions: ["scripting"] })`;
    await this.send("Runtime.evaluate", { expression, userGesture: true, awaitPromise: true });
  }

  words = () => this.ask("document.getElementById('body').innerText") as Promise<string>;
  close = () => this.ask("window.close()");
}
