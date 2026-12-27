# 0018: A library opens, and is then looked through

Once a day and after a crash Squurl reads the whole database to see that it is whole (`LibraryStore.check`). That was done before the window had anything to show. It takes longer with every item: about three seconds for 100,000, on a fast Mac.

## Decision

- **On an ordinary day the library opens first**, and the whole look comes right after, on a connection of its own, behind everything else. It gives way to a person at work, for a minute at most, and to nobody once the last one is two days old, so that somebody who opens Squurl for half a minute at a time has one too.
- **What takes a moment is still done before.** The look has a quarter of a second for itself. A library of a few thousand items is looked through then, before anything reads it. In any other, what tells most is looked at, in milliseconds however large the library: the small tables nothing works without, and the first and last row of every table. That finds most files that were cut short, which SQLite does not see while its log holds the first page. When something is wrong there, the whole look comes before the opening and says what.
- **After a run that did not end as it should, the look comes before the opening**, however long it takes. Damage is likeliest then, a note typed before it is found has no file to be found again, and a value that cannot be read would end Squurl at every start. Nobody minds three seconds after a crash, when the window says that the library is opening. That there is no mark of a clean close (`squurl.closed`) is all this goes by.
- **Before a change of the database's form it is never put off** either, since that writes to every part of a damaged one.
- **Until it has passed nothing is copied or taken away by itself:** no daily copy, no older copy let go, nothing deleted after its thirty days. A copy of a damaged library must not push out a good one.
- **Nor is anything brought in by itself.** What the browser extension queued, and what lies in a watched folder, goes from there once the library has it. In a library that is then found damaged it would be lost to the copy that takes its place, so it waits where it is.
- **A person's changes go through at once.** Those of agents and the command line wait for it, ten seconds at most, and are then refused as busy. They can read meanwhile.
- **When it finds damage** what is being typed is saved, the library closes, and the same window offers the copies, as it does for a library that did not open. A mark beside the database, `squurl.damaged`, has the next opening look first. So has a command that fails at a damaged part no look sees: an index that does not name a row. That opening makes every index again.
- **A search index that disagrees with the library is no damage.** It is made from the library, and is made again behind the opening. Where a part of it cannot be read nothing can be added, and mending needs a closed database: the library closes and opens again at once, with what is being typed saved. So it is where an index or a trigger is gone: what the database is made of does not change while it is open.

## What it costs

What is saved in the seconds before damage is found goes into a database that is then set aside. The page says how many items came in since the copy it offers and where their files are, and the damaged database is kept.
