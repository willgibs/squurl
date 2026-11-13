/** One art pixel is 2 CSS pixels, always drawn at whole-pixel positions. */
export const ART_PIXEL = 2;

export function snapToArtPixel(cssPixels: number): number {
  return Math.round(cssPixels / ART_PIXEL) * ART_PIXEL;
}
