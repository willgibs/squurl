/// The page side of the bridge, injected at document start into the main frame's page world.
/// `BRIDGE.md` documents the contract this implements; change both together.
enum BridgeScript {
    static let messageHandlerName = "squurl"

    static let source = #"""
        (() => {
          "use strict";
          if (window.squurlBridge) return;
          const handler = window.webkit && window.webkit.messageHandlers
            && window.webkit.messageHandlers.squurl;
          if (!handler) return;

          class SquurlBridgeError extends Error {
            constructor(code, message) {
              super(message);
              this.name = "SquurlBridgeError";
              this.code = code;
            }
          }

          const toBridgeError = (error) => {
            const raw = error && typeof error.message === "string" ? error.message : String(error);
            try {
              const parsed = JSON.parse(raw);
              if (parsed && typeof parsed.code === "string") {
                return new SquurlBridgeError(parsed.code, String(parsed.message ?? ""));
              }
            } catch {}
            return new SquurlBridgeError("failed", raw);
          };

          const request = (command, payload = "{}") => {
            if (typeof command !== "string") {
              return Promise.reject(new SquurlBridgeError("bad_request", "command must be a string"));
            }
            if (typeof payload !== "string") {
              return Promise.reject(new SquurlBridgeError("bad_request", "payload must be a JSON string"));
            }
            return handler.postMessage({ v: 1, cmd: command, payload }).then(
              (reply) => (typeof reply === "string" ? reply : "null"),
              (error) => { throw toBridgeError(error); },
            );
          };

          const listeners = new Map();
          const subscribe = (event, listener) => {
            if (typeof event !== "string" || typeof listener !== "function") {
              throw new TypeError("subscribe(event: string, listener: (payload: string) => void)");
            }
            let set = listeners.get(event);
            if (!set) { set = new Set(); listeners.set(event, set); }
            set.add(listener);
            return () => {
              set.delete(listener);
              if (set.size === 0 && listeners.get(event) === set) listeners.delete(event);
            };
          };

          // Native calls this once per frame with a JSON array of [event, payload] pairs.
          const deliver = (batch) => {
            const events = JSON.parse(batch);
            for (const [event, payload] of events) {
              const set = listeners.get(event);
              if (!set) continue;
              for (const listener of [...set]) {
                try { listener(payload); } catch (error) { queueMicrotask(() => { throw error; }); }
              }
            }
            return events.length;
          };

          Object.defineProperty(window, "squurlBridge", {
            value: Object.freeze({ version: 1, request, subscribe, SquurlBridgeError, _deliver: deliver }),
            enumerable: false, configurable: false, writable: false,
          });

          // Content-Security-Policy violations, so the smoke check can fail on them.
          const violations = [];
          Object.defineProperty(window, "__squurlCSPViolations", { value: violations });
          document.addEventListener("securitypolicyviolation", (e) => {
            violations.push(`${e.effectiveDirective} ${e.blockedURI}`);
          });

          // WebKit's own context menu (Reload, Inspect Element) is suppressed except where text
          // editing needs it; the interface asks for native menus with shell.contextMenu.
          window.addEventListener("contextmenu", (e) => {
            const t = e.target;
            const editable = t instanceof Element
              && (t.closest("input, textarea, [contenteditable=''], [contenteditable='true']") !== null);
            const selected = String(window.getSelection() ?? "").length > 0;
            if (!editable && !selected && !e.defaultPrevented) e.preventDefault();
          });

          // Presses that move the window. Nothing is measured or kept: at each press the page's own
          // hit test has said what is on top, so what is covered, hidden or inert can never take it,
          // nor a strip from under a control. A `data-drag-region` element is the window's only when
          // it is itself what was pressed. Whatever else draws its own ground (a board, a picture)
          // is asked with `squurl-window-press` whether that place is bare, and says so by
          // canceling it. None of the press then reaches the page, its double click included.
          const forWindow = (e) => {
            const on = e.target;
            if (e.button !== 0 || e.ctrlKey || !(on instanceof Element)) return false;
            return on.hasAttribute("data-drag-region") || !on.dispatchEvent(
              new CustomEvent("squurl-window-press", {
                bubbles: true, cancelable: true, detail: { x: e.clientX, y: e.clientY },
              }));
          };
          let taken = false;
          // Where the shell says the button came up once the system had the mouse, for a window or a
          // file being dragged (ShellWebView.endPress): the end of that press, and never a click.
          const beside = (e) => e.clientX < 0 && e.clientY < 0;
          const take = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
          window.addEventListener("pointerdown", (e) => {
            taken = forWindow(e);
            if (!taken) return;
            take(e);
            request("shell.moveWindow").catch(() => {});
          }, true);
          for (const type of ["mousedown", "pointerup", "mouseup", "click", "dblclick"]) {
            // A click from the keyboard or from the page itself belongs to no press.
            window.addEventListener(type, (e) => {
              const ends = taken || (type === "click" && beside(e));
              if (ends && e.isTrusted && (type === "pointerup" || e.detail > 0)) take(e);
            }, true);
          }
        })();
        """#
}
