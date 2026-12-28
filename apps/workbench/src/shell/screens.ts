// Screens of apps that do not exist, drawn in code: what somebody who takes screenshots of a first run
// has in the Inbox. One app keeps its colors through all of them, and each step says where it is.

interface Look {
  ground: string;
  card: string;
  ink: string;
  soft: string;
  accent: string;
}

const LOOKS: Record<string, Look> = {
  Harbor: {
    ground: "#f4f1ea",
    card: "#ffffff",
    ink: "#1f2a30",
    soft: "#c9cfcd",
    accent: "#1f7a6d",
  },
  Tideline: {
    ground: "#14181f",
    card: "#1e242e",
    ink: "#eef1f5",
    soft: "#3d4654",
    accent: "#6ea8ff",
  },
  Ledger: {
    ground: "#ffffff",
    card: "#f3f4f6",
    ink: "#17181a",
    soft: "#d5d8dd",
    accent: "#d9482b",
  },
  Orchard: {
    ground: "#fdf3ee",
    card: "#ffffff",
    ink: "#3a1f1a",
    soft: "#ecd3c8",
    accent: "#b8452f",
  },
};
const OTHER: Look = {
  ground: "#e9eaee",
  card: "#fafafb",
  ink: "#26282c",
  soft: "#c6c9d0",
  accent: "#5b55c9",
};

const STEPS = [
  "Welcome aboard",
  "What do you make?",
  "Bring your files",
  "Invite your team",
  "Pick a rhythm",
  "Name your first project",
  "Choose how it looks",
  "Stay in the loop",
  "You are ready",
];

/** The placeholder color of a screen, as the core reckons it from the picture. */
export const groundOf = (app: string): number =>
  Number.parseInt((LOOKS[app] ?? OTHER).ground.slice(1), 16);

/** Step `n` of an app's first run, in a window of `w` by `h`. */
export function screen(app: string, n: number, w: number, h: number): string {
  const { ground, card, ink, soft, accent } = LOOKS[app] ?? OTHER;
  const u = Math.min(w, h) / 100;
  const cx = w / 2;
  const top = h > w ? h * 0.2 : h * 0.12;
  const rows = Array.from({ length: 2 + (n % 2) }, (_, k) => {
    const y = top + (30 + k * 11) * u;
    return `<rect x="${cx - 27 * u}" y="${y}" width="${54 * u}" height="${8.5 * u}" rx="${2 * u}" fill="${card}" stroke="${soft}" stroke-width="${0.3 * u}"/><circle cx="${cx - 21 * u}" cy="${y + 4.25 * u}" r="${2 * u}" fill="${k === n % 2 ? accent : soft}"/><rect x="${cx - 16 * u}" y="${y + 3.4 * u}" width="${(18 + ((k * 7 + n * 5) % 17)) * u}" height="${1.7 * u}" rx="${0.85 * u}" fill="${ink}" opacity=".55"/>`;
  }).join("");
  const dots = STEPS.map(
    (_, k) =>
      `<circle cx="${cx + (k - 4) * 3.2 * u}" cy="${h - 7 * u}" r="${0.9 * u}" fill="${k === n % STEPS.length ? accent : soft}"/>`,
  ).join("");
  const below = top + (32 + (2 + (n % 2)) * 11) * u;
  const text = `font-family="-apple-system, system-ui, sans-serif" text-anchor="middle"`;
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${ground}"/><text x="${cx}" y="${top + 6 * u}" ${text} font-size="${3 * u}" font-weight="600" fill="${accent}">${app || "First run"}</text><text x="${cx}" y="${top + 16 * u}" ${text} font-size="${6.4 * u}" font-weight="700" fill="${ink}">${STEPS[n % STEPS.length]}</text><rect x="${cx - 18 * u}" y="${top + 21 * u}" width="${36 * u}" height="${1.8 * u}" rx="${0.9 * u}" fill="${ink}" opacity=".35"/>${rows}<rect x="${cx - 27 * u}" y="${below}" width="${54 * u}" height="${7.4 * u}" rx="${2 * u}" fill="${accent}"/><rect x="${cx - 7 * u}" y="${below + 2.8 * u}" width="${14 * u}" height="${1.8 * u}" rx="${0.9 * u}" fill="${ground}"/>${dots}</svg>`,
  )}`;
}
