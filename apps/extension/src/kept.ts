// The one thing the extension keeps after Chrome closes: whether a saved page comes with a picture
// of what its tab shows. It is one key holding true or false, and this is the only file that may
// reach the storage it is in. src/build-check.ts knows the two calls below by how they are written,
// and fails the build on any other.

const READ_MS = 1000;

/**
 * On only when it says so. It is written as on when the extension is installed (below), so
 * a missing one is a lost one: Chrome answers a lost store as it does an empty one, and a person who
 * had turned pictures off must not get them back. (Of a store whose newest record alone is damaged
 * it gives the one before, and nothing here can tell.) What cannot be read is off, and
 * so is what does not come in a second: the page is saved without waiting for it.
 */
export async function addsPicture(): Promise<boolean> {
  let late: ReturnType<typeof setTimeout> | undefined;
  try {
    const kept = await Promise.race([
      chrome.storage.local.get("pagePicture"),
      new Promise<Record<string, unknown>>((done) => {
        late = setTimeout(done, READ_MS, {});
      }),
    ]);
    return kept["pagePicture"] === true;
  } catch {
    return false;
  } finally {
    clearTimeout(late);
  }
}

/**
 * What the choice begins with, once the extension is installed: on. One that is there stays, since
 * Chrome says "install" also of an extension that has kept its storage: one loaded from a folder,
 * at every start.
 */
export async function beginWithPictures(): Promise<void> {
  const kept = await chrome.storage.local.get("pagePicture");
  if (!("pagePicture" in kept)) await keepAddsPicture(true);
}

/** Rejects when it could not be kept. */
export async function keepAddsPicture(on: boolean): Promise<void> {
  await chrome.storage.local.set({ pagePicture: on === true });
}
