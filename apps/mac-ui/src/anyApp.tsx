// The page of the panel over another app (BRIDGE.md, "Squurl from any app"): the interface's code for
// it and the real core, over a bridge that can do little else.
import { AnyApp, type AnyAppHost } from "@squurl/app/any-app";
import { bridgeTransport, createCoreClient, type SquurlBridge } from "@squurl/core-client";
import { createRoot } from "react-dom/client";
import { loadPreferences, macHost } from "./hosts.ts";
import { macMediaUrl } from "./media.ts";

export function panelHost(bridge: SquurlBridge): AnyAppHost {
  const send = async (command: string, payload: unknown = {}) => {
    await bridge.request(command, JSON.stringify(payload));
  };
  const tell = (command: string, payload?: unknown) => void send(command, payload).catch(() => {});
  const { copyText, copyPicture, dragOut, keepInSight } = macHost(bridge);
  return {
    mediaUrl: macMediaUrl,
    ...(copyText ? { copyText } : {}),
    ...(copyPicture ? { copyPicture } : {}),
    ...(dragOut ? { dragOut } : {}),
    ...(keepInSight ? { keepInSight } : {}),
    preferences: () => loadPreferences(bridge),
    onOpen: (listener) => {
      const off = bridge.subscribe("shell.anyAppOpened", listener);
      tell("shell.anyAppReady");
      return off;
    },
    takesKeys: () => tell("shell.anyAppTakesKeys"),
    setHeight: (height) => send("shell.anyAppHeight", { height }),
    drawn: () => tell("shell.anyAppDrawn"),
    close: () => tell("shell.anyAppClose"),
    copied: () => tell("shell.anyAppCopied"),
    show: (itemId) => tell("shell.anyAppShow", { itemId }),
  };
}

export function showPanel(root: HTMLElement): void {
  const bridge = window.squurlBridge;
  // Only the shell opens this page.
  if (!bridge) return;
  const client = createCoreClient(bridgeTransport(bridge));
  createRoot(root).render(<AnyApp client={client} host={panelHost(bridge)} />);
}
