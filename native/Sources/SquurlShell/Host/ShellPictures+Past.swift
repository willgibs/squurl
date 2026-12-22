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

    struct PastError: LocalizedError {
        var message: String
        var errorDescription: String? { message }
    }
}
