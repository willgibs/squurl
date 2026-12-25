# A collection for another project

You have a large library. You ask one agent to gather everything that could help a new project into a collection, and later an agent working on that project reads the collection for ideas. You can keep shaping the collection as the project goes, and delete it when you are done. Every step below is checked end to end against the real `squurl mcp` with a library of 250 pictures (`native/Tests/SquurlLinkTests/AgentCollectionsBinaryTests.swift`).

## Connect each agent app

1. In Squurl, open Settings, then Agents, and turn on Allow agents.
2. Choose Connect an App, pick your agent app (Claude Desktop, Claude Code, Cursor or VS Code) and copy the text. The panel says where it goes: Claude Code takes a command you run once in Terminal; the others take a few lines added to their settings file. Squurl does not change other apps' settings itself.
3. The agent's first Squurl call shows a request in Squurl. Choose what it may do:
   - **The agent that builds the collection** needs Organize (it reads, makes the collection and files items into it). It does not need Add.
   - **The agent that reads the collection** needs only Read. With Read it can search, open records and look at pictures; anything else it tries is refused with "Squurl has not given this agent permission for that."

Squurl pairs an app by the name after `--client` in the copied text (`claude-code`, for example), and every window and project of that app shares that pairing and its permission. So when the builder and the reader run in the same agent app, the reader can do whatever the builder may. A reader with Read only needs a name of its own: its own Squurl entry in the other project, with another name after `--client`, such as `ring-site` (lowercase letters, digits and dashes). Squurl then asks about it separately, and you can pause or remove it on its own. Settings does not make that second entry for you.

## What to say

To the agent that builds it:

> Make a collection called "Smart ring site" of everything in my Squurl library that could help with building a website for a smart ring.

To the agent in the other project:

> Use the Squurl collection "Smart ring site" for ideas.

The first agent looks over the library with `view_sheet`, up to 50 items on one picture, each with a number, and finds more by words with `search_items`. It makes the collection with `edit_collection` and files items with `organize_items` (up to 500 per call). The second finds the collection by name with `list_collections`, sees it at a glance with `view_sheet` and that collection's id, and asks for its palette with `library_colors`. For the few whose details matter, both use `view_image`. Later you can say "add the dark dashboards too" or "take out the typography" to the first agent; the second sees the new set on its next search.

## Seeing and taking back

- Every change shows in Squurl as it happens.
- An agent app's changes form one session, which undoes in one step; a new session starts after 10 minutes without a change. Every window of the same app writes into the same session, so one undo takes back the changes of all of them. Undoing it takes the collection away and leaves every item in the library.
- Deleting the collection never deletes the items in it. Undoing the delete brings the collection back with the same items.

## What the agent can go by

- `view_sheet` shows how things look, many at once, so an agent can see what belongs together without a word for it. It takes the same conditions as `search_items`: a tag, a collection, a color, the Inbox. Headlines can be read on a sheet; the small text in an interface cannot.
- `search_items` reads words: an item's title, note, author, file name, source, address and tags, the words Squurl has read in the picture, and up to 12 plain labels for what the picture shows. It looks for the words given and does not understand a question, so an agent does better with several short searches than with one long sentence.
- A search you keep in Squurl ("Teal packaging, this year") can be named to an agent: `list_collections` lists yours, and `search_items` and `view_sheet` answer what one finds now. Only you make, change and delete them.
- `find_similar` goes by looks: it takes one item and returns the pictures most like it.
- Words miss what nobody wrote down. Tried on a library of 125 items, 118 of them the sample pictures: nine searches for the words that come to mind (ring, watch, jewelry, wearable, health, sleep, metal, product, dark) found 8 of the 30 items one agent chose from three sheets. A second agent, which had seen neither the pictures nor that choice, chose 28 from the same sheets, and 24 of them were the first one's. Before it looked it had read all 125 titles and chosen by them alone: that gave it 21 of its 28, and four it took out again once it saw them. The sample titles are good ones; a real library is full of names like “IMG_4021”, which say nothing. What the titles had hidden: a ring of glass that turns, in a film called “Loop 3”; the bright loops of “Forty thousand threads” and “Still Frequencies, festival banner”; three dark finishes side by side in “Soot, three inks”.
- Descriptions close much of that gap: see "Finding by what you remember" below.
- Searching by words and by looks improves once Squurl has read a picture, which happens on this Mac a little after it is saved.

## Finding by what you remember

