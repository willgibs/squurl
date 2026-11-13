# Design principles

The standing brief for every interface decision. Set by Will at Checkpoint 1 (2026-11-13), when he chose direction C over the two 1-bit directions.

## In Will's words

> I think I actually prefer C's direction, where everything seems pretty polished and seamless and allows all of the content items/visuals to take the stage, rather than trying to fight for attention as the interface. With so much going on across the included content in the app, the interface should be supplementary with feature-rich minimalism rather than trying to instill its own opinionated branding into the experience. However, we still want that somewhat sophisticated and polished refinement, so we can showcase this as a beautiful portfolio project, not just a plain, basic frame around content. While C is directionally correct, there is still tons of room to improve.

## The principles

1. **Content takes the stage.** Saved items are the colour and the personality on screen. The interface never competes with them.
2. **Feature-rich minimalism.** Everything is there, and little of it is visible at rest. Controls appear where and when they are needed.
3. **Polished, not plain.** Sophistication comes from material, spacing, type and motion. It does not come from decoration or from branding inside the experience.

## How the orchestrator reads them (to be confirmed from round 2 mockups)

These are interpretations, not Will's decisions. Each is shown in the round 2 boards for him to accept or overrule.

- **Neutral grounds.** Chrome has no colour cast, so references read true.
- **One accent, as state only.** It marks focus, selection and an active agent. Buttons are neutral.
- **Edge-to-edge content** under floating translucent controls.
- **Captions and actions on demand** (hover, selection, focus), never at rest.
- **The system font**, with tabular figures. No pixel numerals in the interface.
- **Brand as a light touch.** The pixel acorn is the one signature: app icon, menu bar, agent indicator, one first-run moment. No dither textures in the chrome.
- **Plain names in the interface:** Library, Collections, Boards, Inbox, Rediscover. Themed names are not used unless Will asks for them.

## What this replaces

Section 6 of `docs/plan.md` describes the earlier working assumption (direction A, with dithered fades, dither-in loading, a dither theme switch and pixel numerals). Those motifs are no longer part of the interface. The token architecture in that section still stands: three layers, switched on the root, and components never branch on direction.

## Where the mockups live

The Claude Design canvas "Squurl brand directions". Round 1 holds directions A, B and C. Round 2 refines C.
