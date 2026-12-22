# Spike: what Apple's classifier calls a design library's pictures

1 December 2026. The code is at the tag `spikes-archive`, in `spikes/own-tags/`.

## Question

Can the on-device classifier (`ClassifyImageRequest`, revision 2) tag saves well enough for the app to do it by itself, and by which rule?

## Answer

Not well enough to tag every picture: under each rule tried, 38% to 64% of the set got no tag at all. Posters, patterns, textiles, glass, ceramics and photographs have no label. The most accurate rule was option 3, the classifier's own labels at 0.5 or more without eleven that fire on almost anything. `PictureLabels` (`native/Sources/SquurlIntelligence/Tagging.swift`) applies that list and threshold, and keeps the words as searchable text, never as tags.

## Numbers

300 museum pictures, three runs with identical labels. One person judged every fifth picture (60 of them) at 0.5 or more.

| rule | pictures with a tag, of 300 | judged tags | right and useful | too general | wrong |
|---|---|---|---|---|---|
| 1. the eight-word vocabulary at 0.7, at most 3 | 107 | 17 | 9 | 3 | 5 |
| 2. the vocabulary at 0.5 without `packaging` and `object` | 168 | 27 | 22 | 0 | 5 |
| 3. raw labels at 0.5 without eleven general ones, at most 3 | 186 | 32 | 31 | 0 | 1 |

The stop lists in options 2 and 3 were drawn from the same verdicts they are measured on, so those shares are optimistic.

The eleven general labels are `art`, `container`, `material`, `outdoor`, `structure`, `document`, `machine`, `sky`, `cloudy`, `frame` and `decoration`.

One picture took 9 to 12 ms to classify at the median (99 to 172 ms for the first, while the model loads).

The set is muted museum work with no screenshots, logos or contemporary packaging, and the samples are small. A library of contemporary work would give other numbers.
