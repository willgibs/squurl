# Capture by hand, review (2026-12-13)
- `inbox.arrived`'s `count` and `inbox.folders`' `added` both count a file already in the library (both cores move `added` by `count`), so a kept count moved by `count` stays equal to `added`.
- Base UI's `toasts.add` with an id already showing updates it in place and restarts its timer; its Action button does not close the toast, so a one-shot action closes it itself.
- A collection's name reaches drop labels already shortened with "…" by `displayName`; `scrollWidth` is no proof of a CSS ellipsis there.
- A promised file's name is the source app's: check what `receivePromisedFiles` hands back lies inside the destination folder (symlinks resolved).
