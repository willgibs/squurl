import Foundation
import GRDB
import SquurlModels

/// Tells a date that an undo gave something in the Trash from the date of something trashed anew.
///
/// An undo that puts a thing back in the Trash gives it a new date (`WriteTx.renewed`), so what an
/// earlier activity left there has another date now, though nobody has trashed it since. Undoing
/// that activity must go on working, and must still be refused when the thing was restored and
/// trashed again. The journals tell which it is: the undo that wrote a date names the activity it
/// undid, whose inverse has the date from before that. Followed to the end, every date leads to the
/// command that trashed the thing, and two dates that lead to the same one are of one trashing.
struct TrashDates {
    private struct Thing: Hashable {
        var table: String
        var id: String
    }
    /// An activity's place among all of them, and the date its inverse gives each thing it puts
    /// back in the Trash.
    private struct Journal {
        var place: Int64
        var putsBack: [Thing: Int64]
    }

    /// The activity being undone, which left the dates that are expected.
    private let undoing: ActivityID?
    /// The undos made at a moment, the newest first: each one's place and what it undid.
    private var undosAt: [Int64: [(place: Int64, undid: String)]] = [:]
    private var journals: [String: Journal?] = [:]

    init(undoing: ActivityID? = nil) { self.undoing = undoing }

    /// Whether `row` is in the Trash as it was left with `value` in `column`, but for a date that
    /// undos have given it since.
    mutating func onlyRenewed(
        _ db: Database, _ table: String, _ column: String, of row: SQLRow, from value: SQLValue
    ) throws -> Bool {
        guard column == "trashed_at", case .int(let expected) = value,
            case .int(let date)? = row[column], case .text(let id)? = row["id"],
            let undoing, let here = try journal(db, undoing.rawValue)
        else { return false }
        let thing = Thing(table: table, id: id)
        return try trashing(db, of: thing, at: date, before: .max)
            == trashing(db, of: thing, at: expected, before: here.place + 1)
    }

    /// The date of the command that trashed `thing`, from the date an activity placed before
    /// `limit` gave it.
    private mutating func trashing(
        _ db: Database, of thing: Thing, at date: Int64, before limit: Int64
    ) throws -> Int64 {
        var (date, limit) = (date, limit)
        search: while true {
            for undo in try undos(db, at: date) where undo.place < limit {
                guard let undone = try journal(db, undo.undid), let was = undone.putsBack[thing]
                else { continue }
                // Always further back: what was undone is older than its undo.
                (date, limit) = (was, min(undone.place, undo.place))
                continue search
            }
            return date
        }
    }

    private mutating func undos(_ db: Database, at date: Int64) throws
        -> [(place: Int64, undid: String)]
    {
        if let known = undosAt[date] { return known }
        let found = try Row.fetchAll(
            db,
            sql: """
                SELECT rowid, undoes FROM activity WHERE at = ? AND undoes IS NOT NULL
                ORDER BY rowid DESC
                """, arguments: [date]
        ).map { (place: $0[0] as Int64, undid: $0[1] as String) }
        undosAt[date] = found
        return found
    }

    /// Nil for an activity that is no longer kept.
    private mutating func journal(_ db: Database, _ activity: String) throws -> Journal? {
        if let known = journals[activity] { return known }
        let row = try Row.fetchOne(
            db, sql: "SELECT rowid, inverse FROM activity WHERE id = ?", arguments: [activity])
        let found = try row.map { row in
            var putsBack: [Thing: Int64] = [:]
            let inverse = Data((row[1] as String).utf8)
            for op in try JSONDecoder().decode([RowOp].self, from: inverse) {
                let (table, id, date): (String, SQLValue?, SQLValue?) =
                    switch op {
                    case .update(let table, let key, let set, _):
                        (table, key["id"], set["trashed_at"])
                    case .insert(let table, let row): (table, row["id"], row["trashed_at"])
                    default: ("", nil, nil)
                    }
                if case .text(let id)? = id, case .int(let date)? = date {
                    putsBack[Thing(table: table, id: id)] = date
                }
            }
            return Journal(place: row[0], putsBack: putsBack)
        }
        journals[activity] = .some(found)
        return found
    }
}
