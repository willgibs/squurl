// The walks on the real core (real/) open the built page without the Mac app. What stands in for it
// there answers what the page asks by itself and refuses the rest, and a walk that met a refusal is
// red. So a command the page has learned to ask needs a line there: this says so at once.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const names = (text: string, name: RegExp) => [...text.matchAll(name)].map((m) => m[1] ?? "");

/**
 * What the page asks or hears only when a person does something no walk does, or in the panel over
 * other apps.
 */
const NOT_BY_ITSELF = `
  acknowledgeUpdated anyAppClose anyAppCopied anyAppDrawn anyAppHeight anyAppOpened anyAppReady
  anyAppShortcut anyAppShow anyAppTakesKeys beginFileDrag boardMovieDrawn boardPDFDrawn checkForUpdates chooseFolder
  chooseLibrary copyBoardPicture copyKeptPicture copyLifted copyPicture copyText dismissUpdateNote
  dragBoardPicture dragCollectionFile dragKeptPicture dragLifted filesOpened giveKeptPicture keepInSight
  libraryCopies libraryFailure libraryGiven
  libraryMendedTold licenses menuCommand openExternal openFile openLibraryCopy
  pauseAnyAppShortcut quickLook readyBoardMovie readyBoardPDF readyBoardPicture readyCollectionFile readyLifted relaunch
  restartToUpdate reveal revealApp revealFolder revealLibrary sampleColor saveBoardMovie saveBoardPDF
  saveBoardPicture saveCollectionFile saveKeptPicture setAnyAppShortcut setAutomaticUpdateChecks
  settings share shareCollectionFile shareKeptPicture showItem stopBoardMovie stopBoardPDF updateChanged
`;

it("answers each command that the page asks by itself", () => {
  const files = readdirSync(new URL(".", import.meta.url), { recursive: true, encoding: "utf8" });
  const page = files
    .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
    .flatMap((file) => names(read(file), /"shell\.(\w+)"/g));
  const answered = names(read("../real/shell.ts"), /case "shell\.(\w+)"/g);
  const left = new Set(page.filter((name) => !answered.includes(name)));
  // One that is new here goes into real/shell.ts, with what the app says, if the page asks it as it
  // starts or while nobody does anything; else into the list above.
  expect([...left].sort()).toEqual(NOT_BY_ITSELF.trim().split(/\s+/).sort());
});
