# The sample library

What Try the Sample Library shows in the Mac app, the pictures at the foot of its first launch, the site's live demo and stills, and the README's pictures. All of it is made from one set of pictures by one command:

```sh
just samples <folder>
```

It reads the folder and never writes in it. It takes about two minutes once the core is built. Then look at what it printed, at `git diff`, and at the app (`just pictures first-launch`) and the demo (`just site-dev`, then `/demo`); arrange with `picks.ts`, and run `just samples` with no folder until it is right.

## What a set must contain

| In the folder | What it holds |
|---|---|
| `manifest.json` | A list with one record for each picture: `id` (a-z, 0-9 and "-"; the same picture keeps its id in the next set), `title`, `category`, `tags` (a list, most telling first) and `full` (the picture's path in the folder). Anything else in a record is ignored. |
| The pictures | One file each, WebP, PNG or JPEG. The long side at least 1,500 pixels; 2,400 is the most that shows. |
| `long/` | May be missing. Pages much taller than wide, `<id>.webp`, at the width they are read at (1,290 pixels) and under 400 KB: taken for the opened picture instead of `full`, whose small words would be soft. |
| `loops.json` | May be missing. Short silent loops: `id`, `title`, `category`, `tags`, `video` (an MP4, H.264, under 1.5 MB, its index before its pictures), `poster` (the picture it shows before it plays) and `seconds`. Only those `picks.ts` names in `loops` are taken. Its file has to say its colors, or it begins in others than its poster's: when `ffprobe` shows `color_space=unknown`, `ffmpeg -i in.mp4 -c copy -bsf:v h264_metadata=colour_primaries=1:transfer_characteristics=13:matrix_coefficients=6:video_full_range_flag=0 -movflags +faststart out.mp4` says them without encoding it again (6 is what `ffmpeg` makes of a picture; try 1 where the two still differ). |
| `PROVENANCE-lines.md` | One line for each picture: ``- `…/full/<id>.webp`: "Title" (Category). How it was made. Original work, no third-party content.`` The last sentence is required. A loop's line is ``* `…/loops/<id>.mp4`: "Title". How it was made. Original work, no third-party content.`` Other lines that start with "- " are kept as notes on tools and fonts. |

And, of the set as a whole:

- At least 40 pictures after the ones left out, so that the first screen and the collections are full.
- Everything original. Names and brands inside the pictures are invented, and nothing presents them as real.
- The words in the pictures are English.
- Six or more pictures for each collection in `picks.ts`; the command says where there are fewer.
- Colors on every side. The command reads them; a color fewer than three pictures hold makes a poor answer when a person picks it.

The command stops, and changes nothing, when a record, a picture or a line is missing or a word holds an address or a path.

## What the command does

1. Leaves out what `picks.ts` says, and puts each loop it names in the place of the still picture of the same thing.
2. Makes three files of each picture in `apps/site/src/static/samples/`: `grid/`, 640 pixels wide, for a card on a Retina screen; `small/`, 320 wide, for the site's home page; and `full/` for the opened picture. That one is the set's own file when it is under 400 KB, and else drawn again to fit 2,400 by 1,800. A page in `long/` is taken as it is. A loop has the same three, made of its poster, and its own file in `play/`.
3. Has the Mac's own core read every picture, on a scratch library: its colors, its words, what it shows, how far apart each two look, and their order by that. Search, More Like This and the wall by likeness in the sample library then answer as they would in the app.
4. Writes `manifest.json` here, the record of all that. Never edit it.
5. Writes what the product reads (`scripts/samples.ts`): the library with its collections, boards and distances, the home page's choices, and the samples block of `brand/PROVENANCE.md`.
6. Builds the site and takes its stills and the README's pictures from the live demo. The home page asks the app's own core for every answer, count and name it shows. If the set no longer gives it enough (a color or a word that finds too little, a shelf that is gone, a board without its picture), the build stops and says which choice in `picks.ts` to look at.

## Arranging it

`picks.ts` holds every choice: what is left out, which loops are taken, the order, the collections, the Inbox, which pictures are screenshots of one app, who made what, the boards with their words, colors, arrows and captions, what the home page and the README show, and a few titles, tags and words that needed help. All of it goes by id, and none of it has to be changed for the command to work:

- A picture `picks.ts` does not name comes after the ones it does, each as unlike the last few as can be, and goes into the collections of its category.
- A name the set no longer has is passed over. A board left with fewer than three pictures goes.
- The command prints both, and a test fails while there is anything left to look at, so that a person has chosen.

The workbench's stories do not use this set. They have their own fixed pictures (`apps/workbench/museum`), so a new set changes none of their reference pictures.
