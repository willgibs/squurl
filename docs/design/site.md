# The site's design

squurl.com is one long page and a few short ones. The page says little and shows the app: running in the first screen, everything in it at once in the second, and in parts below them. The pictures people save carry the color, as in the app, and everything the site adds stays quiet. The values are in `apps/site/src/client/base.css` (every page), `home.css` and `pages.css`; the code cites these sections by number ("site.md §1").

## 1. One frame

- Everything lines up with one frame, 1,260 px wide, on a warm white ground: the bar, every panel, every line and the footer. In a narrower window the frame keeps a margin of 60 px, 48 below 1,200, 32 below 960 and 20 on a phone.
- A section is a hairline, a heading and one wide panel. The space above and below the line is the same all the way down (92 px, 64 on a phone), so the page has one beat.
- One thing leaves the frame: the wall, which is as wide as the window and runs past it at both sides and the foot (§5). There is no second one.
- Things side by side share the frame in halves, thirds or quarters with 16 or 24 px between them. Nothing sits at a width of its own.
- The bar is part of the page. Once the first screen has gone, a small one follows with the name and the one button.

## 2. Type

The system font, as in the app. A page has one headline, 54/60; section headings are 34/40, the short pages' titles 38/44, small headings 18/24, text 15/22. On a phone the headline is 38/42, headings are 28/34 and text is 16/24. Text is gray under a heading in ink, and no line of it holds more than about 75 letters. No heading leaves one word alone on its last line.

## 3. Grounds

- The app's own window lies on the page itself, larger than anything beside it and with nothing behind it but its shadow. It stands across the edge of the dark room, so that the first screen leads into the second.
- The dark room is the page after dark, by day too: `--night`, from side to side. Only the wall is in it, with one line over it.
- Each panel lies on a ground: satin, sand, layered paper. They are cut from our own sample pictures, softened until they are light and direction and nothing to look at.
- A ground belongs to what is on it. Behind the search it takes on the color that was looked for, or the color of what was found.
- What lies on a ground is a pane of the app's own glass, or a sheet with a thin edge. Shadows fall one way and are long and soft.
- The short pages have no grounds. Their plates are one shade off the page.

## 4. Controls

One ink button, Download for Mac. On a phone, and on any touch screen, it is Send This Page to Your Mac, because the download is of no use there. Until there is a release nothing offers one: Try It Here is the ink button, a quiet link beside it says Not out yet, and Download in the bar is a word like the others. With a release the page turns back by itself. Everything else is quiet: links have no underline in the bar and the footer and darken on hover. A control that needs the script is not there without it. The keyboard's focus ring is Ember, and it is always seen.

## 5. The app on the page

- **The window in the first screen is the app itself**, on a sample library, in a frame of its own. The page first shows a still of its first frame at the same size, so nothing moves when the app takes its place.
- The app takes no key, click or scroll until a person clicks into it or presses Try It Here. It gives them back on Escape with nothing open, or when the pointer leaves.
- Try It Here grows the window, on the spring by which the app opens a picture, until the app is all there is. Escape with nothing open, Back to Page or the three window buttons put it back in its place, and the page is where it was left. Clicked into where it stands, the window stays there.
- **A folder of the visitor's own** is dropped anywhere on the page, or chosen from the line under the window. The window grows, a line of the pictures' own colors gets longer as they are read, and all of them stand at once in their true colors. They are read in the tab and sent nowhere. It takes 300, the newest, and says so. Keep as Picture and the sample library are a press away.
- **The wall** is See Everything, laid out and drawn by the app's own code (`@squurl/app/wall`) over the sample library, with the app's own switch between Color, Likeness and Time. What it does in the app it does here; only its room is the page's. Pages taller than twice their width show their upper part.
- A phone gets a still of the wall made for its size. So does a browser without WebGL or a script, in the wide one. `node scripts/stills.ts wall` makes both.
- It is never narrower than the app allows (800 px). In less room it is shown smaller. A phone gets a still made for its size and never loads the app.
- The page draws a Mac's three window buttons over the app's corner, and the app leaves them their room there. `/demo` by itself has none and keeps no room for them. The page sends no phone to it, but it is whole on one: everything can be reached at 320 px.
- **The parts in the panels are drawn by the app's own components** while the site is built, with its own rules and words, over the sample library: the search, the colors, More Like This, Sort, the boards with their captions, the pairing request, Activity. The page never repeats their words or copies their look, so a change in the app reaches the page with the next build. Names, counts and answers come from asking the app's own core.
- The page draws the rest: the sheet of answers beside the search, Chrome's menu, the small shelf and board, the pointers. None of it says anything the app would not.
- When a new sample set no longer fits what the page shows, the build stops and says which choice in `brand/samples/picks.ts` to look at.

## 6. Movement

- One thing moves at a time: the panel nearest the middle of the window, while enough of it is in view. The others wait, and nothing plays out of sight.
- A movement shows how the app works, with a person's hand: a picture is saved, filed, shelved and placed. It uses the app's own springs and timing, plays a few times and comes to rest on the finished state.
- The film in the first window plays once: the grid, everything at once, “green”, one of the greens from near and back, and everything by likeness, where it rests.
- The wall waits as one line of color, a sliver for each picture. Looked at, the line comes apart into the wall, the pictures come over their colors, and it goes on to Likeness once. A press on its switch ends that.
- While the window is grown, nothing on the page behind it moves.
- A press takes a panel over for good.
- With Reduce Motion nothing moves by itself. The wall and every panel stand finished, and every control still answers.

## 7. Day and night

Every page follows the visitor's setting; there is no switch. The night is drawn and not inverted: each ground is the same place after dark, the stills are the app's own dark appearance, and a dark window gets a thin light line so that it does not sink into its ground. By day the small bar is a dark one while it is over the dark room.

## 8. What always holds

- The page reads whole without a script: every word, every part, every picture in its place.
- It loads nothing from elsewhere, sets no cookie, and has no inline style or script. The parts' own inline styles become classes in the build, and only the app's rules that a page uses are kept.
- First-paint CSS stays under 20 KB, the script every page has under 5 KB, both gzipped. The home page has a script of its own, fetched after the page can be read; the wall and the live app come by themselves after that, and never on a phone. Pictures come at the sizes they are shown at.
- The first screen paints within the budget in [`docs/performance.md`](../performance.md), and nothing shifts.
- Everything is reached with the keyboard, in the order it is read. The pictures in the panels are silent to a screen reader, since the words beside them say what they show; what the search finds is told.
- Nothing a finger has to hit is under 28 px high.

## 9. Words

[`words.md`](words.md) covers them. They live in `apps/site/src/content`. The site says only what the app does. While there is no release it says so once in the first screen and once at the end.

## 10. Never

- A picture made to look like the app.
- A shift when the app replaces the still.
- Two things moving at once, or anything that has to be waited for.
- A second image that wants to be the one people remember. The wall is that; what repeats it or competes with it goes.
- Ember for anything but state, as in the app: focus, a selection, a switch that is on.
