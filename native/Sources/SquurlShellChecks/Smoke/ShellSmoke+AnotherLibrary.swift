import AppKit
import SquurlModels
import SquurlService
import SquurlShell
import SquurlStore

extension ShellSmoke {
    /// How long the page may take to ask, to go on with the other library, and to come back.
    nonisolated static let anotherSeconds = 4 * onePictureSeconds

    /// A second library beside the first, given to the app as a double click in Finder gives it: the
    /// question stands and nothing is changed; opened, the window goes on with it and what was in the
    /// first is not there; and Settings' way back leads to the first, whole.
    static func checkAnotherLibrary(
        _ host: ShellHost, _ library: AppLibrary
    ) async -> [(name: String, ok: Bool, detail: String)] {
        begin("another library is opened")
        var checks: [(name: String, ok: Bool, detail: String)] = []
        guard let first = library.now else { return [("another library", false, "none is open")] }
        let url = first.url.deletingLastPathComponent().appending(
            path: "Second.squurllibrary", directoryHint: .isDirectory)
        do {
            let made = try LibraryStore.create(at: url, name: "Second")
            _ = try await made.createCollection(
                named: "Only in the second", parent: nil, color: nil)
            try await made.close()
        } catch { return [("a second library is made", false, "\(error)")] }
        func ask(_ script: String) async -> [String: Any] {
            (try? await evaluate(
                in: host, anotherTools + script, ["ceiling": onePictureSeconds * 1000])) ?? [:]
        }
        func said(_ out: [String: Any]) -> String {
            out.map { "\($0.key) \($0.value)" }.sorted().joined(separator: ", ")
        }
        let before = await ask("return JSON.stringify({ items: await count() });")["items"] as? Int

        let app = NSApplication.shared
        app.delegate?.application?(app, open: [url])
        let asked = await ask(
            #"""
            const out = {};
            out.asked = await until(() => question());
            out.words = question()?.innerText.replace(/\s+/g, " ").slice(0, 300);
            out.at = await path();
            return JSON.stringify(out);
            """#)
        checks.append(
            (
                "a library given by Finder is asked about, and nothing is opened by that",
                asked["asked"] as? Bool == true
                    && (asked["at"] as? String)?.hasSuffix("/Second.squurllibrary") == false
                    && (asked["words"] as? String)?.contains("last changed today") == true
                    && library.now === first, said(asked)
            ))

        let opened = await ask(
            #"""
            const out = {};
            [...(question()?.querySelectorAll("button") ?? [])]
              .find((b) => b.textContent.trim() === "Open")?.click();
            await until(async () => (await path())?.endsWith("/Second.squurllibrary"));
            out.at = await path();
            out.collection = await until(() => document.body.innerText.includes("Only in the second"));
            out.items = await count();
            out.question = !!question();
            out.earlier = (await ask("place.get")).result?.earlier?.length ?? 0;
            return JSON.stringify(out);
            """#)
        checks.append(
            (
                "it opens in the same window, and the one before is let go and remembered",
                opened["collection"] as? Bool == true && opened["items"] as? Int == 0
                    && opened["question"] as? Bool == false && opened["earlier"] as? Int == 1
                    && library.now?.url.lastPathComponent == "Second.squurllibrary"
                    && LibraryStore.lastChanged(libraryAt: first.url) != nil, said(opened)
            ))

        let back = await ask(
            #"""
            const out = {};
            const [one] = (await ask("place.get")).result?.earlier ?? [];
            const answer = await ask("place.openEarlier", { id: one?.id ?? "" });
            out.answer = answer.status + (answer.error?.message ?? "");
            out.page = await until(() => !!document.querySelector(".sq-grid [data-idx]"));
            out.items = await count();
            out.at = await path();
            const [second] = (await ask("place.get")).result?.earlier ?? [];
            await ask("place.forgetEarlier", { id: second?.id ?? "" });
            return JSON.stringify(out);
            """#)
        checks.append(
            (
                "the way back leads to the first, with everything in it",
                back["page"] as? Bool == true && before != nil && back["items"] as? Int == before
                    && sameFolder(library.now?.url, first.url) && library.now !== first,
                "\(before ?? -1) items before; " + said(back)
                    + ", open \(library.now?.url.lastPathComponent ?? "none")"
            ))
        try? FileManager.default.removeItem(at: url)
        return checks
    }

    /// The temporary folder has two paths, and the one that is noted is the real one.
    private static func sameFolder(_ one: URL?, _ other: URL) -> Bool {
        one?.resolvingSymlinksInPath().standardizedFileURL.path(percentEncoded: false)
            == other.resolvingSymlinksInPath().standardizedFileURL.path(percentEncoded: false)
    }

    private static let anotherTools = #"""
        const until = async (done) => {
          for (const end = Date.now() + ceiling; Date.now() < end; ) {
            if (await done()) return true;
            await new Promise((r) => setTimeout(r, 50));
          }
          return false;
        };
        const ask = async (command, params = {}) => JSON.parse(
          await window.squurlBridge.request("core.request",
            JSON.stringify({ v: 1, id: `another-${command}`, command, params })));
        const count = async () => (await ask("items.query")).result?.total ?? null;
        const path = async () => (await ask("place.get")).result?.place?.displayPath;
        const question = () => document.querySelector(".sq-another");

        """#
}
