# A collection for another project

You have a large library. You ask one agent to gather everything that could help a new project into a collection, and later an agent working on that project reads the collection for ideas. You can keep shaping the collection as the project goes, and delete it when you're done. Every step below is checked end to end against the real `squurl mcp` with a library of 250 pictures (`native/Tests/SquurlLinkTests/AgentCollectionsBinaryTests.swift`).

## Pair each agent app

1. In Squurl, open Settings, then Agents, and turn agents on.
2. Add Squurl to the agent app's MCP servers: the command is the `squurl` helper inside `Squurl.app/Contents/Helpers/`, with the arguments `mcp --client <name>`, where the name is lowercase letters, digits and dashes, such as `claude-code` or `ring-site` (the exact entry for each app is in `docs/protocols/mcp.md`, "Writing the agent app's config").
3. The agent's first Squurl call shows a request in Squurl. Choose what it may do:
   - **The agent that builds the collection** needs Organize (it reads, makes the collection and files items into it). It does not need Add.
   - **The agent that reads the collection** needs only Read. Give the other project its own name with `--client`, so you pair it on its own and can pause or revoke it separately. With Read it can search, open records and look at pictures; anything else it tries is refused with "Squurl hasn't given this agent permission for that."

Two windows of the same agent app (the same `--client` name) share one pairing; both work at the same time, and their changes land in the same session, so one undo takes back both.

## What to say

To the agent that builds it:

> Make a collection called "Smart ring site" of everything in my Squurl library that could help with building a website for a smart ring.

To the agent in the other project:

> Use the Squurl collection "Smart ring site" for ideas.

The first agent pages through the library with `search_items`, makes the collection with `edit_collection` and files items with `organize_items` (up to 500 per call). The second finds the collection by name with `list_collections`, then pages through `search_items` with that collection's id. Later you can say "add the dark dashboards too" or "take out the typography" to the first agent; the second sees the new set on its next search.

## Seeing and taking back

- Every change shows in Squurl as it happens.
- An agent's changes form one session, which undoes in one step. Undoing it takes the collection away and leaves every item in the library.
- Deleting the collection never deletes the items in it. Undoing the delete brings the collection back with the same items.

## What doesn't work yet

- Search reads an item's title, note, author, file name, source, address and tag names. It does not read what is in a picture: an agent finds a ring photo only by those words, not by what it shows. Text inside pictures becomes searchable later.
- **Agents can't look at thumbnails yet.** Squurl stores its thumbnails (256 px) and large previews (1536 px) as HEIC, which agents can't be sent, so `view_image` at `thumbnail` or `large` returns no picture and lists each one as unavailable. At `original` it works, one picture per call.

## The cost of looking

Measured on 250 generated pictures from 1600 to 2400 px on the long edge (smooth gradients and shapes; real photos are larger):

| Size | Pictures per call | Calls for all 250 | What an agent receives per picture |
|---|---|---|---|
| `thumbnail` | 8 | 32 | nothing today (the stored HEIC file is 256 px, 3 KB on average) |
| `large` | 8 | 32, more while previews are still being made | nothing today (the stored HEIC file is 1536 px, 31 KB on average) |
| `original` | 1 | 250 | the full picture: 104 to 214 KB of base64, 152 KB on average, 38 MB in all |

Looking at all 250 originals one per call runs into Squurl's limit of a burst of 120 calls, refilling at 10 a second: 84 calls were turned away and had to wait. A thumbnail is made a moment after a picture is saved, and a large preview after that, so a call just after saving can list pictures as `pending`; asking again shortly gets them.
