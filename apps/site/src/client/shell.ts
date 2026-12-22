// The site's own script, on every content page (budget: 5 KB gzipped). The pages work without it.
//
// - "Send This Page to Your Mac" opens the share sheet, or copies the address.
// - "Copy" beside a command line copies it.

function setupShare(button: HTMLButtonElement): void {
  const label = button.textContent;
  button.addEventListener("click", async () => {
    const url = location.href.split("#")[0] ?? location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: document.title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      button.textContent = "Link Copied";
      setTimeout(() => {
        button.textContent = label;
      }, 2400);
    } catch {
      // Dismissed share sheet, or no clipboard access: nothing to undo.
    }
  });
}

/** As long as the app's Connect panel reads "Copied" (COPIED_MS in @squurl/ui's ConnectAppPanel). */
const COPIED_MS = 2000;

/** "Copy" beside a command line: the install line on /download, the command line on /agents. */
function setupCopy(button: HTMLButtonElement): void {
  const label = button.textContent;
  // Once per press: not again while a copy is on its way or the button reads "Copied".
  let busy = false;
  button.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    try {
      await navigator.clipboard.writeText(button.dataset.copy ?? "");
      button.textContent = "Copied";
      setTimeout(() => {
        button.textContent = label;
        busy = false;
      }, COPIED_MS);
    } catch {
      // No clipboard access: the line stays on the page to select.
      busy = false;
    }
  });
}

for (const b of document.querySelectorAll<HTMLButtonElement>("[data-share]")) setupShare(b);
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-copy]")) setupCopy(b);
