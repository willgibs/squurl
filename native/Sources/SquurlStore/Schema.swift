import Foundation
import GRDB

/// The database schema. Migrations are forward-only: a released migration is never edited,
/// a change is a new migration, and a library migrated by a newer app is refused.
enum Schema {
    /// The library format this build writes. Bump it with any migration that older builds
    /// cannot read, so they refuse the library instead of corrupting it.
    static let formatVersion = 1

    /// Primary-key columns per table, in order. Used for change-feed entity ids and undo.
    static let keys: [String: [String]] = [
        "items": ["id"],
        "item_media": ["item_id", "idx"],
        "collections": ["id"],
        "collection_items": ["collection_id", "item_id"],
        "tags": ["id"],
        "item_tags": ["item_id", "tag_id"],
        "item_details": ["item_id", "id"],
        "item_descriptions": ["item_id", "layer"],
        "item_colors": ["item_id", "idx"],
        "item_text": ["item_id", "source"],
        "item_analysis": ["item_id"],
        "models": ["id"],
        "embeddings": ["item_id", "model_id"],
        "boards": ["id"],
        "searches": ["id"],
        "board_nodes": ["id"],
        "dismissed_social": ["system", "external_id"],
        "external_refs": ["system", "external_id"],
        "clients": ["id"],
        // Jobs are the internal work queue, not user data: they are not written through the
        // write path, never appear in the change feed and are not undoable. Deleting an item
        // drops its jobs through the foreign key.
        "jobs": ["id"],
        "settings": ["key"],
        // Only `undone_by` is written through the write path; rows are inserted directly.
        "activity": ["id"],
    ]

    static func keyColumns(_ table: String) throws -> [String] {
        guard let columns = keys[table] else { throw StoreError.unknownTable(table) }
        return columns
    }

    /// Rows that must go before a parent row is deleted: (child table, child column, parent
    /// column). The write path deletes these itself so each removal is captured for undo. What a
    /// deleted row leaves standing is in `nullified` and `links`.
    static func dependents(of table: String) -> [(String, String, String)] {
        switch table {
        case "items":
            [
                ("item_media", "item_id", "id"), ("collection_items", "item_id", "id"),
                ("item_tags", "item_id", "id"), ("item_details", "item_id", "id"),
                ("item_descriptions", "item_id", "id"),
                ("item_colors", "item_id", "id"),
                ("item_text", "item_id", "id"), ("item_analysis", "item_id", "id"),
                ("embeddings", "item_id", "id"),
            ]
        case "collections":
            [("collection_items", "collection_id", "id"), ("collections", "parent_id", "id")]
        case "tags": [("item_tags", "tag_id", "id")]
        case "boards": [("board_nodes", "board_id", "id")]
        case "models": [("embeddings", "model_id", "id")]
        default: []
        }
    }

    /// Columns the database would set to NULL when a parent row is deleted (`ON DELETE SET
    /// NULL`): (child table, child column, parent column). The write path clears them itself.
    static func nullified(by table: String) -> [(String, String, String)] {
        switch table {
        case "items": [("collections", "cover_item_id", "id")]
        default: []
        }
    }

    /// The migrator. `extra` lets tests append migrations to exercise the upgrade path.
    static func migrator(extra: [(String, @Sendable (Database) throws -> Void)] = [])
        -> DatabaseMigrator
    {
        var migrator = DatabaseMigrator()
        migrator.registerMigration("v1", migrate: v1)
        migrator.registerMigration("v2") { db in
            // Batch undo orders activities by their first change-feed row.
            try db.execute(sql: "CREATE INDEX changes_activity ON changes(activity_id, seq)")
        }
        migrator.registerMigration("v3", migrate: v3)
        migrator.registerMigration("v4_ingest", migrate: v4Ingest)
        migrator.registerMigration("v5_bus", migrate: v5)
        migrator.registerMigration("v6_link_url", migrate: v6LinkURL)
        migrator.registerMigration("v7_source_search", migrate: v7SourceSearch)
        migrator.registerMigration("v8_tag_search", migrate: v8TagSearch)
        migrator.registerMigration("v9_analysis", migrate: v9Analysis)
        migrator.registerMigration("v10_trash", migrate: v10Trash)
        migrator.registerMigration("v11_activity_record", migrate: v11ActivityRecord)
        migrator.registerMigration("v12_activity_reads", migrate: v12ActivityReads)
        migrator.registerMigration("v13_who_and_twins", migrate: v13WhoAndTwins)
        migrator.registerMigration("v14_search_scripts", migrate: v14SearchScripts)
        migrator.registerMigration("v15_search_composed", migrate: v15SearchComposed)
        migrator.registerMigration("v16_boards", migrate: v16Boards)
        migrator.registerMigration("v17_link_pictures", migrate: v17LinkPictures)
        migrator.registerMigration("v18_incoming", migrate: v18Incoming)
        migrator.registerMigration("v19_pdf_pages", migrate: v19PDFPages)
        migrator.registerMigration("v20_original_reads", migrate: v20OriginalReads)
        migrator.registerMigration("v21_details", migrate: v21Details)
        migrator.registerMigration("v22_searches", migrate: v22Searches)
        migrator.registerMigration("v23_descriptions", migrate: v23Descriptions)
        migrator.registerMigration("v24_board_takes", migrate: v24BoardTakes)
        migrator.registerMigration("v25_hidden_collections", migrate: v25HiddenCollections)
        for (identifier, body) in extra { migrator.registerMigration(identifier, migrate: body) }
        return migrator
    }

