# Words

How Squurl writes: the app, its menus and alerts, the command line, what agents read, the extension and the site. `scripts/words.test.ts` holds what a machine can check.

## The voice

1. Say what happened, or what the thing is, in the fewest plain words, subject first.
2. Squurl is a tool, not a company talking. No "we", "our", "please", "sorry", "oops", "successfully", "simply" or exclamation marks. "You" and "your" only where the sentence is unclear without them.
3. When something failed: what failed, then what the person can do. Never a code alone, never blame.
4. No contractions in a sentence. "Don’t Allow" stays: it is the Mac's own button.
5. Title case for menu items, commands, buttons (and the tooltips and spoken names that repeat them), and the names of windows, pages and dialogs. "…" after a command that asks for more before it acts.
6. Sentence case for everything else: section and field labels, switches, links, the site's headings, and a dialog's title that is a question ("Delete 3 items forever?").
7. A sentence ends with a full stop, and so does a toast (the toast adds it: "Moved 3 items to Trash."). A label, a button, a title, a tooltip and a row of Activity do not.
8. American English. Curly quotes and apostrophes, the real "…", an en dash in a range, digits for numbers, "1 picture" and "2 pictures", never "(s)". A path through menus uses "›".
9. Time in a sentence: "just now", "1 minute ago", "5 minutes ago", "yesterday". Where it is tight: "now", "5 min ago".
10. A sentence never promises what the app does not do.
11. Words an agent reads are exact before they are short: what it does, what it returns, what it refuses.

## The glossary

| Word | What it is | Not |
|---|---|---|
| item | One thing in the library, of any kind | a save (as a noun), entry, record |
| save | The verb: how an item gets in | |
| image | A kind of item, beside video, link, post, note and file | |
| picture | What an item shows, and what a person adds | |
| Get Picture | The command that has Squurl visit a link's page once, for the picture it offers | fetch, preview, thumbnail |
| detail | A part of a picture somebody pointed at, with a few words or none | annotation, mark, region, crop |
| maker | Who made what an item shows: as its file or its page says, or as you wrote it; "by Lena Orsund", "No maker" | author, artist, creator, credit |
| description | What a picture shows, in a sentence or two, by an agent or by you. Never a title, and never said to be one: VoiceOver hears "Picture: …" | caption, alt text, summary, AI description |
| library | Everything kept in one place, on this Mac or on a disk | |
| disk | Where the library can be, by the name Finder gives it | drive, volume |
| See Everything | All of a view in the window at once: by Color, by Likeness or by Time | wall, map, overview, timeline (the code's word is wall) |
| Likeness | The order in which pictures that look alike lie near each other | similarity, semantic, clusters, AI |
| Play | What the grid shows, one thing after another over the whole window, by itself: a collection, a search, the library. Its paces are Slow, Calm and Brisk; it is ended by Stop Playing | slideshow, slide, present (a board is presented) |
| Keep as Picture | Everything, as it stands there, as one picture to save, copy, share or drag out | export, screenshot, poster |
| Compare | Two to four pictures looked at together: Side by Side, or two of them as an Overlay with an edge between them. One is “Removed from the comparison”, which changes nothing in the library | diff, A/B, slider, onion skin |
| Inbox | Items in no collection | unsorted (except as a scope's value) |
| collection | A named group; one can hold others | folder, board |
| Save New Items Here | On a collection: what is saved without saying where goes there until told otherwise. "New items go to Trade Show" says it, and its end is Stop | default, target, destination, current or active collection |
| board | A canvas where items, words and colors are arranged | canvas, moodboard, space |
| thing | What stands on a board: an item, words, a color, an arrow or a frame | object, element; node is the API's word |
| frame | On a board, a named area. In a video, one of its pictures: "Frame 31 of 48", "Keep Frame" | artboard, section; still (a video's picture on its card, never said) |
| stretch | The part of a video that goes round, between two ends | loop, range, selection, in and out points |
| Lift; Put Back | Takes a thing out of its picture, so that it stands by itself, without its background; and gives it the picture around it again | cut out, remove background, isolate, subject, mask, sticker |
| pick | What somebody chose while a board is presented; "Picked", "3 picks" | mark, favorite, selection, vote |
| Tidy Up | Lays things out in even rows, columns or a grid | arrange, as a command; clean up |
| Sort Into Collections | Going through the Inbox one item at a time, or a run of screenshots at once | sort, alone: beside the grid that is an order |
| run | Screenshots of one app taken one soon after another: one stack in the Inbox. The window never says the word, it says what is there: "9 screenshots of Harbor" | group, burst, session, series |
| Take Apart | Lays a run's screenshots out singly, until the person leaves the Inbox | ungroup, unstack, expand |
| One by One | Goes through a run in Sort one screenshot at a time | |
| kept search | A search somebody gave a name to come back to; it finds anew each time. In the window simply a search: "Keep This Search", "Delete Search", under "Searches" | smart folder, smart collection, saved search |
| tag | A word on an item | label (labels are what analysis saw) |
| Hidden; Hide, Unhide | Out of sight, still in the library: an item, or a collection with what only it holds. The words promise no more than that | show, for putting back; private, locked, secret, protected |
| the Trash | Deleted after 30 days. No article in a command or its report: "Move to Trash", "Moved 3 items to Trash" | trash |
| forever | A deletion nothing brings back | for good, permanently |
| agent | The AI that acts | |
| app | The program an agent works in; it is paired | client, connected app |
| Read, Add, Organize | What an app may do | permission names of any other kind |
| address | Where a link points | URL (except in a field's name) |
| watched folder | A folder Squurl adds from | |
| shortcut | The iPhone's; lower case, like any other | the Shortcut |
| Activity | The list of what agents did, and of the folders that were brought in | log, history |
| Settings › Agents | A place in Settings | Settings → Agents |

## Choices already made

- A library that does not open, for any reason: "The library could not be opened".
- A library whose disk is not connected is no failure: "Your library is on T7". One that is gone from a disk that is there: "Your library is not where it was". "Your", since whoever reads this is afraid for it. For the browser both are "The library is away".
- "Your library" is the one Squurl opens by itself. One that a person opens, from Settings or by Choose Library…, is called by its name, since they would take "your library" for the one that is open or missing: "Part of “Main” is damaged".
- A failed action: "Could not save the note", then ": " and the reason when there is one.
- Copy, Share… and Show in Finder take at most 500 items, and say so when more are selected.
- Keep in Sight takes five in all. With more it opens none and says how many are in sight already.
