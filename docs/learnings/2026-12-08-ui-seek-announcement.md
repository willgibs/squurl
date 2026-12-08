The workbench clip is 4 s, so every Shift-arrow jump clamps and hides step errors: an interaction test can give the real element a stand-in `duration` and a settable `currentTime` via Object.defineProperty (see focus-video.spec.ts).
`seek()` in FocusPlayer returns the clamped second it went to; say that, never re-read `currentTime` after a seek.