    /// Tag names become unique on a case-folded, Unicode-normalised key (`NOCASE` folds
    /// ASCII only). Existing clashes keep a disambiguated key rather than failing the upgrade.
    private static func v3(_ db: Database) throws {
        try db.execute(sql: "ALTER TABLE tags ADD COLUMN name_key TEXT")
        var seen = Set<String>()
        for row in try Row.fetchAll(db, sql: "SELECT id, name FROM tags ORDER BY created_at, id") {
            let id: String = row["id"]
            var key = LibraryStore.tagKey(row["name"])
            if !seen.insert(key).inserted { key += "#" + id }
            try db.execute(
                sql: "UPDATE tags SET name_key = ? WHERE id = ?", arguments: [key, id])
        }
        try db.execute(sql: "CREATE UNIQUE INDEX tags_name_key ON tags(name_key)")
    }

    // Times are INTEGER milliseconds since 1970. `rev` is the change-feed sequence of the
    // row's last write (0 for rows the library seeds itself).
    private static func v1(_ db: Database) throws {
        try db.execute(
            sql: """
                CREATE TABLE items (
                    rid INTEGER PRIMARY KEY,
                    id TEXT NOT NULL UNIQUE,
                    kind TEXT NOT NULL,
                    title TEXT,
                    note TEXT,
                    source_url TEXT,
                    source_title TEXT,
                    author TEXT,
                    original_path TEXT,
                    original_name TEXT,
                    ext TEXT,
                    mime TEXT,
                    byte_size INTEGER,
                    sha256 TEXT,
                    width INTEGER NOT NULL DEFAULT 0,
                    height INTEGER NOT NULL DEFAULT 0,
                    duration REAL,
                    captured_at INTEGER,
                    added_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    view_count INTEGER NOT NULL DEFAULT 0,
                    last_viewed_at INTEGER,
                    hidden_at INTEGER,
                    trashed_at INTEGER,
                    rev INTEGER NOT NULL
                );
                CREATE UNIQUE INDEX items_sha256 ON items(sha256) WHERE sha256 IS NOT NULL;
                CREATE INDEX items_added ON items(added_at, id);
                CREATE INDEX items_library_added ON items(added_at, id)
                    WHERE trashed_at IS NULL AND hidden_at IS NULL;
                CREATE INDEX items_library_views ON items(view_count, id)
                    WHERE trashed_at IS NULL AND hidden_at IS NULL;
                CREATE INDEX items_trashed ON items(trashed_at) WHERE trashed_at IS NOT NULL;
                CREATE INDEX items_hidden ON items(hidden_at) WHERE hidden_at IS NOT NULL;
                CREATE INDEX items_kind ON items(kind);

                CREATE TABLE item_media (
                    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                    idx INTEGER NOT NULL,
                    kind TEXT NOT NULL,
                    path TEXT,
                    url TEXT,
                    mime TEXT,
                    width INTEGER NOT NULL DEFAULT 0,
                    height INTEGER NOT NULL DEFAULT 0,
                    duration REAL,
                    byte_size INTEGER,
                    sha256 TEXT,
                    rev INTEGER NOT NULL,
                    PRIMARY KEY (item_id, idx)
                ) WITHOUT ROWID;

                CREATE TABLE collections (
                    id TEXT PRIMARY KEY NOT NULL,
                    name TEXT NOT NULL,
                    parent_id TEXT REFERENCES collections(id) ON DELETE CASCADE,
                    position REAL NOT NULL DEFAULT 0,
                    color TEXT,
                    cover_item_id TEXT REFERENCES items(id) ON DELETE SET NULL,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL
                );
                CREATE INDEX collections_parent ON collections(parent_id);
                CREATE TRIGGER collections_nesting_insert BEFORE INSERT ON collections
                WHEN NEW.parent_id IS NOT NULL
                BEGIN
                    SELECT RAISE(ABORT, 'collections nest one level only')
                    WHERE NEW.parent_id = NEW.id
                       OR (SELECT parent_id FROM collections WHERE id = NEW.parent_id) IS NOT NULL
                       OR EXISTS (SELECT 1 FROM collections WHERE parent_id = NEW.id);
                END;
                CREATE TRIGGER collections_nesting_update BEFORE UPDATE OF parent_id ON collections
                WHEN NEW.parent_id IS NOT NULL
                BEGIN
                    SELECT RAISE(ABORT, 'collections nest one level only')
                    WHERE NEW.parent_id = NEW.id
                       OR (SELECT parent_id FROM collections WHERE id = NEW.parent_id) IS NOT NULL
                       OR EXISTS (SELECT 1 FROM collections WHERE parent_id = NEW.id);
                END;

                CREATE TABLE collection_items (
                    collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
                    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                    position REAL NOT NULL DEFAULT 0,
                    added_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL,
                    PRIMARY KEY (collection_id, item_id)
                ) WITHOUT ROWID;
                CREATE INDEX collection_items_item ON collection_items(item_id);

                CREATE TABLE tags (
                    id TEXT PRIMARY KEY NOT NULL,
                    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                    color TEXT,
                    created_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL
                );

                CREATE TABLE item_tags (
                    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                    tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
                    origin TEXT NOT NULL CHECK (origin IN ('user', 'auto', 'agent')),
                    confidence REAL CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
                    added_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL,
                    PRIMARY KEY (item_id, tag_id)
                ) WITHOUT ROWID;
                CREATE INDEX item_tags_tag ON item_tags(tag_id);

                CREATE TABLE item_colors (
                    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                    idx INTEGER NOT NULL CHECK (idx BETWEEN 0 AND 7),
                    hex TEXT NOT NULL,
                    l REAL NOT NULL,
                    a REAL NOT NULL,
                    b REAL NOT NULL,
                    weight REAL NOT NULL DEFAULT 0,
                    rev INTEGER NOT NULL,
                    PRIMARY KEY (item_id, idx)
                ) WITHOUT ROWID;
                CREATE INDEX item_colors_lab ON item_colors(l, a, b);

                CREATE TABLE item_text (
                    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                    source TEXT NOT NULL CHECK (source IN ('ocr', 'post', 'page', 'ai')),
                    text TEXT NOT NULL,
                    lang TEXT,
                    updated_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL,
                    PRIMARY KEY (item_id, source)
                ) WITHOUT ROWID;

                CREATE VIRTUAL TABLE item_search USING fts5(
                    title, note, body, source,
                    tokenize = 'unicode61 remove_diacritics 2'
                );
                CREATE TRIGGER item_search_insert AFTER INSERT ON items BEGIN
                    INSERT INTO item_search (rowid, title, note, body, source)
                    VALUES (
                        NEW.rid, NEW.title, NEW.note,
                        (SELECT group_concat(text, ' ') FROM item_text WHERE item_id = NEW.id),
                        concat_ws(' ', NEW.source_title, NEW.author, NEW.original_name)
                    );
                END;
                CREATE TRIGGER item_search_update
                AFTER UPDATE OF title, note, source_title, author, original_name ON items BEGIN
                    UPDATE item_search
                    SET title = NEW.title, note = NEW.note,
                        source = concat_ws(' ', NEW.source_title, NEW.author, NEW.original_name)
                    WHERE rowid = NEW.rid;
                END;
                CREATE TRIGGER item_search_delete AFTER DELETE ON items BEGIN
                    DELETE FROM item_search WHERE rowid = OLD.rid;
                END;
                CREATE TRIGGER item_text_insert AFTER INSERT ON item_text BEGIN
                    UPDATE item_search
                    SET body = (SELECT group_concat(text, ' ') FROM item_text WHERE item_id = NEW.item_id)
                    WHERE rowid = (SELECT rid FROM items WHERE id = NEW.item_id);
                END;
                CREATE TRIGGER item_text_update AFTER UPDATE ON item_text BEGIN
                    UPDATE item_search
                    SET body = (SELECT group_concat(text, ' ') FROM item_text WHERE item_id = NEW.item_id)
                    WHERE rowid = (SELECT rid FROM items WHERE id = NEW.item_id);
                END;
                CREATE TRIGGER item_text_delete AFTER DELETE ON item_text BEGIN
                    UPDATE item_search
                    SET body = (SELECT group_concat(text, ' ') FROM item_text WHERE item_id = OLD.item_id)
                    WHERE rowid = (SELECT rid FROM items WHERE id = OLD.item_id);
                END;

                CREATE TABLE models (
                    id TEXT PRIMARY KEY NOT NULL,
                    name TEXT NOT NULL,
                    version TEXT NOT NULL,
                    dims INTEGER NOT NULL,
                    created_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL
                );

                CREATE TABLE embeddings (
                    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                    model_id TEXT NOT NULL REFERENCES models(id) ON DELETE CASCADE,
                    vector BLOB NOT NULL,
                    created_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL,
                    PRIMARY KEY (item_id, model_id)
                ) WITHOUT ROWID;
                CREATE INDEX embeddings_model ON embeddings(model_id);

                CREATE TABLE boards (
                    id TEXT PRIMARY KEY NOT NULL,
                    name TEXT NOT NULL,
                    position REAL NOT NULL DEFAULT 0,
                    viewport TEXT,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    trashed_at INTEGER,
                    rev INTEGER NOT NULL
                );

                CREATE TABLE board_nodes (
                    id TEXT PRIMARY KEY NOT NULL,
                    board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
                    parent_id TEXT REFERENCES board_nodes(id) ON DELETE CASCADE,
                    kind TEXT NOT NULL,
                    item_id TEXT REFERENCES items(id) ON DELETE CASCADE,
                    x REAL NOT NULL DEFAULT 0,
                    y REAL NOT NULL DEFAULT 0,
                    w REAL NOT NULL DEFAULT 0,
                    h REAL NOT NULL DEFAULT 0,
                    rotation REAL NOT NULL DEFAULT 0,
                    z REAL NOT NULL DEFAULT 0,
                    locked INTEGER NOT NULL DEFAULT 0,
                    data TEXT,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL
                );
                CREATE INDEX board_nodes_board ON board_nodes(board_id, z);
                CREATE INDEX board_nodes_item ON board_nodes(item_id) WHERE item_id IS NOT NULL;
                CREATE INDEX board_nodes_parent ON board_nodes(parent_id) WHERE parent_id IS NOT NULL;

                CREATE TABLE dismissed_social (
                    system TEXT NOT NULL,
                    external_id TEXT NOT NULL,
                    dismissed_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL,
                    PRIMARY KEY (system, external_id)
                ) WITHOUT ROWID;

                CREATE TABLE external_refs (
                    system TEXT NOT NULL,
                    external_id TEXT NOT NULL,
                    entity TEXT NOT NULL,
                    entity_id TEXT NOT NULL,
                    url TEXT,
                    data TEXT,
                    synced_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL,
                    PRIMARY KEY (system, external_id)
                ) WITHOUT ROWID;
                CREATE INDEX external_refs_entity ON external_refs(entity, entity_id);

                CREATE TABLE changes (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT,
                    entity TEXT NOT NULL,
                    entity_id TEXT NOT NULL,
                    op TEXT NOT NULL CHECK (op IN ('upsert', 'delete')),
                    client_id TEXT NOT NULL,
                    activity_id TEXT NOT NULL,
                    at INTEGER NOT NULL
                );

                CREATE TABLE activity (
                    id TEXT PRIMARY KEY NOT NULL,
                    batch_id TEXT NOT NULL,
                    client_id TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    summary TEXT,
                    at INTEGER NOT NULL,
                    forward TEXT NOT NULL,
                    inverse TEXT NOT NULL,
                    undoes TEXT,
                    undone_by TEXT,
                    rev INTEGER NOT NULL
                );
                CREATE INDEX activity_batch ON activity(batch_id);
                CREATE INDEX activity_client ON activity(client_id, at);

                CREATE TABLE clients (
                    id TEXT PRIMARY KEY NOT NULL,
                    name TEXT NOT NULL,
                    kind TEXT NOT NULL CHECK (kind IN ('app', 'agent', 'extension', 'cli', 'phone')),
                    scopes TEXT NOT NULL DEFAULT '[]',
                    token_hash TEXT,
                    created_at INTEGER NOT NULL,
                    last_seen_at INTEGER,
                    revoked_at INTEGER,
                    rev INTEGER NOT NULL
                );

                CREATE TABLE jobs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    kind TEXT NOT NULL,
                    dedupe_key TEXT UNIQUE,
                    item_id TEXT REFERENCES items(id) ON DELETE CASCADE,
                    payload TEXT,
                    state TEXT NOT NULL DEFAULT 'queued'
                        CHECK (state IN ('queued', 'running', 'done', 'failed')),
                    priority INTEGER NOT NULL DEFAULT 0,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    run_after INTEGER NOT NULL DEFAULT 0,
                    last_error TEXT,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL
                );
                CREATE INDEX jobs_ready ON jobs(state, priority DESC, run_after);

                CREATE TABLE settings (
                    key TEXT PRIMARY KEY NOT NULL,
                    value TEXT NOT NULL,
                    rev INTEGER NOT NULL
                ) WITHOUT ROWID;
                """)
    }
}
