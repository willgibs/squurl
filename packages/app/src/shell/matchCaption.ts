// The caption of a card whose match came only from the text read in its picture (round 11,
// board 3, w8): "Text in the picture: “…”". The snippet is text from outside.
import { cleanUntrustedText } from "@squurl/ui";

/** The snippet as shown: unsafe and invisible characters gone, one line, cut with "…". */
export function snippetText(snippet: string): string {
  // The core sends at most 120 code points; the card's width cuts it further with "…".
  return cleanUntrustedText(snippet, 120);
}

/** The caption's whole sentence (also the card's accessible description), or null. */
export function pictureCaption(snippet: string): string | null {
  const text = snippetText(snippet);
  return text ? `Text in the picture: “${text}”` : null;
}
