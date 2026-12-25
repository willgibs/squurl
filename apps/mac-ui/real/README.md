# Walks on the real core

`just real` takes a few walks that a person takes, on the page the app is built with, in a headless browser, and on the real core. `just real details` takes those whose name or file has that word. It needs no app, only the page and the debug `squurl`, which it builds.

The stories and the browser tests run on a mock core, made of the same types as the page, so what the two agree on wrongly passes there. `just smoke` runs the whole app and can press little. Between them stand these. What only the mock can show, every state and awkward data, belongs in a story: few walks, and solid ones.

## What is real here

- The page: `apps/mac-ui/dist` as it is built, under the app's own content policy, with the app's own bridge script. Both are read out of the Swift that ships them.
- The service: `squurl rpc --stdio --service`, the app-level service the app runs, over a new library in a scratch folder. Fetching is a stand-in (`--fake-fetch`), so nothing goes to the network.
- An agent: `squurl mcp`, as an agent app starts it.

`shell.ts` stands in for the Mac app around the page. It passes requests and events on, answers a few `shell.` commands and serves the library's pictures from 127.0.0.1, since a browser has no `squurl-media:`. A page of a PDF, drags out, Quick Look and the menu bar are the app's own and are not there: `just smoke`.

## A new walk

```ts
import { shows } from "./look.ts";
import { expect, test } from "./rig.ts";
import { ours } from "./shell.ts";

test("what a person does, and what comes of it", async ({ squurl }) => {
  const { page, core, shell } = squurl; // open on an empty library
  shell.given.files = ["/a/picture.png"]; // what the system's panel would answer
  await ours(page, "button", "add").click();
  await shows(squurl, 1); // the window and the core, both
});
```

- Ask both: what is seen, and what `core` has stored. `shows` compares the open view with the core's own answer.
- Find things by their role and by what the person gave them. A label of ours comes from `WORDS` in `shell.ts`, so that a renamed one is one line.
- Wait for a state, never for a time.
- `await squurl.quit()` and `await squurl.open()` are the next start, on the same library; take `squurl.page` anew after it.
- An uncaught error in the page fails the walk at its end, however well the rest went. Where the browser refused a number, the error says which call it was, on what and with what (`refusals.ts`). Where a ResizeObserver's loop did not come to its end, the page says beside it whose sizes were left and who was told in that frame (`sizes.ts`).
- A command of the shell's that nothing answers here is refused and fails the walk at its end. Answer it in `shell.ts` as `BRIDGE.md` has it.
- At its end each walk also fails on an error in the page, on something the content policy stopped, and on a process or a folder left behind.

## Does it see?

`SQUURL_REAL_SPOIL=<name> just real` changes what the core sends on its way to the page (`spoil.ts`) and has to end red:

| name | what is wrong | red |
|---|---|---|
| `renamed` | a note's words and a link's address under other names | the first start, the agent |
| `one-short` | the last save missing from every list | all |
| `empty-previews` | previews with nothing in them | the first start, bringing in |

It runs in WebKit, and in Chromium while a display of the Mac sleeps; it says which. `SQUURL_REAL_ENGINE=chromium` names one.
