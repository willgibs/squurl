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

The first agent pages through the library with `search_items`, makes the collection with `edit_collection` and files items with `organize_items` (up to 500 per call). The second finds the collection by name with `list_collections`, then pages through `search_items` with that collection's id. Later you can say "add the dark dashboards too" or "take out the typography" to the first agent; the second sees the new set on its next search.

## Seeing and taking back

- Every change shows in Squurl as it happens.
- An agent app's changes form one session, which undoes in one step; a new session starts after 10 minutes without a change. Every window of the same app writes into the same session, so one undo takes back the changes of all of them. Undoing it takes the collection away and leaves every item in the library.
- Deleting the collection never deletes the items in it. Undoing the delete brings the collection back with the same items.

## What the agent can go by

- `search_items` reads words: an item's title, note, author, file name, source, address and tags, the words Squurl has read in the picture, and up to 12 plain labels for what the picture shows. It looks for the words given and does not understand a description, so an agent does better with several short searches than with one long sentence.
- `find_similar` goes by looks: it takes one item and returns the pictures most like it.
- Both improve once Squurl has read a picture, which happens on this Mac a little after it is saved.

## The cost of looking

Measured on 250 generated pictures from 1600 to 2400 px on the long edge (smooth gradients and shapes; real photos are larger):

| Size | Pictures per call | Calls for all 250 | What an agent receives per picture |
|---|---|---|---|
| `thumbnail` | 8 | 32 | a JPEG 256 px on the long edge: 8 to 13 KB of base64, 10 KB on average, 2.5 MB in all |
| `large` | 8 | 32, more while previews are still being made | a JPEG 1536 px on the long edge: 68 to 126 KB of base64, 101 KB on average, 25 MB in all |
| `original` | 1 | 250 | the full picture: 104 to 214 KB of base64, 152 KB on average, 38 MB in all |

Squurl sends at most 1,568 px on the long edge for `thumbnail` and `large`, never enlarges a picture, and sends a picture that cannot be prepared as `unavailable` with the reason. Looking through all 250 at `thumbnail` or `large` stays well inside Squurl's limit of a burst of 120 calls, refilling at 10 a second: none of the 32 calls was turned away. Looking at all 250 originals one per call runs into it: in twenty-three runs between 72 and 121 of the 250 calls were turned away and had to wait (how many depends on how fast the calls come). For choosing, `thumbnail` is enough; ask for `large` to look closer. A thumbnail is made a moment after a picture is saved, and a large preview after that, so a call just after saving can list pictures as `pending`; asking again shortly gets them.
