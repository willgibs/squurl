import SQLite3
import SquurlShell
import WebKit

/// What somebody is typing when the library closes is in it. A field is saved when it is left, and
/// nothing leaves it by itself: not the window's closing, and not a quit.
extension ShellSmoke {
    private static let leavingMilliseconds = 10_000

    /// With the window closed, where the page gets no frames and its timers late.
    static func checkLeaving(
        _ host: ShellHost, _ library: LibraryHost, _ check: (String, Bool, String) -> Void
    ) async {
        let words = "Typed with the window closed"
        let typed = await typeTitle(host, words)
        host.window?.orderOut(nil)
        let before = title(of: typed.id, in: library)
        let left = await host.bridge.leaveFields()
        let after = title(of: typed.id, in: library)
        if let window = host.window { UnseenWindow.orderIn(window) }
        // The focused view goes, so that the next check finds the library as it was.
        _ = try? await evaluate(
            in: host, "\(leavingPage) await shut(); return JSON.stringify(out);",
            ["ceiling": leavingMilliseconds])
        check(
            "a title being typed is saved before the library closes, the window closed too",
            typed.note.isEmpty && before == "Before" && left && after == words,
            "\(before ?? "?"), then \(after ?? "?")" + typed.note)
    }

    struct Typed {
        var id: String
        var database: String
        var note: String
    }
    private static var whileQuitting: Typed?
    private static let lastWords = "Typed as Squurl quits"

    /// Types a title and leaves it at that: the run quits next.
    static func typeWhileQuitting(_ host: ShellHost, _ library: LibraryHost) async {
        whileQuitting = await typing(lastWords, in: host, library)
    }

    /// Types a title and leaves it at that.
    static func typing(_ words: String, in host: ShellHost, _ library: LibraryHost) async -> Typed {
        let typed = await typeTitle(host, words)
        return Typed(
            id: typed.id, database: library.store.package.databaseURL.path(percentEncoded: false),
            note: typed.note)
    }

    /// What the library's own file has of it.
    static func found(_ typed: Typed) -> String? { title(of: typed.id, inFile: typed.database) }

    /// After the quit, from the closed library's own file.
    static func typedWhileQuitting() -> (name: String, ok: Bool, detail: String) {
        let name = "a title typed as Squurl quits is in the library afterwards"
        guard let typed = whileQuitting else { return (name, false, "nothing was typed") }
        let found = title(of: typed.id, inFile: typed.database)
        return (
            name, typed.note.isEmpty && found == lastWords, (found ?? "no such item") + typed.note
        )
    }

    /// Adds a note called "Before", opens it with the Inspector beside it, and types another title
    /// for it. The field is not left.
    private static func typeTitle(_ host: ShellHost, _ words: String) async -> (
        id: String, note: String
    ) {
        do {
            let typed = try await evaluate(
                in: host, "\(leavingPage) \(typeTitle)",
                ["words": words, "ceiling": leavingMilliseconds])
            let late = (typed["timedOut"] as? [String] ?? ["the page"]).joined(separator: ", ")
            return (typed["id"] as? String ?? "?", late.isEmpty ? "" : "; timed out: \(late)")
        } catch { return ("?", "; \(error)") }
    }

    private static func title(of id: String, in library: LibraryHost) -> String? {
        title(
            of: id, inFile: library.store.package.databaseURL.path(percentEncoded: false))
    }

    private static func title(of id: String, inFile path: String) -> String? {
        var database: OpaquePointer?
        defer { sqlite3_close(database) }
        // The search index's own functions are not there, so nothing could be written by this.
        guard sqlite3_open_v2(path, &database, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK else {
            return nil
        }
        sqlite3_busy_timeout(database, 5000)
        var row: OpaquePointer?
        defer { sqlite3_finalize(row) }
        guard
            sqlite3_prepare_v2(database, "SELECT title FROM items WHERE id = ?", -1, &row, nil)
                == SQLITE_OK
        else { return nil }
        sqlite3_bind_text(row, 1, id, -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self))
        guard sqlite3_step(row) == SQLITE_ROW, let text = sqlite3_column_text(row, 0) else {
            return nil
        }
        return String(cString: text)
    }

    private static let leavingPage = #"""
        const out = { timedOut: [] };
        const end = Date.now() + ceiling;
        const until = async (done, name) => {
          while (!done() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
          if (!done()) out.timedOut.push(name);
          return !!done();
        };
        const bridge = window.squurlBridge;
        const emit = (event, payload) =>
          bridge._deliver(JSON.stringify([[event, JSON.stringify(payload ?? null)]]));
        const rpc = async (command, params) => {
          const r = JSON.parse(await bridge.request("core.request",
            JSON.stringify({ v: 1, id: `smoke-leaving-${Date.now()}`, command, params })));
          if (r.status !== "ok") throw new Error(`${command}: ${JSON.stringify(r.error)}`);
          return r.result;
        };
        const stage = () => document.querySelector(".sq-focus-stage");
        const shut = async () => {
          if (!stage()) return;
          (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown",
            { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
          await until(() => !stage(), "the focused view closed");
          emit("shell.menuCommand", { command: "selection.none" });
        };
        """#

    private static let typeTitle = #"""
        await shut();
        const added = await rpc("items.add",
          { inputs: [{ kind: "note", text: `Smoke, ${words}`, title: "Before" }] });
        const id = out.id = added.outcomes[0].id;
        emit("shell.showItem", { id });
        await until(() => document.querySelector(".sq-grid [aria-selected='true']"), "the note selected");
        emit("shell.menuCommand", { command: "item.openFocused" });
        const field = () => document.querySelector(".sq-shell-inspector-title");
        await until(() => stage() && field()?.value === "Before", "its title in the Inspector");
        // Which of the waits it was, rather than that there is no field.
        if (!field()) throw new Error(`timed out: ${out.timedOut.join(", ")}`);
        field().focus();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field(), words);
        field().dispatchEvent(new Event("input", { bubbles: true }));
        await until(() => field().value === words && document.activeElement === field(), "the words typed");
        return JSON.stringify(out);
        """#
}
