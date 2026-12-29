import { onResize } from "./resize.ts";

/**
 * Tells the page whether the system always shows its scroll bars, as it does beside a mouse:
 * `data-bars` on the root, where bars.css draws slim ones in place of the wide track. Bars that come
 * with the scrolling lie over the page and stay the system's own. The choice can change while the
 * page is open: a mouse is plugged in. Returns what ends it, for an effect to return.
 */
export function watchBars(): () => void {
  // Firefox takes a width and a color only (bars.css).
  if (!CSS.supports("selector(::-webkit-scrollbar)")) return () => {};
  // It keeps the system's own bar, and what is in it changes size as that begins or ends to take room.
  const probe = document.createElement("div");
  probe.className = "sq-bars-probe";
  probe.ariaHidden = "true";
  probe.style.cssText =
    "position:fixed;width:40px;height:40px;overflow:hidden scroll;visibility:hidden;pointer-events:none";
  const inside = probe.appendChild(document.createElement("div"));
  inside.style.height = "10px";
  document.body.append(probe);
  const ends = onResize([inside], () =>
    document.documentElement.toggleAttribute("data-bars", probe.offsetWidth > probe.clientWidth),
  );
  return () => {
    ends();
    probe.remove();
  };
}
