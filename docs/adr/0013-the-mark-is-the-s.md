# 0013. The mark is the S, and it is never a control's icon

Status: accepted (2026-12-18). Replaces the mark in 0006 (the pixel acorn); the rest of 0006 stands.

## Context

The pixel acorn came from the first brief's "digital, pixelated" feel. Direction C (0006) dropped that feel everywhere but the mark. The acorn then became the interface's icon for agents as well, so one pixel drawing sat among line icons in the toolbar, in Settings and on tags.

Will made a brand kit (`brand/kit/`): an S that is also a squirrel's tail. He calls it more solid and less opinionated than the first direction. He did not like the acorn as a functional icon, and wants the halftone version kept to the Mac app icon.

## Decision

- The mark is the solid S. The kit's files are the masters, and `just icons` makes every icon from them.
- The halftone cut is the Mac app icon's finish. Every other use of the mark is solid.
- The mark is for brand moments: the app icon, About, the empty library's start, the extension, the site.
- Agents have an icon from the interface's own set (Lucide `bot`), in the color of its neighbors, and Ember while an agent works.
- The site's header and footer show the wordmark alone: beside the wordmark's own "s", the S reads "Ssquurl".

## Consequences

- The acorn's color tokens (`--sq-agent-idle-nut`, `--sq-agent-idle-cap`) are gone, and so is every "acorn" name in the code.
- The app icon is one layered drawing for every size. The finest dots hold their shape at 16 px, so it needs no separate small version.
- Hanken Grotesk is in the kit for the web design, which is on hold. The interface keeps the system font.
