import GRDB

extension Schema {
    /// Ingest bookkeeping: the grid's placeholder colour, whether the file has been looked at,
    /// and indexes so the job queue and the "what still needs ingesting" scan stay cheap.
    static func v4Ingest(_ db: Database) throws {
        try db.execute(
            sql: """
                ALTER TABLE items ADD COLUMN placeholder INTEGER;
                ALTER TABLE items ADD COLUMN ingest_state TEXT NOT NULL DEFAULT 'pending';
                CREATE INDEX items_ingest_pending ON items(rid)
                    WHERE ingest_state = 'pending' AND original_path IS NOT NULL;
                CREATE INDEX jobs_item ON jobs(item_id) WHERE item_id IS NOT NULL;
                CREATE INDEX jobs_claim ON jobs(state, priority DESC, id DESC);
                """)
    }
}
