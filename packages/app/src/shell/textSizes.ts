// How large the whole interface is drawn (Settings › General, View › Larger Text, the palette). The
// Mac app zooms the page, which then lays itself out for a window that much smaller.
import { TEXT_SIZES, type TextSize } from "../host.ts";

/**
 * The least of its own pixels the page still holds in. Less than its smallest window elsewhere
 * (`ShellChrome.minimumContentSize`): on a small display set to larger text itself, 1024 points across,
 * a window as large as the screen has 683 of them at 150 percent.
 */
const LEAST = { width: 640, height: 360 };

/** The sizes this screen has room for in a window as large as it, the chosen one always among them. */
export function textSizesFor(
  screen: Pick<Screen, "availWidth" | "availHeight">,
  chosen: TextSize,
): TextSize[] {
  return TEXT_SIZES.filter(
    (percent) =>
      percent === chosen ||
      ((LEAST.width * percent) / 100 <= screen.availWidth &&
        (LEAST.height * percent) / 100 <= screen.availHeight),
  );
}

/** The next larger (`by` 1) or smaller (-1) of those; undefined at the end. */
export function textSizeBeside(
  sizes: readonly TextSize[],
  chosen: TextSize,
  by: 1 | -1,
): TextSize | undefined {
  return sizes[sizes.indexOf(chosen) + by];
}
