// Drawn stand-ins for the icons of other makers' apps, which are never in this repository. As macOS
// draws an icon: its shape fills 824 of 1024 points, with room for a shadow around it.

const drawing = (ground: string, figure: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect x="100" y="100" width="824" height="824" rx="186" fill="${ground}"/>${figure}</svg>`,
  )}`;

const SUN = drawing("#d9693f", '<circle cx="512" cy="512" r="210" fill="#fff3e6"/>');
const WAVES = drawing(
  "#16425b",
  '<path d="M220 430q146-150 292 0t292 0M220 620q146-150 292 0t292 0" fill="none" stroke="#9ad1d4" stroke-width="72" stroke-linecap="round"/>',
);
const BLOCKS = drawing(
  "#f1efe7",
  '<path d="M290 290h200v200H290z" fill="#3a5a40"/><path d="M534 534h200v200H534z" fill="#bc4749"/><circle cx="634" cy="390" r="100" fill="#e9b44c"/>',
);
const ICONS = [SUN, WAVES, BLOCKS];

/** One of them by the app's word, the same each time; an address without a picture for one not here. */
export function drawnIcon(app: string): string | undefined {
  if (app === "claude_code") return undefined;
  if (app === "arc") return "data:image/png;base64,";
  const known = ["claude_desktop", "cursor", "vscode"].indexOf(app);
  return ICONS[known < 0 ? app.length % ICONS.length : known];
}
