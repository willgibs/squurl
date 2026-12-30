import Foundation
import SQLite3

extension ShellPictures {
    /// Gives saves of the seed a past, `days` ago by id: a library a person has kept for years,
    /// which Rediscover needs, where everything was added a minute ago. No command changes when a
    /// save was added, so this writes the scratch library's own database (never another's: the run
    /// starts only on a support folder of its own); the page is loaded again after it.
    static func age(_ days: [String: Double], in library: URL) throws {
        var database: OpaquePointer?
        defer { sqlite3_close(database) }
        let file = library.appending(path: "squurl.db")
        guard sqlite3_open_v2(file.path, &database, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK else {
            throw PastError(message: "the scratch library’s database did not open")
        }
        sqlite3_busy_timeout(database, 5000)
        let changes = days.map { id, days in
            "UPDATE items SET added_at = added_at - \(Int64(days * 86_400_000)) WHERE id = '\(id)';"
        }
        let script = "BEGIN IMMEDIATE;\(changes.joined())COMMIT;"
        guard sqlite3_exec(database, script, nil, nil, nil) == SQLITE_OK else {
            throw PastError(message: String(cString: sqlite3_errmsg(database)))
        }
    }

    /// All that is there saved over some years, the later the more, for everything by time.
    static func spreadOverYears(_ walk: inout Walk, in library: URL) async throws {
        let all = try await walk.page(
            "return JSON.stringify({ ids: await window.__pics.every({}) });")
        guard let ids = all["ids"] as? [String], !ids.isEmpty else {
            throw PastError(message: "no saves to spread over the years")
        }
        // The newest first, as the grid has them, and it stays their order.
        let days = ids.enumerated().map { place, id in
            (id, 1250 * pow(Double(place) / Double(ids.count), 1.5))
        }
        try age(Dictionary(uniqueKeysWithValues: days), in: library)
        try await walk.reload()
    }

    /// Everything in another order than by color. The canvas says which one stands and whether anything
    /// still flies.
    private static func wall(_ order: String) -> String {
        body(
            """
            P.cmd("everything.see");
            if (!(await P.until(() => P.all("[data-wall=everything]").length, 8000)))
              return P.done(false, "it did not open");
            P.press(P.all(".sq-wall-orders button").find((b) => b.textContent === "\(order)"));
            const canvas = P.all(".sq-wall canvas")[0];
            return P.done(await P.until(() => canvas.dataset.order === "\(order.lowercased())" &&
              canvas.dataset.flies === undefined, 15000), "it did not turn to that order");
            """)
    }

    static let yearsStates: KeyValuePairs<String, String> = [
        "everything-likeness": wall("Likeness"),
        "everything-time": wall("Time"),
    ]

    struct PastError: LocalizedError {
        var message: String
        var errorDescription: String? { message }
    }
}
