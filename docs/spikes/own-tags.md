# Spike: the tags this Mac would suggest, measured (OT0)

Lane `spike/own-tags`, branch `lane/spike/own-tags`, 2026-12-01. Code in `spikes/own-tags/`: a standalone Swift package that depends on SquurlKit by path, and a Node script that turns its output into these tables. Findings only: nothing here is decided, and no product code changed.

## In short

- **The set:** the 300 curated sample pictures. **Today's mapper:** `TagVocabulary.standard` version 2, eight words (architecture, diagram, illustration, interface, map, object, packaging, typography), threshold 0.35, at most 3 tags per picture.
- **Judged by eye** (60 pictures, every tag at 0.5 or more): at 0.7, 17 tags, 53% right and useful, 18% right but too general, 29% wrong. At 0.9, 4 tags: none useful, 2 too general, 2 wrong.
- **A higher threshold does not make the tags more right.** In the judged sample the most confident tags are the worst: `packaging` and `object` on photographed vases and bowls at 0.92 and 0.93, from the evidence labels `container` and `vase`. On the whole set, 12 of the 26 tags at 0.9 or more are `packaging` or `object`.
- **Most judged pictures get no tag.** 30 of the 60 judged pictures get no tag at 0.5, and 47 get none at 0.7. Textiles, patterns, glass, ceramics, lacquer, photographs and a typographic poster get nothing. None of the classifier's 1,303 labels has poster, typography, pattern, photograph, logo or grid in its name.
- **Time:** about 9 to 12 ms per picture to classify (median), 13 to 18 ms with loading. The first picture takes 100 to 170 ms while the model loads. Measured with other lanes building on the machine (load averages 8 to 55).

## How to run

From the repository root. The sample library is outside git (`docs/private/scratchpad/sample-library/`), and the output must go to a folder outside git too. This lane used `docs/private/lane-logs/spike-own-tags/`.

```sh
swift build --package-path spikes/own-tags -c release        # through scripts/slot on a shared machine
B=spikes/own-tags/.build/release/own-tags
S=docs/private/scratchpad/sample-library; O=docs/private/lane-logs/spike-own-tags
node spikes/own-tags/summarize.mjs list "$S/sample-set.json" "$S" > "$O/curated.txt"
$B labels > "$O/labels.txt"                                   # 1,303 labels, each with the words it backs
$B run "$S" "$O/curated.txt" > "$O/run.jsonl"                 # one JSON line per picture; exit 1 if any failed
node spikes/own-tags/summarize.mjs tables "$O/run.jsonl" "$O/labels.txt" poster,typography,grid,packaging,logo,illustration,interface
node spikes/own-tags/summarize.mjs sheet "$O/run.jsonl"       # every fifth picture and what it got at 0.5
node spikes/own-tags/summarize.mjs judged "$O/run.jsonl" "$O/verdicts.txt"
node spikes/own-tags/summarize.mjs rule "$O/run.jsonl" "$O/verdicts.txt" T 0.7 3 [stop,list]
node spikes/own-tags/summarize.mjs same "$O/run.jsonl" "$O/run2.jsonl"
```

- **The curated set** is `sample-set.json`, the file that `curation-result.json` names as its final set (`result.final.file`), read in `position` order. Each picture is `thumbs/<number>.jpg` (214 pictures) or `thumbs-3/<number>.jpg` (86). Their long edges run from 400 to 1700 px, median 599.
- **The program** loads each picture with `ImageInput.load`, the loader the app uses for an item's thumbnail. It then runs `VisionImageClassifier` (`vision-classify/r2`), one picture after another, and records every label at 0.1 or more. It maps the labels with `Tagger` twice: as shipped, and with the same evidence lists at threshold 0.1 and no cap. Every "tags" number below comes from the second mapping, filtered at the stated threshold.
- **Three runs** gave identical labels and tags on all 300 pictures (`same`: 0 differ), and no picture failed: the author's two, and the reviewer's, built from a clean export of the branch.
- **The build** resolves SquurlKit's own dependencies (GRDB, swift-argument-parser) though only SquurlModels and SquurlIntelligence compile. On this machine they came from SwiftPM's cache (`--skip-update`), and nothing was downloaded.
- **The output** (`run.jsonl`, `run2.jsonl`, `labels.txt`, `curated.txt`, `tables.md`, `judged.md`, `rules.md`, `verdicts.txt`, `sheets/`) is in the lane's log folder, never in git.

