# Spike: which pictures "have" a picked color, measured (CO0)

Lane `spike/color-nearness`, branch `lane/spike/color-nearness`, 2026-12-08. Code in `spikes/color-nearness/`: a standalone Swift package that depends on SquurlKit by path. Findings and pictures only: nothing here is decided, no product code and no contract changed. The contact sheets are private (`docs/private/spikes-out/color-nearness/`, outside git).

## In short

- **The set:** the 300 curated sample pictures. Every one has a palette. The spike's palettes equal what the real core returns from `items.get` on all five pictures checked.
- **The set is muted.** It is museum pictures: paper, wood, stone and old print. The eight hue picks (#E5352B to #E86FA7) are rare at any T, while the neutral and earth picks match most of the library. No single T serves both. At CIE76 20, #808080 finds 233 of 300 pictures, #2F6FDE finds 0 and #E5352B finds 1.
- **Proposed T.** CIE76 10, 20 and 30: 10 is the extractor's own merge distance, and 20 and 30 are twice and three times that. The other two rules get the T that finds the same total number of (picture, color) pairs over the sixteen colors, so their rows compare at the same breadth: CIEDE2000 8.3, 14.4 and 18.5; OKLab 0.047, 0.098 and 0.123.
- **24 or more results at the middle T:** 8 of 16 colors under each rule (tight: 7, 8, 7; wide: 9, 10, 11).
- **At the same breadth, CIEDE2000 spreads its results over the hues.** At the middle T it finds red 10, blue 7 and purple 6. CIE76 finds 1, 0 and 0 there, and OKLab finds 3, 0 and 0. The hues CIEDE2000 finds are dull ones: its seven blues are slate and cyanotype blue-greys at ΔE00 8.8 to 14.3 (`color-2F6FDE.png`), not a vivid blue. OKLab gives more to orange and teal (21 and 21, against CIEDE2000's 12 and 7), less to yellow (15 against 19), and less to black and white (41 and 125, against 70 and 186).
- **Found by nothing:** with all sixteen picks, 0 pictures at the middle T and 0 at the wide T, because the neutral picks reach every picture. With the eight hues alone, 235 of 300 at the middle T and 50 at the wide T.
- **Largest share first puts backgrounds first.** For #F2C94C under CIEDE2000, the first results are beige papers (shares 912, 824, 654, at ΔE00 about 13 to 14); the yellow posters come later. For #808080, the first results mix grey-brown textiles, papers and lace with objects photographed on grey; CIE76 at 20 also counts a muted purple (ΔE 15.3) and a slate-blue book cover (ΔE 19.6) as grey.
- **Share against weight changes little:** 0 to 5 pictures enter and 0 to 3 leave per color at the middle T; at most 3 of the first 24 change.
- **The Lab source matters.** Converting each entry's hex to Lab, instead of using the stored cluster Lab, changes 36 of 96 CIE76 and CIEDE2000 result sets (68 pictures in or out in all). For the two cores to agree, they need the same source.
- **Time for one query:** over 100,000 palettes, the median is 3.4 ms for CIE76, 2.7 ms for OKLab and 54 ms for CIEDE2000. Over 10,000 palettes: 0.25, 0.18 and 5.5 ms. Load average 8.5 (1 minute) and 13.9 (15 minutes).
- **"The set's four most common colors" by exact hex is degenerate.** Hexes almost never repeat, so the four are the main color of single pictures that are almost one color: #707070 (2 pictures), #E1DAD0, #B6BBAD and #988974 (1 each). They are kept as the brief counts them, all of them neutrals.

## How to run

From the root of the main checkout: `docs/private/` is outside git, so a worktree does not have it (from a worktree, point `S`, `L` and `O` at the main checkout's `docs/private/`). The sample library is outside git, and so is every output.

```sh
scripts/slot swift build --package-path spikes/color-nearness -c release --skip-update --disable-keychain
B=spikes/color-nearness/.build/release/color-nearness
S=docs/private/scratchpad/sample-library; L=docs/private/lane-logs/spike-color-nearness
O=docs/private/spikes-out/color-nearness
$B selftest                                   # CIEDE2000 against eleven of Sharma's published pairs
$B palettes $S $L/palettes.json              # ingest's palette for each curated picture (about 1 s)
$B check $S $L/palettes.json                 # five pictures through the real core; prints equal or DIFFERENT
$B survey $L/palettes.json > $L/survey.md    # results per color over a range of T, and the most common hexes
$B match $L/palettes.json 10 20 30           # the CIEDE2000 and OKLab T with the same breadth as CIE76 10, 20, 30
$B report $S $L/palettes.json $O 10 20 30 8.3 14.4 18.5 0.047 0.098 0.123 E5352B,F2C94C,8B5E3C,808080 CIEDE2000 > $L/report.md
scripts/slot $B timing $L/palettes.json 20 14.4 0.098 > $L/timing.log
```

- **The curated set** is `sample-set.json` in `position` order. Each picture is `thumbs/<number>.jpg` or `thumbs-3/<number>.jpg`, the same files OT0 used.
- **Palettes.** The program makes ingest's 256 px thumbnail with ImageIO, using the same options as `Rendering.thumbnail`, which is internal (the pixel budget check is left out). It then calls the public `AppearanceExtractor.extract(from:)` on it. The contract's `palette` comes from a copy of `Palette.entries` (SquurlCore, internal): equal colors merged, the six largest kept, renormalized to 1000 by largest remainders.
- **The check.** Pictures 1, 61, 121, 181 and 241 are added as data through `items.add` to a throwaway library in a temporary folder, by the real `Core` with real ingest. A text reader that reads nothing marks each picture analyzed, because `items.get` shows a palette only after analysis. All five `items.get` palettes equal the spike's, entry for entry. The temporary folder is deleted afterwards.
- **Conversions and white points.** For CIE76 and CIEDE2000, each entry's Lab is the stored row's `l`, `a`, `b` (the cluster mean, as `item_colors` holds it). The picked color goes through a copy of the extractor's own conversion: sRGB to XYZ, then to CIELAB with the D65 white (0.95047, 1, 1.08883). OKLab is Björn Ottosson's conversion, whose matrices assume D65 sRGB; both the entry and the pick are converted from their hex. CIEDE2000 uses kL = kC = kH = 1 and matches Sharma, Wu and Dalal's pairs 1, 7, 10, 11, 13, 15, 17, 19, 25, 27 and 34 to four decimals (10 to 15 straddle the hue discontinuities).
- **The rule, as decided.** A picture has the color if some entry with a share of at least 50 lies within T. It counts once, by its largest such entry and then its nearest. Pictures come largest share first, then nearest, then in the set's order.
- **Output:** `palettes.json` (the palette dump), `survey.md`, `match.txt`, `check.txt`, `report.md` and `timing.log` are in the lane's log folder. The 22 sheets are in `docs/private/spikes-out/color-nearness/`. None of them is in git.

## Why these T

- **The tight T** is CIE76 10. That is `AppearanceExtractor.mergeDistance`: the extractor merges clusters closer than this, so no two colors of one palette lie within it, and a smaller T would ask for more precision than the palette has.
- **The middle and wide T** are CIE76 20 and 30. At 20, the neutral and earth picks already reach most of the library (#808080 233, #E1DAD0 248, #B6BBAD 274 of 300). At 30 they reach nearly all of it, so a wider T means nothing for them, while the hues are still nearly empty. The survey goes up to 40 (`survey.md`). There #2A9D8F jumps to 209 by taking in grey-greens, which no longer looks like teal.
- **The same breadth for CIEDE2000 and OKLab.** The other two rules get the T that finds as many (picture, color) pairs over the sixteen colors as CIE76 does: 758, 1,582 and 2,065. Those T are found by bisection and rounded (`match`). A row on a color sheet then shows where each rule spends the same number of results, rather than which rule is wider. With the rounded T, CIEDE2000 finds 748, 1,581 and 2,069 pairs, and OKLab 752, 1,579 and 2,063.
- For reference: CIEDE2000 8.3 and 14.4 are well beyond a just-noticeable difference (about 1 to 2.3). OKLab distances are about one hundredth of CIE76 distances, which these T show: 0.047 against 10 and 0.098 against 20.

## Results per rule and T

The contract's `share` (the pictures with that color, out of 300):

| color | CIE76 10 | CIE76 20 | CIE76 30 | CIEDE2000 8.3 | CIEDE2000 14.4 | CIEDE2000 18.5 | OKLab 0.047 | OKLab 0.098 | OKLab 0.123 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| #E5352B | 0 | 1 | 4 | 3 | 10 | 23 | 0 | 3 | 8 |
| #F28C28 | 0 | 2 | 10 | 0 | 12 | 51 | 0 | 21 | 74 |
| #F2C94C | 1 | 5 | 11 | 3 | 19 | 90 | 0 | 15 | 106 |
| #3FA34D | 0 | 0 | 1 | 0 | 1 | 12 | 0 | 1 | 6 |
| #2A9D8F | 0 | 3 | 25 | 0 | 7 | 22 | 0 | 21 | 172 |
| #2F6FDE | 0 | 0 | 0 | 0 | 7 | 14 | 0 | 0 | 2 |
| #7B4BC4 | 0 | 0 | 0 | 0 | 6 | 17 | 0 | 0 | 1 |
| #E86FA7 | 0 | 0 | 1 | 0 | 2 | 7 | 0 | 0 | 6 |
| #8B5E3C | 23 | 101 | 230 | 31 | 109 | 184 | 41 | 199 | 225 |
| #111111 | 35 | 67 | 113 | 43 | 70 | 96 | 21 | 41 | 55 |
| #F5F5F5 | 59 | 175 | 251 | 78 | 186 | 241 | 49 | 125 | 158 |
| #808080 | 110 | 233 | 283 | 92 | 209 | 255 | 100 | 233 | 252 |
| #707070 | 109 | 215 | 277 | 89 | 189 | 238 | 112 | 212 | 243 |
| #E1DAD0 | 154 | 248 | 274 | 176 | 249 | 267 | 129 | 209 | 230 |
| #B6BBAD | 139 | 274 | 290 | 104 | 261 | 280 | 147 | 256 | 266 |
| #988974 | 128 | 258 | 295 | 129 | 244 | 272 | 153 | 243 | 259 |

## Colors with 24 or more results, and pictures found by nothing

| rule | colors with >= 24 (tight, middle, wide) | pictures no color finds (middle, wide) |
| --- | --- | --- |
| CIE76 | 7, 8, 9 | 0, 0 |
| CIEDE2000 | 8, 8, 10 | 0, 0 |
| OKLab | 7, 8, 11 | 0, 0 |

Pictures that no rule finds for any of the sixteen colors: 0 at the middle T and 0 at the wide T. With the eight hue picks alone, 235 at the middle T and 50 at the wide T.

## The contract's share against the stored weight

`weight` is what `item_colors` holds: each cluster's part of all the clusters the extractor kept (each at least 1%, at most 8). `share` renormalizes the six largest to 1000. So for an entry among the six, the share is at least the weight times 1000, less under one thousandth of rounding (on this set no entry crosses 50 that way). Under the weight reading, a picture can only enter through a seventh or eighth color of at least 5%, or through a merge of equal hexes. It leaves when its only qualifying entry has a share of at least 50 but a weight under 5%. Each cell below reads: results under share; pictures that enter and leave under weight; the same within the first 24.

| color | CIE76 n (share), enter, leave; first 24 enter, leave | CIEDE2000 n (share), enter, leave; first 24 enter, leave | OKLab n (share), enter, leave; first 24 enter, leave |
| --- | --- | --- | --- |
| #E5352B | 1, +0, -0; +0, -0 | 10, +3, -0; +3, -0 | 3, +1, -0; +1, -0 |
| #F28C28 | 2, +0, -0; +0, -0 | 12, +3, -0; +3, -0 | 21, +2, -0; +2, -0 |
| #F2C94C | 5, +1, -0; +1, -0 | 19, +1, -0; +1, -0 | 15, +2, -0; +2, -0 |
| #3FA34D | 0, +0, -0; +0, -0 | 1, +0, -0; +0, -0 | 1, +0, -0; +0, -0 |
| #2A9D8F | 3, +0, -0; +0, -0 | 7, +0, -0; +0, -0 | 21, +1, -0; +1, -0 |
| #2F6FDE | 0, +0, -0; +0, -0 | 7, +3, -0; +3, -0 | 0, +0, -0; +0, -0 |
| #7B4BC4 | 0, +0, -0; +0, -0 | 6, +0, -0; +0, -0 | 0, +0, -0; +0, -0 |
| #E86FA7 | 0, +0, -0; +0, -0 | 2, +0, -1; +0, -1 | 0, +0, -0; +0, -0 |
| #8B5E3C | 101, +4, -1; +1, -1 | 109, +5, -2; +1, -1 | 199, +1, -1; +0, -0 |
| #111111 | 67, +1, -0; +1, -1 | 70, +1, -0; +0, -0 | 41, +2, -0; +0, -0 |
| #F5F5F5 | 175, +0, -0; +2, -2 | 186, +0, -0; +2, -2 | 125, +0, -0; +2, -2 |
| #808080 | 233, +1, -0; +1, -1 | 209, +1, -1; +0, -0 | 233, +1, -2; +0, -0 |
| #707070 | 215, +2, -0; +0, -0 | 189, +3, -0; +0, -0 | 212, +2, -1; +1, -1 |
| #E1DAD0 | 248, +0, -0; +0, -0 | 249, +0, -0; +0, -0 | 209, +0, -0; +1, -1 |
| #B6BBAD | 274, +1, -3; +0, -0 | 261, +1, -2; +0, -0 | 256, +0, -2; +2, -2 |
| #988974 | 258, +1, -0; +0, -0 | 244, +0, -0; +0, -0 | 243, +1, -1; +0, -0 |

The sheet `reading-share-vs-weight.png` shows the two readings under CIEDE2000 at 14.4 for the same four colors as the rule sheets. The difference is a few pictures at the end of short lists, so the reading barely matters on this set.

## The Lab source

Lab from the hex instead of the stored row: 36 of 96 CIE76/CIEDE2000 result sets differ, 68 pictures in or out in all.

The contract carries only the RGB24 `color`, so the mock can only convert the hex. If the Swift core matched against the stored cluster Lab, the two cores would disagree on about a third of the lists. Matching on the Lab of the hex in both cores gives one answer. The spike's own lists use the stored Lab, as the brief says.

## Time

Measured with the program's own `query`, in plain Swift with no index, release build, best of 5 runs per color, 16 colors. Each generated palette is a random real palette from the set with every color moved by up to 8 per channel (fixed seed). Entry Lab and OKLab are computed in advance, as a store would hold them; the pick is converted inside each query.

| palettes | CIE76 T 20 | CIEDE2000 T 14.4 | OKLab T 0.098 |
| --- | --- | --- | --- |
| 10,000 | 0.25 ms median, 0.84 ms slowest | 5.5 ms, 6.2 ms | 0.18 ms, 0.79 ms |
| 100,000 | 3.4 ms, 14.4 ms | 54 ms, 64 ms | 2.7 ms, 9.9 ms |

Load average 8.5, 13.1, 13.9 (1, 5 and 15 minutes) at the start, with other lanes building. The review ran it again at a load average of 135: the medians at 100,000 were 6.0, 77 and 2.6 ms, so the order holds. The slowest colors are the neutral ones, because they sort most of the library. CIEDE2000 costs about 15 to 20 times as much per query. A coarse box in Lab around the pick could skip most entries before CIEDE2000 runs; that was not measured.

## The library's most common colors (the popover)

Both ways read every contract entry of the 300 pictures, weighted by its share. Each swatch is the share-weighted mean, in OKLab, of the entries it holds, converted back to sRGB. Its count is the number of pictures with an entry of share 50 or more in it.

- **Clusters** (`library-colors-clusters.png`): weighted k-means with k = 12 in OKLab, seeded the way the extractor seeds its own (the heaviest point, then each time the point with the most weight times squared distance), up to 50 rounds. Heaviest first: #D4CBB9 (124), #EAE3D4 (120), #C0B29C (168), #776A5B (169), #A79A85 (149), #948370 (146), #4F4E49 (110), #352C29 (75), #7B4436 (41), #111110 (28), #497285 (14), #0B195A (3).
- **Fixed bins** (`library-colors-bins.png`): an entry with OKLab chroma under 0.04 is neutral, in five lightness bands (0.3, 0.5, 0.7, 0.85). Every other entry falls into one of 12 hue sectors of 30 degrees times three lightness bands (0.45, 0.7). That makes 41 bins, of which the 12 heaviest are shown: #857F77 (192), #E4DED2 (137), #BDB8AE (171), #D2B995 (84), #504C46 (121), #957855 (69), #1D1B1A (54), #D2CAA5 (22), #9A644E (41), #908961 (19), #6B3A27 (12), #264266 (13).
- On this set, both give mostly beiges, browns and greys, with one red-brown and one blue. The bins keep more distinct hues (an olive, two browns, a tan), while the clusters split the beiges finely and end in a deep blue that only 3 pictures have. Clusters depend on the seeding and change as the library grows. Bins are stable and cheap, and they are the same in both cores with no iteration.

## What the mock would need

The mock holds only RGB24 entries with shares, so it needs:

- the sRGB transfer function and the 3x3 matrix to XYZ with the D65 white above, then the CIELAB function, copied as the extractor writes it (about 15 lines), for CIE76 or CIEDE2000;
- or Ottosson's two 3x3 matrices and a cube root, for OKLab (about 10 lines);
- for CIEDE2000, its formula (about 40 lines, no table);
- the same rule and order.

Nothing needs a table. If both cores take Lab from the hex (see "The Lab source"), they give the same answer to the bit. The mock's rule-made palettes (`mockPalette`: the item's color at 42 to 56%, a shade, a tint, a channel-rotated muted color and sometimes a grey, from a uniformly random RGB color) look nothing like this set. Its colors are spread uniformly over the whole cube, far more saturated on average than this set, with no shared paper beige. So in the mock, the saturated picks should find many items and the neutral picks fewer, the opposite of the real set (reasoned from the rule, not run). The mock's answers will follow the same rule, but they will not look like a real library's.

## The sheets

All of them are in `docs/private/spikes-out/color-nearness/`, each at most 1,580 px wide. Under each picture are the matching entry's color, its share and its distance.

- `color-<hex>.png`, 16 sheets: the three rules at their middle T, the first 24 results each.
- `rule-CIE76.png`, `rule-CIEDE2000.png`, `rule-OKLab.png`: tight, middle and wide for four colors. #E5352B is a saturated hue that is rare here. #F2C94C is where the rules differ most and where paper competes. #8B5E3C is an earth color that is common here. #808080 is a neutral that floods.
- `reading-share-vs-weight.png`: CIEDE2000 at 14.4, the same four colors, share and weight side by side.
- `library-colors-clusters.png`, `library-colors-bins.png`: twelve swatches each.

To look at first (at most six): `color-F2C94C.png`, `color-2F6FDE.png`, `color-808080.png`, `rule-CIEDE2000.png`, `library-colors-clusters.png`, `library-colors-bins.png`.

## What the numbers suggest

1. **CIEDE2000 at 14.4.** At the same breadth as the others, it is the only rule that gives the blue, purple and pink picks a few results on this set, while black and white stay large. It costs 54 ms per query at 100,000 palettes in plain Swift (unindexed), and about 40 more lines in the mock.
2. **OKLab at 0.098.** It is the cheapest (2.7 ms at 100,000) and the simplest in both cores. On this set it leaves blue, purple and pink empty at the middle T, and it gives orange and teal more than CIEDE2000 does (yellow less).
3. **Either rule, ordered nearest first rather than largest share first.** Largest share first puts paper and photographic backdrops at the head of yellow, beige and grey. This option would change round 14's decision 1 ("largest share first"), so it is a question for Fable, not a T; nothing here measures it.

Not an option but a fact for the contract lane: the mock has only the entry's hex, so the two cores give the same lists only if the Swift core also converts the hex (or the contract carries Lab).

## Limits

- One set of 300 museum pictures, muted on purpose by their age. A library of interface screenshots or posters would be far more saturated, and the hue picks would find much more.
- "Equal breadth" calibrates on these sixteen picks; another set of picks would give somewhat different matched T.
- The four "most common" picks were counted by exact hex, as the brief says, which makes them the main colors of near-single-color pictures.
- A picture's match is its single largest entry within T; two nearby entries (30% and 25% of red) are not added together.
- The timing is an in-memory scan with no store, SQL or index, and was measured on a shared machine.
