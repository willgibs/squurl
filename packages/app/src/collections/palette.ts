import type { HexColor } from "@squurl/api/types";

/**
 * The colours a collection can be given: the ten named colours of the search-by-colour popover
 * on the C1 boards, so the choice matches what the library offers to search by. Content colours,
 * not interface colours: they mark the person's own collections and never style chrome.
 */
export const COLLECTION_COLOURS: readonly { name: string; hex: HexColor }[] = [
  { name: "Vermilion", hex: "#e4422b" as HexColor },
  { name: "Saffron", hex: "#f2c230" as HexColor },
  { name: "Cobalt", hex: "#2440c8" as HexColor },
  { name: "Forest", hex: "#1f5c3f" as HexColor },
  { name: "Teal", hex: "#2f6f6a" as HexColor },
  { name: "Rose", hex: "#f29bb8" as HexColor },
  { name: "Sky", hex: "#8fc3e8" as HexColor },
  { name: "Kraft", hex: "#c8a57a" as HexColor },
  { name: "Ink", hex: "#161616" as HexColor },
  { name: "Paper", hex: "#f3eee4" as HexColor },
];

export function colourName(hex: HexColor | undefined): string | null {
  if (!hex) return null;
  return COLLECTION_COLOURS.find((c) => c.hex === hex)?.name ?? hex;
}