You remember a picture by what is in it, and that stands in few titles and in no file name. An agent with Organize can write it down: a sentence or two for each picture, which Squurl's search reads and VoiceOver says.

> Describe my newest 1,000 pictures.

- The agent looks at a sheet of 50 (`view_sheet` with `description: "wanted"`), writes what each shows with `describe_pictures`, and goes on to the next, the newest first. Stopped halfway, it has done the most useful part, and whoever asks the same tomorrow gets the rest.
- About 15 minutes for 1,000 pictures. It uses your agent's allowance: a trial with 226 pictures took 109 to 155 seconds and about 50,000 to 70,000 tokens, most of them what such an agent carries anyway. A library of 8,000 is about two hours. With more than 200 to do, the agent is told to agree on a number with you first.
- What it brought in that trial, with 105 searches that an agent made up and judged, not people: 52 to 55 of the 75 searches for something that was there found a right picture, where titles, tags and what Squurl itself reads in a picture had 31. Of the 30 for something that was not there, 25 to 27 stayed empty. Of the first ten found, about three quarters were right, as before: it finds more, and does not judge better. One AI judged what another had described, and the two may see alike, so take these as a direction and not as a measure. With file names like “IMG_4021” in place of titles, and no tags, it went from 12 to about 50.
- Your words count more. A title, a tag, a note or the text in a picture always comes before a description, and a description you correct or remove is never written over.
- All of it shows as one line in Activity, with one Undo. Settings › Agents says how many pictures have a description and can remove what agents wrote.

## Pointing at the part that matters

An item is often saved for one part of it: the way a price is set, the light on a shoulder. In Squurl that part is a detail, a frame on the picture with a few words.

- An agent reads yours. `get_items` returns an item's details with their places and words, `search_items` finds an item by them and says which one matched, and `view_image` with a detail's `place` shows that part.
- An agent with Organize can point as well: "Go through the collection and mark what we could use, with a line why." It looks at a picture with `view_image`, tries a frame by passing its `place` to `view_image`, corrects it by what it sees, and keeps it with `edit_details`. A contact sheet does not do for this.
- Every detail says who made it, an agent leaves yours alone unless you ask, and what it changes can be undone like everything else.
- Agents misjudge places. In a very tall page or a dense screenshot ask for a second look; the image `view_image` returns shows a frame with what lies around it, and says when the preview is too small to judge by.

## The cost of looking

Measured on 250 generated pictures from 1600 to 2400 px on the long edge (smooth gradients and shapes; real photos are larger), with the real `squurl mcp`:

| How | Pictures per call | Calls for all 250 | What an agent receives |
|---|---|---|---|
| `view_sheet` | 50 | 5, in 1 second | five JPEGs of at most 1568 px on the long edge, 480 to 500 KB of base64 each, 2.5 MB in all, and a list of 5 KB with each |
| `view_image`, `thumbnail` | 8 | 32 | 250 JPEGs 256 px on the long edge: 8 to 13 KB of base64, 10 KB on average, 2.5 MB in all |
| `view_image`, `large` | 8 | 32, more while previews are still being made | 250 JPEGs 1536 px on the long edge: 68 to 126 KB of base64, 101 KB on average, 25 MB in all |
| `view_image`, `original` | 1 | 250 | the full pictures: 104 to 214 KB of base64, 152 KB on average, 38 MB in all |

A sheet weighs what its pictures weigh as thumbnails, and takes a sixth of the calls. It shows them side by side, each with its number, where 250 thumbnails come as 250 pictures; some models take no more than 100 pictures at once, and then thumbnails of a whole library do not fit. What a sheet loses is the small text in an interface: ask for `large` to read that.

A sheet of real pictures is heavier: 700 to 740 KB of base64 for 50 of the sample pictures. Squurl keeps every sheet under 1 MB before it is written as base64, and draws one at a time for each agent app.

Squurl sends at most 1,568 px on the long edge for a sheet, `thumbnail` and `large`, never enlarges a picture, and says so when one cannot be prepared: `unavailable`, with the reason in `view_image`. On a sheet such an item keeps its place and its number. Looking through all 250 in any of these ways but `original` stays well inside Squurl's limit of a burst of 120 calls, refilling at 10 a second: none of those calls was turned away. Looking at all 250 originals one per call runs into it: in twenty-five runs calls were turned away between 72 and 277 times and had to be made again (how often depends on how fast they come). A thumbnail is made a moment after a picture is saved, and a large preview after that, so a call just after saving can list pictures as `pending`; asking again shortly gets them.
