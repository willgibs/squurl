# 0006. Brand direction C: the interface recedes behind the content

Status: accepted (2026-11-13). Replaces the working assumption in docs/plan.md section 3 (direction A) and the motif list in section 6.

## Context

Three brand directions were mocked up on a Claude Design canvas: A "Paper + Phosphor" and B "Pure 1-bit", both built on ordered dithering and pixel details, and C "Glass + grid", close to macOS 26. The orchestrator recommended A. Will reviewed the boards and chose C.

His reason: a library of design references already has a lot going on, so the interface should be supplementary, with feature-rich minimalism, rather than bringing its own opinionated branding into the experience. It must still be refined enough to stand as a portfolio piece. He called C "directionally correct" with "tons of room to improve".

## Decision

Direction C is the basis for the interface. The principles in `docs/design/principles.md` are the standing brief. A second round of mockups refines C before any visual values are frozen.

## Consequences

- The dither motifs (dithered fades, dither-in loading, the dither theme switch, pixel numerals) leave the interface. Images load with a blur-up; the theme switch is a plain crossfade.
- The dither kit spike is kept as research, at the tag `spikes-archive` (`spikes/dither/` and `docs/spikes/dither.md`). It may still serve brand moments outside the interface, such as the app icon or the site.
- The pixel acorn stays as the mark. (Replaced by 0013: the mark is the S.)
- Interface names default to plain words (Library, Collections, Boards, Inbox, Rediscover). API and code identifiers were always plain, so the API contract is not affected.
- Token architecture is unchanged: direction and scheme are switched on the root, and components never branch on direction.
- Translucent materials over a scrolling grid cost more to render than flat surfaces, so the frame-rate budget must be re-checked in the real shell once the toolbar exists.
