import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

@Suite struct LibraryTests {
    @Test func freshLibraryHasLayoutManifestWALAndSchema() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let package = store.package
        let files = FileManager.default
        for url in [
            package.manifestURL, package.databaseURL, package.originalsURL, package.derivedURL,
            package.snapshotsURL,
        ] {
            #expect(files.fileExists(atPath: url.path))
        }
        let manifest = try package.readManifest()
        #expect(manifest.name == "Test")
        #expect(manifest.formatVersion == 1)
        #expect(manifest.id.rawValue.hasPrefix("lib_"))
        #expect(store.warnings.isEmpty)

        let (mode, tables, migrations, appKind) = try await store.pool.read { db in
            (
                try String.fetchOne(db, sql: "PRAGMA journal_mode"),
                Set(
                    try String.fetchAll(
                        db, sql: "SELECT name FROM sqlite_master WHERE type = 'table'")),
                try String.fetchAll(db, sql: "SELECT identifier FROM grdb_migrations"),
                try String.fetchOne(
                    db, sql: "SELECT kind FROM clients WHERE id = ?",
                    arguments: [store.appClientID.rawValue])
            )
        }
        #expect(mode == "wal")
        #expect(
            migrations == [
                "v1", "v2", "v3", "v4_ingest", "v5_bus", "v6_link_url", "v7_source_search",
                "v8_tag_search", "v9_analysis", "v10_trash", "v11_activity_record",
                "v12_activity_reads", "v13_who_and_twins", "v14_search_scripts",
                "v15_search_composed",
            ])
        #expect(appKind == "app")
        let expected: Set<String> = [
            "items", "item_media", "collections", "collection_items", "tags", "item_tags",
            "item_colors", "item_text", "item_search", "models", "embeddings", "boards",
            "board_nodes", "dismissed_social", "external_refs", "changes", "activity", "clients",
            "jobs", "settings",
        ]
        #expect(expected.isSubset(of: tables))
        for table in Schema.keys.keys {
            let columns = try await store.pool.read { db in try db.columns(in: table).map(\.name) }
            #expect(columns.contains("rev"), "\(table) has no rev")
        }

        // Reopening keeps the same app client and runs no migration.
        try await store.close()
        let reopened = try LibraryStore.open(at: dir.libraryURL, options: TestClock().options)
        #expect(reopened.appClientID == store.appClientID)
        #expect(try reopened.snapshots().isEmpty)
        try await reopened.close()
        #expect(throws: StoreError.alreadyExists("Test.squurllibrary")) {
            try LibraryStore.create(at: dir.libraryURL, name: "Again")
        }
    }

    @Test func refusesANewerFormatInTheManifestOrTheDatabase() throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        try store.close()
        var manifest = try store.package.readManifest()
        manifest.formatVersion = 2
        try store.package.writeManifest(manifest)
        #expect(throws: StoreError.newerFormat(found: 2, supported: 1)) {
            try LibraryStore.open(at: dir.libraryURL)
        }

        manifest.formatVersion = 1
        try store.package.writeManifest(manifest)
        let queue = try DatabaseQueue(
            path: store.package.databaseURL.path, configuration: .searchWords)
        try queue.write { db in
            try db.execute(sql: "INSERT INTO grdb_migrations (identifier) VALUES ('v999-future')")
        }
        try queue.close()
        #expect(throws: StoreError.newerFormat(found: 2, supported: 1)) {
            try LibraryStore.open(at: dir.libraryURL)
        }
        #expect(throws: StoreError.notALibrary("tmp")) {
            try LibraryStore.open(at: URL(filePath: "/tmp"))
        }
    }

    @Test func warnsAboutCloudSyncedFolders() {
        let home = "/Users/someone"
        let cases: [(String, String?)] = [
            (
                "\(home)/Library/Mobile Documents/com~apple~CloudDocs/A.squurllibrary",
                "iCloud Drive"
            ),
            ("\(home)/Library/CloudStorage/Dropbox/A.squurllibrary", "Dropbox"),
            ("\(home)/Dropbox/Design/A.squurllibrary", "Dropbox"),
            ("\(home)/Library/CloudStorage/GoogleDrive-x/A.squurllibrary", "Google Drive"),
            ("\(home)/Pictures/A.squurllibrary", nil),
        ]
        for (path, provider) in cases {
            #expect(LibraryPackage.cloudProvider(for: URL(filePath: path)) == provider, "\(path)")
        }
        let package = LibraryPackage(root: URL(filePath: cases[0].0))
        #expect(package.warnings() == [.cloudSynced(provider: "iCloud Drive")])
    }

    @Test func registryRemembersLibraries() throws {
        let dir = try TempDir()
        let registry = LibraryRegistry(fileURL: dir.url.appending(path: "support/libraries.json"))
        #expect(try registry.entries().isEmpty)
        let store = try makeStore(dir)
        try registry.register(store.manifest, at: store.package.root)
        try registry.register(store.manifest, at: store.package.root)
        #expect(try registry.entries().count == 1)
        #expect(try registry.lastOpened()?.id == store.manifest.id)
        #expect(try registry.lastOpened()?.url.standardizedFileURL == store.package.root)
        try registry.remove(store.manifest.id)
        #expect(try registry.entries().isEmpty)
        #expect(try registry.lastOpened() == nil)
    }
}
