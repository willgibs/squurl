import Foundation
import SquurlIPC
import SquurlLink
import Synchronization
import Testing

@testable import squurl

/// `squurl search` takes `--tag` and `--collection` more than once: names become ids with one
/// list call each, and every one goes in the filter's lists.
@Suite struct CLISearchConditionsTests {
    @Test func everyTagAndCollectionGoesInTheLists() async throws {
        let asked = Mutex<[String]>([])
        let filters = Mutex<[Data]>([])
        let app = try FakeApp { peer, _ in
            serve(peer) { command, params in
                asked.withLock { $0.append(command) }
                switch command {
                case "tags.list":
                    return
                        #""status":"ok","result":{"tags":[{"id":"tag_01JD3T00000000000000000001","name":"Poster"},{"id":"tag_01JD3T00000000000000000002","name":"Swiss"}]}"#
                case "collections.list":
                    return
                        #""status":"ok","result":{"collections":[{"id":"col_01JD3C00000000000000000001","name":"Warm"},{"id":"col_01JD3C00000000000000000002","name":"Cool"}]}"#
                case "items.query":
                    let data = try? JSONSerialization.data(withJSONObject: params)
                    filters.withLock { $0.append(data ?? Data()) }
                    return #""status":"ok","result":{"total":0,"cursor":null,"rows":[]}"#
                default: return nil
                }
            }
        }
        defer { app.stop() }
        let printed = Printed()
        let code = await CLI(link: cliLink(app.location), output: printed.output())
            .search(
                CLI.SearchRequest(
                    text: "grid", collections: ["warm", "col_01JD3C00000000000000000002"],
                    tags: ["swiss", "Poster"]))
        #expect(code == 0)
        let params = object(try #require(filters.withLock { $0.first }))
        let filter = params["filter"] as? [String: Any]
        #expect(
            filter?["tagIds"] as? [String]
                == ["tag_01JD3T00000000000000000002", "tag_01JD3T00000000000000000001"])
        #expect(
            filter?["collectionIds"] as? [String]
                == ["col_01JD3C00000000000000000001", "col_01JD3C00000000000000000002"])
        #expect(filter?["text"] as? String == "grid")
        #expect(asked.withLock { $0 }.filter { $0.hasSuffix(".list") }.count == 2)

        let missing = Printed()
        let unknown = await CLI(link: cliLink(app.location), output: missing.output())
            .search(CLI.SearchRequest(tags: ["Swiss", "Bauhaus"]))
        #expect(unknown == 6)
        #expect(missing.err == ["No tag named Bauhaus."])

        // A name with an escape sequence and a direction control is printed cleaned.
        let hostile = Printed()
        let named = await CLI(link: cliLink(app.location), output: hostile.output())
            .search(CLI.SearchRequest(tags: ["Poster", "\u{1B}[31mred\u{202E}"]))
        #expect(named == 6)
        #expect(hostile.err == ["No tag named " + Terminal.clean("\u{1B}[31mred\u{202E}") + "."])
        #expect(
            !hostile.err.joined().unicodeScalars.contains { $0 == "\u{1B}" || $0 == "\u{202E}" })
    }

    @Test func theOptionsRepeat() throws {
        let search = try Search.parse([
            "--tag", "a", "--tag", "b", "--collection", "c", "--collection", "d",
        ])
        #expect(search.tag == ["a", "b"])
        #expect(search.collection == ["c", "d"])
        let similar = try Similar.parse([
            "itm_01JD3V00000000000000000001", "--tag", "a", "--tag", "b", "--collection", "c",
            "--collection", "d",
        ])
        #expect(similar.tag == ["a", "b"])
        #expect(similar.collection == ["c", "d"])
    }

    /// `squurl similar --tag A --tag B --collection C --collection D` sends both ids of each.
    @Test func similarSendsEveryTagAndCollection() async throws {
        let asked = Mutex<[String]>([])
        let sent = Mutex<[Data]>([])
        let app = try FakeApp { peer, _ in
            serve(peer) { command, params in
                asked.withLock { $0.append(command) }
                switch command {
                case "tags.list":
                    return
                        #""status":"ok","result":{"tags":[{"id":"tag_01JD3T00000000000000000001","name":"A"},{"id":"tag_01JD3T00000000000000000002","name":"B"}]}"#
                case "collections.list":
                    return
                        #""status":"ok","result":{"collections":[{"id":"col_01JD3C00000000000000000001","name":"C"},{"id":"col_01JD3C00000000000000000002","name":"D"}]}"#
                case "items.similar":
                    let data = try? JSONSerialization.data(withJSONObject: params)
                    sent.withLock { $0.append(data ?? Data()) }
                    return #""status":"ok","result":{"rows":[],"distances":[],"state":"ready"}"#
                default: return nil
                }
            }
        }
        defer { app.stop() }
        let parsed = try Similar.parse([
            "itm_01JD3V00000000000000000001", "--tag", "A", "--tag", "B", "--collection", "C",
            "--collection", "D",
        ])
        let code = await CLI(link: cliLink(app.location), output: Printed().output())
            .similar(
                CLI.SimilarRequest(
                    id: parsed.id, collections: parsed.collection, tags: parsed.tag))
        #expect(code == 0)
        let params = object(try #require(sent.withLock { $0.first }))
        let filter = params["filter"] as? [String: Any]
        #expect(
            filter?["tagIds"] as? [String]
                == ["tag_01JD3T00000000000000000001", "tag_01JD3T00000000000000000002"])
        #expect(
            filter?["collectionIds"] as? [String]
                == ["col_01JD3C00000000000000000001", "col_01JD3C00000000000000000002"])
        #expect(asked.withLock { $0 }.filter { $0.hasSuffix(".list") }.count == 2)
    }
}
