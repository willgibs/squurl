# Review of lane AD2 (the activity feed complete)

- `changeWords` falls back to "Changed your library"; a read must never take that fallback, so a read without the core's sentence has no words.
- A shared empty state (`Empty` in ActivityFeed.tsx) serves both the column and the Activity page: a sentence the board draws in one of them must be passed only there.
- Both cores list history by id, not by `at`: a store test that feeds a hand-made `history.list` (a stub `CoreClient`) pins the order without a mock library.