Vision's labels come in families in which the general label scores at least as high as the specific one: `container` is at least `vase` on all 28 pictures that have `vase` (equal on 14), and `art` at least `illustrations` on all 173 that have `illustrations` (equal on 37). On the one picture with each, `outdoor` scores above `celestial_body` and `moon`, and `machine` equals `timepiece`. So a general label fires whenever its specific one does.

## Tags per picture

Vocabulary tags (today's eight words, no cap):

| threshold | 0 | 1 to 3 | 4 to 6 | more than 6 |
| --- | --- | --- | --- | --- |
| 0.5 | 113 | 187 | 0 | 0 |
| 0.6 | 157 | 143 | 0 | 0 |
| 0.7 | 193 | 107 | 0 | 0 |
| 0.8 | 245 | 55 | 0 | 0 |
| 0.9 | 283 | 17 | 0 | 0 |

At 0.5 or more no picture reaches four words, so the cap of 3 does nothing there. As shipped (threshold 0.35, at most 3), 84 pictures get no tag, 153 get one, 57 get two and 6 get three.

Raw labels, as if every classifier label were a tag (no cap; with a cap of 3, the last two columns would move into "1 to 3"):

| threshold | 0 | 1 to 3 | 4 to 6 | more than 6 |
| --- | --- | --- | --- | --- |
| 0.5 | 103 | 170 | 25 | 2 |
| 0.6 | 148 | 138 | 14 | 0 |
| 0.7 | 189 | 106 | 5 | 0 |
| 0.8 | 242 | 57 | 1 | 0 |
| 0.9 | 283 | 16 | 1 | 0 |

## The most frequent tags at 0.7

Only six of the eight words occur at 0.7. `interface` never occurs at any threshold; its only evidence is `screenshot`, and this set has no screenshots. `diagram` appears on two pictures below 0.5 and never at 0.5 or more.

| tag | pictures |
| --- | --- |
| illustration | 75 |
| object | 17 |
| packaging | 15 |
| typography | 10 |
| architecture | 7 |
| map | 7 |

The raw labels at 0.7 (34 in all), with the word each one backs:

| label | pictures | maps to |
| --- | --- | --- |
| art | 75 | illustration |
| illustrations | 64 | illustration |
| container | 15 | packaging |
| vase | 15 | object |
| document | 10 | typography |
| painting | 8 | illustration |
| map | 7 | map |
| structure | 7 | architecture |
| utensil | 3 | - |
| arch | 2 | architecture |
| handwriting | 2 | typography |
| outdoor | 2 | - |
| tableware | 2 | object |
| book | 1 | - |
| bowl | 1 | - |
| building | 1 | architecture |
| castle | 1 | architecture |
| celestial_body | 1 | - |
| cookware | 1 | - |
| decoration | 1 | - |
| flower | 1 | - |
| frozen | 1 | - |
| lily | 1 | - |
| liquid | 1 | - |
| material | 1 | - |
| moon | 1 | - |
| plant | 1 | - |
| rocks | 1 | - |
| snow | 1 | - |
| stained_glass | 1 | - |
| teapot | 1 | - |
| textile | 1 | - |
| water | 1 | - |
| wood_processed | 1 | - |

## The 40 most frequent labels the mapper drops

These labels back no word in the vocabulary, so they are candidates the vocabulary lacks. They are ranked by the number of pictures that carry them at 0.5, since only 21 reach 0.7. 53 dropped labels reach 0.5. The last places are a tie at one picture, broken by the count at 0.35 and then by name, so 13 more labels with one picture at 0.5 (`games`, `gastropod`, `grass`, `luggage`, `machine` and others) are not shown.

| label | at 0.35 | at 0.5 | at 0.7 | at 0.9 |
| --- | --- | --- | --- | --- |
| book | 14 | 9 | 1 | 0 |
| material | 11 | 6 | 1 | 0 |
| textile | 10 | 5 | 1 | 0 |
| outdoor | 8 | 5 | 2 | 1 |
| utensil | 8 | 4 | 3 | 0 |
| decoration | 7 | 4 | 1 | 0 |
| plant | 6 | 4 | 1 | 0 |
| adult | 9 | 2 | 0 | 0 |
| people | 9 | 2 | 0 | 0 |
| bowl | 3 | 2 | 1 | 0 |
| flower | 3 | 2 | 1 | 0 |
| foliage | 3 | 2 | 0 | 0 |
| lily | 3 | 2 | 1 | 0 |
| rocks | 3 | 2 | 1 | 0 |
| animal | 2 | 2 | 0 | 0 |
| armchair | 2 | 2 | 0 | 0 |
| stained_glass | 2 | 2 | 1 | 0 |
| wood_processed | 2 | 2 | 1 | 0 |
| sign | 4 | 1 | 0 | 0 |
| sky | 4 | 1 | 0 | 0 |
| cloudy | 3 | 1 | 0 | 0 |
| frame | 3 | 1 | 0 | 0 |
| land | 3 | 1 | 0 | 0 |
| cookware | 2 | 1 | 1 | 0 |
| liquid | 2 | 1 | 1 | 0 |
| teapot | 2 | 1 | 1 | 0 |
| water | 2 | 1 | 1 | 0 |
| bird | 1 | 1 | 0 | 0 |
| board_game | 1 | 1 | 0 | 0 |
| celebration | 1 | 1 | 0 | 0 |
| celestial_body | 1 | 1 | 1 | 0 |
| clock | 1 | 1 | 0 | 0 |
| conch | 1 | 1 | 0 | 0 |
| cup | 1 | 1 | 0 | 0 |
| dial | 1 | 1 | 0 | 0 |
| easter_egg | 1 | 1 | 0 | 0 |
| egg | 1 | 1 | 0 | 0 |
| fence | 1 | 1 | 0 | 0 |
| food | 1 | 1 | 0 | 0 |
| frozen | 1 | 1 | 1 | 0 |

## Time per picture

Release build, Apple Silicon, macOS 26.7, with other lanes building on the machine. The load averages (over one minute) were read when the runs ended, and for runs 2 and 3 also at their start. Run 3 is the reviewer's.

| | run 1 (load 30) | run 2 (load 51 to 55) | run 3 (load 8) |
| --- | --- | --- | --- |
| first picture, classify (the model loads) | 119 ms | 172 ms | 99 ms |
| median of the other 299, classify | 11 ms | 12 ms | 9 ms |
| median of the other 299, load and classify | 15 ms | 18 ms | 13 ms |
| slowest of the other 299, load and classify | 109 ms (thumbs/260.jpg) | 156 ms (thumbs/112.jpg) | 57 ms (thumbs/202.jpg) |

## Judged by eye

**Method.** I judged every fifth picture in the set's order, positions 5, 10 and so on to 300: 60 pictures. I looked at each one once, four to a sheet at about 560 px each. The sheets were made with ffmpeg in the log folder and are not in git. I judged every vocabulary tag and every raw label at 0.5 or more: 34 tags and 70 labels, 104 verdicts in all, none missing. The verdicts mean:

- **Right and useful:** true of the picture, and it narrows a design library to a kind of work or subject a designer would search for.
- **Right but too general:** true, but true of most of the library or names no kind of work (`art`, `container`, `object`).
- **Wrong:** not true of the picture.

`illustration` counted as right on drawings, prints, plates and watercolors on paper, and as wrong on an oil painting (418.jpg) and on photographs of objects. One judge made one pass.

Vocabulary tags:

| threshold | judged | right and useful | right but too general | wrong |
| --- | --- | --- | --- | --- |
| 0.5 | 34 | 22 (65%) | 4 (12%) | 8 (24%) |
| 0.6 | 24 | 13 (54%) | 3 (13%) | 8 (33%) |
| 0.7 | 17 | 9 (53%) | 3 (18%) | 5 (29%) |
| 0.8 | 12 | 7 (58%) | 2 (17%) | 3 (25%) |
| 0.9 | 4 | 0 (0%) | 2 (50%) | 2 (50%) |

Raw labels:

| threshold | judged | right and useful | right but too general | wrong |
| --- | --- | --- | --- | --- |
| 0.5 | 70 | 31 (44%) | 37 (53%) | 2 (3%) |
| 0.6 | 47 | 19 (40%) | 26 (55%) | 2 (4%) |
| 0.7 | 31 | 15 (48%) | 15 (48%) | 1 (3%) |
| 0.8 | 23 | 11 (48%) | 11 (48%) | 1 (4%) |
| 0.9 | 4 | 1 (25%) | 2 (50%) | 1 (25%) |

Judged pictures with no vocabulary tag: 30 of 60 at 0.5, 40 at 0.6, 47 at 0.7, 51 at 0.8 and 58 at 0.9.

**Ten right and useful** (picture, tag, confidence):

- 289.jpg illustration 0.70: an engraved plate of insects.
- 283.jpg illustration 0.66: a botanical plate.
- 22.jpg illustration 0.86: an engraved ornamental letter.
- 312.jpg illustration 0.89: an architectural elevation drawing.
- 369.jpg illustration 0.84: a woodblock-printed book spread.
- 246.jpg illustration 0.71: a lithograph poster.
- 124.jpg architecture 0.56: a photograph of a cathedral.
- 353.jpg map 0.86: a bird's-eye map.
- 192.jpg typography 0.53: calligraphy.
- 427.jpg textile 0.81: a quilt (raw label).

**Ten right but too general:**

- 458.jpg object 0.93
- 408.jpg object 0.72
- 507.jpg object 0.92
- 339.jpg object 0.53

Raw labels:

- 112.jpg art 0.90
- 507.jpg container 0.92
- 427.jpg material 0.81
- 472.jpg outdoor 0.82: a photograph of the moon.
- 124.jpg structure 0.56
- 353.jpg document 0.86: a map.

**Ten wrong:**

- 458.jpg packaging 0.93: a ceramic jar.
- 408.jpg packaging 0.72: a glass vase.
- 507.jpg packaging 0.92: a glass bowl.
- 353.jpg typography 0.86: a map.
- 328.jpg illustration 0.65: a photograph of a carved chair.
- 449.jpg illustration 0.65: a photograph of a lacquer cup.
- 470.jpg illustration 0.66: a photograph.
- 418.jpg illustration 0.74: an oil painting.

Raw labels:

- 507.jpg vase 0.92: a bowl.
- 470.jpg decoration 0.66

**What got no vocabulary tag at 0.5** (30 of the 60; three of them got raw labels):

- 10 textiles and patterns: two quilts, a printed furnishing textile, a kimono, an embroidered robe, a woven tunic, a coverlet, a featherwork panel, a woven fragment and a textile design on point paper.
- 6 glass, ceramic and silver vessels.
- 4 lacquer, wood and iron objects.
- 4 prints, drawings and paintings: a woodblock print, a drawing, a geometric abstract painting and an illuminated manuscript.
- 2 decorated papers.
- 2 early photographs.
- 1 typographic poster.
- 1 cosmological map.

## Words a designer would search for

Each word was checked two ways: against the vocabulary's eight words, and against every one of the 1,303 labels the classifier can give (`own-tags labels` lists `ClassifyImageRequest(.revision2).supportedIdentifiers`), not only the labels seen in this run. A label counts when its name contains the word. `typography`, `packaging` and `interface` are vocabulary words that rest on other labels:

- `typography` on `document`, `printed_page`, `handwriting`, `newspaper` and `typewriter`.
- `packaging` on `container`, `bottle`, `jar` and five more.
- `interface` on `screenshot`.

| word | vocabulary word | pictures with the tag at 0.5 | classifier labels containing it | pictures with one at 0.5 |
| --- | --- | --- | --- | --- |
| poster | no | - | none | 0 |
| typography | yes | 29 | none | 0 |
| grid | no | - | none | 0 |
| packaging | yes | 17 | none | 0 |
| logo | no | - | none | 0 |
| illustration | yes | 133 | illustrations | 110 |
| interface | yes | 0 | none | 0 |

No label's name contains poster, lettering, font, grid, logo, layout, pattern, texture, photograph, cover, icon, drawing, ornament, ceramic, abstract, geometric, calligraphy, wallpaper or collage. The nearest labels are `banner` and `billboards` (for poster), `polka_dots` (one pattern), `magazine`, `newspaper`, `graffiti` and `sign`. In this run `banner`, `billboards`, `magazine` and `newspaper` never reached 0.1, `polka_dots` and `graffiti` stayed below 0.5, and `sign` reached 0.5 on one picture. Of the words that do exist, only `illustrations` (110 pictures), `painting` (13), `map` (10), `book` (9), `printed_page` (8) and `textile` (5) reach 0.5 on more than a few pictures of this set.

## Limits of the measurement

- **This is a museum set, not a designer's library.** It has no screenshots, logos, interfaces, contemporary packaging or product photography, so `interface` and `diagram` could hardly appear. A library of contemporary work would give other numbers.
- **One judge, one pass, my own rules.** The line between useful and too general is a judgment. Counting `illustration` on the oil painting (418.jpg) as right would turn 22 / 4 / 8 at 0.5 into 23 / 4 / 7. The reviewer judged 15 of the 60 pictures again (positions 20, 40 and so on to 300; 21 verdicts, each picture looked at once) before reading these verdicts, and agreed on all 21. Six of those 21 verdicts appear among this file's examples, which the reviewer had read first, so 15 are independent.
- **The samples are small.** The shares rest on 34 tags at 0.5, 17 at 0.7 and 4 at 0.9. At 0.9 they are anecdotes.
- **Only tags at 0.5 or more were judged.** The shipped threshold is 0.35, and the 9 tags in the judged sample between 0.35 and 0.5 have no verdict.
- **The pictures are museum web images** (400 to 1700 px), not the app's ingest thumbnails (up to 1536 px). Labels on larger pictures might differ slightly.
- **Timing** was measured under load averages of 30 and 55 from other lanes, and 8 in the reviewer's run; never on a quiet machine. Three runs, no breakdown by processor.
- **The stop lists in options 2 and 3 were drawn from these verdicts,** so their shares on the same sample are optimistic.
- **Recall was not measured** beyond the descriptions of untagged pictures above.
- **Nothing in `SquurlIntelligence` was missing for this.** The vocabulary's threshold and cap can be varied through `TagVocabulary.init`.

## What the numbers suggest

These are options for the rule, with what each would have produced on this set (`summarize.mjs rule`). They are not a decision.

1. **Threshold only.** Keep the vocabulary and the cap of 3, and raise the threshold from 0.35 to 0.7.
   - On the whole set: 107 of 300 pictures get a tag, 131 tags in all (illustration 75, object 17, packaging 15, typography 10, architecture 7, map 7).
   - In the judged sample: 17 tags, 9 right and useful (53%), 3 too general (18%), 5 wrong (29%).
   - For comparison, as shipped: 216 pictures and 285 tags.
   - Against 0.5, the higher threshold removes 17 of the 34 judged tags: 13 right and useful, 1 too general and 3 wrong.
2. **A stop list on the vocabulary.** Threshold 0.5, cap 3, and drop `packaging` and `object` (every one of their tags in the sample was wrong or too general).
   - On the whole set: 168 of 300 pictures get a tag, 190 tags in all (illustration 133, typography 29, architecture 18, map 10).
   - In the judged sample: 27 tags, 22 right and useful (81%), none too general, 5 wrong (19%): `illustration` on three photographs and an oil painting, and `typography` on a map. These shares are measured on the same sample the stop list was drawn from, so they are optimistic.
   - The same rule at 0.7: 92 pictures and 99 tags, and in the sample 9 right and useful, 2 wrong.
3. **Raw labels with a stop list and a cap.** Every classifier label at 0.5 or more except eleven general ones (`art`, `container`, `material`, `outdoor`, `structure`, `document`, `machine`, `sky`, `cloudy`, `frame`, `decoration`), then the 3 strongest per picture.
   - On the whole set: 186 of 300 pictures get a tag, 237 tags in all (illustrations 110, vase 16, painting 13, map 10, book 9, printed_page 7, arch 5, textile 5, …).
   - In the judged sample: 32 tags, 31 right and useful (97%) and 1 wrong (`vase` on a bowl). These shares are measured on the same sample the stop list was drawn from, so they are optimistic.
   - Tags would read as the classifier's names (`illustrations`, `printed_page`, `celestial_body`).
   - `TagVocabulary`'s documentation says a raw label is never a tag, so this option reverses that.

None of the three fixes coverage. Under each one, between 38% and 64% of the set gets no tag at all. Posters, patterns, textiles, glass, ceramics and photographs stay untagged, because the classifier has no label for them. `TagVocabulary` already leaves those words for a model that sees design vocabulary (tier 1).
