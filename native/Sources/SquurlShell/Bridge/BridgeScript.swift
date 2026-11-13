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

          // Window drag regions: rectangles of [data-drag-region] minus [data-no-drag], sent at
          // most once per frame and only when they change.
          const rect = (el) => {
            const r = el.getBoundingClientRect();
            return [r.x, r.y, r.width, r.height];
          };
          let last = "";
          let scheduled = false;
          const send = () => {
            scheduled = false;
            const payload = JSON.stringify({
              drag: [...document.querySelectorAll("[data-drag-region]")].map(rect),
              noDrag: [...document.querySelectorAll("[data-no-drag]")].map(rect),
            });
            if (payload === last) return;
            last = payload;
            request("shell.setDragRegions", payload).catch(() => {});
          };
          const schedule = () => {
            if (!scheduled) { scheduled = true; requestAnimationFrame(send); }
          };
          const track = () => {
            new ResizeObserver(schedule).observe(document.documentElement);
            new MutationObserver(schedule).observe(document.documentElement, {
              subtree: true, childList: true, attributes: true,
              attributeFilter: ["data-drag-region", "data-no-drag", "class", "style", "hidden"],
            });
            window.addEventListener("resize", schedule);
            schedule();
          };
          if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", track, { once: true });
          } else {
            track();
          }
        })();
        """#
}
