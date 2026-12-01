import Foundation
import GRDB

extension Schema {
    /// Who and what (API 0.10.0).
    ///
    /// Each activity keeps the kind (`client_kind`) and name (`client_name`) its client had when
    /// it was written, and what the change touched (`touched`, the contract's `ActivityTouched` as
    /// JSON text). All three stay NULL on older rows: nothing is filled in afterwards, and an older
    /// activity's name is still looked up in `clients`. Only new nullable columns, so the format
    /// version stays.
    static func v11ActivityRecord(_ db: Database) throws {
        try db.execute(
            sql: """
                ALTER TABLE activity ADD COLUMN client_kind TEXT;
                ALTER TABLE activity ADD COLUMN client_name TEXT;
                ALTER TABLE activity ADD COLUMN touched TEXT;
                """)
    }
}
