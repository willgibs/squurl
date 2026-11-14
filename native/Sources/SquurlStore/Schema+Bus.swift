import Foundation
import GRDB

extension Schema {
    /// What the command bus needs (Core API version 0):
    ///
    /// - `items.content_key`: what makes a url or note item a duplicate (`url:<url>`,
    ///   `note:<sha256 of the text>`). File and data items keep using `sha256`.
    /// - `external_refs.synced_rev`: the item's `rev` right after its last `sync.upsert`, so a
    ///   later upsert can tell whether the item was edited in Squurl since (`edited_locally`).
    /// - `activity(client_id, id)`: history paging for one client.
    ///
    /// Older builds read these tables fine (new nullable columns only), so the format version
    /// stays.
    static func v5(_ db: Database) throws {
        try db.execute(
            sql: """
                ALTER TABLE items ADD COLUMN content_key TEXT;
                CREATE UNIQUE INDEX items_content_key ON items(content_key)
                    WHERE content_key IS NOT NULL;
                ALTER TABLE external_refs ADD COLUMN synced_rev INTEGER;
                CREATE INDEX activity_client_id ON activity(client_id, id);
                """)
    }
}
