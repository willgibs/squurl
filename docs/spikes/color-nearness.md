# Spike: which pictures "have" a picked color

8 December 2026. The code is at the tag `spikes-archive`, in `spikes/color-nearness/`.

## Question

When a person picks a color, which distance rule and limit decide that a picture has it?

## Answer

CIEDE2000 with a limit of 14.4, taken from the hex in both cores (`COLOR_MATCH_DISTANCE` in `packages/api/src/limits.ts`). At the same breadth it was the only rule that found a few results for the blue, purple and pink picks on this set. OKLab was cheaper and simpler. Lab must come from the hex: matching on the stored cluster Lab in one core and the hex in the other changes 36 of 96 result sets.

## Numbers

300 museum pictures, muted by their age. Eight hue picks and eight neutral and earth picks. The limits were chosen so that each rule finds the same total number of picture and color pairs.

Pictures found at the middle limit, for some of the picks:

| color | CIE76 20 | CIEDE2000 14.4 | OKLab 0.098 |
|---|---|---|---|
| #E5352B red | 1 | 10 | 3 |
| #F2C94C yellow | 5 | 19 | 15 |
| #2F6FDE blue | 0 | 7 | 0 |
| #7B4BC4 purple | 0 | 6 | 0 |
| #8B5E3C earth | 101 | 109 | 199 |
| #808080 grey | 233 | 209 | 233 |

At the middle limit, 8 of the 16 colors give 24 or more results under each rule.

Time for one query, plain Swift with no index, best of 5, load average 8.5:

| palettes | CIE76 | CIEDE2000 | OKLab |
|---|---|---|---|
| 10,000 | 0.25 ms | 5.5 ms | 0.18 ms |
| 100,000 | 3.4 ms | 54 ms | 2.7 ms |

A library of screenshots or posters would be far more saturated, and the hue picks would find much more.
