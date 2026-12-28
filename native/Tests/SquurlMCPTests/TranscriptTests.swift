import Foundation
import Synchronization
import Testing

@testable import SquurlMCP

/// Golden transcripts: exact lines in, exact JSON out, for both eras, against the fake link.
@Suite struct TranscriptTests {
    static let item1 = "itm_01JD0000000000000000000001"
    static let item2 = "itm_01JD0000000000000000000002"
    static let meta =
        #""_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}"#
    static let serverMeta: JSON = [
        "io.modelcontextprotocol/serverInfo": ["name": "squurl", "version": "1.2.3"]
    ]

    static func searchLink() -> FakeLink {
        FakeLink { command, params in
            switch command {
            case "items.query":
                return [
                    "total": 14, "cursor": "q1",
                    "rows": [[.string(item1), 10, 20, .null], [.string(item2), 30, 40, 255]],
                ]
            case "items.get":
                return [
                    "missing": [],
                    "items": [
                        [
                            "id": .string(item2), "kind": "url", "width": 30, "height": 40,
                            "addedAt": "2026-11-13T09:00:00.000Z", "collectionIds": [], "tags": [],
                            "rev": 1, "note": "not in the summary",
                        ],
                        [
                            "id": .string(item1), "kind": "image", "title": "Kunsthalle <poster>",
                            "width": 10, "height": 20, "addedAt": "2026-11-13T08:00:00.000Z",
                            "collectionIds": [],
                            "tags": [["id": "tag_01JD0000000000000000000001", "name": "swiss"]],
                        ],
                    ],
                ]
            default:
                return ["$error": ["code": "INTERNAL", "message": "unexpected"]]
            }
        }
    }

    @Test func modernEra() async throws {
        let link = Self.searchLink()
        let harness = Harness(link: { _ in link })

        var out = await harness.send(
            #"{"jsonrpc":"2.0","id":"d1","method":"server/discover","params":{\#(Self.meta)}}"#)
        #expect(
            out == [
                [
                    "jsonrpc": "2.0", "id": "d1",
                    "result": [
                        "resultType": "complete",
                        "supportedVersions": ["2026-07-28", "2025-11-25", "2025-06-18"],
                        "capabilities": ["tools": [:], "resources": [:], "prompts": [:]],
                        "instructions": .string(Catalog.instructions), "ttlMs": 3_600_000,
                        "cacheScope": "public", "_meta": Self.serverMeta,
                    ],
                ]
            ])

        out = await harness.send(
            #"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{\#(Self.meta),"name":"search_items","arguments":{"text":"swiss poster","limit":2}}}"#
        )
        let structured: JSON = [
            "total": 14, "cursor": "q1",
            "items": [
                [
                    "id": .string(Self.item1), "kind": "image", "title": "Kunsthalle <poster>",
                    "name": "Kunsthalle <poster>", "width": 10,
                    "height": 20, "addedAt": "2026-11-13T08:00:00.000Z", "collectionIds": [],
                    "tags": ["swiss"],
                ],
                [
                    "id": .string(Self.item2), "kind": "url", "width": 30, "height": 40,
                    "addedAt": "2026-11-13T09:00:00.000Z", "collectionIds": [], "tags": [],
                ],
            ],
        ]
        let block =
            #"<squurl-data>{"cursor":"q1","items":[{"addedAt":"2026-11-13T08:00:00.000Z","collectionIds":[],"height":20,"id":"\#(Self.item1)","kind":"image","name":"Kunsthalle \#(esc("003c"))poster\#(esc("003e"))","tags":["swiss"],"title":"Kunsthalle \#(esc("003c"))poster\#(esc("003e"))","width":10},{"addedAt":"2026-11-13T09:00:00.000Z","collectionIds":[],"height":40,"id":"\#(Self.item2)","kind":"url","tags":[],"width":30}],"total":14}</squurl-data>"#
        #expect(
            out == [
                [
                    "jsonrpc": "2.0", "id": 1,
                    "result": [
                        "resultType": "complete", "_meta": Self.serverMeta, "isError": false,
                        "content": [
                            [
                                "type": "text",
                                "text": "Found 14 items; returning 2. Pass the cursor for more.",
                            ],
                            ["type": "text", "text": .string(block)],
                        ],
                        "structuredContent": structured,
                    ],
                ]
            ])
        #expect(link.commands == ["items.query", "items.get"])
        #expect(
            link.sent.withLock { $0[0].params } == [
                "filter": ["text": "swiss poster"], "limit": 2, "sort": "best_match",
                "closest": true,
            ])
        #expect(
            link.sent.withLock { $0[1].params } == [
                "ids": [.string(Self.item1), .string(Self.item2)]
            ])

        out = await harness.send(
            #"{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"1900-01-01","io.modelcontextprotocol/clientCapabilities":{}}}}"#
        )
        #expect(
            out == [
                [
                    "jsonrpc": "2.0", "id": 2,
                    "error": [
                        "code": -32022, "message": "Unsupported protocol version",
                        "data": [
                            "supported": ["2026-07-28", "2025-11-25", "2025-06-18"],
                            "requested": "1900-01-01",
                        ],
                    ],
                ]
            ])

        out = await harness.send(
            #"{"jsonrpc":"2.0","id":3,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}"#
        )
        #expect(out.first?["error"]?["code"] == -32602)

        out = await harness.send(
            #"{"jsonrpc":"2.0","id":4,"method":"ping","params":{\#(Self.meta)}}"#)
        #expect(
            out == [
                [
                    "jsonrpc": "2.0", "id": 4,
                    "error": ["code": -32601, "message": "Method not found"],
                ]
            ])

        out = await harness.send(
            #"{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":99}}"#)
        #expect(out.isEmpty)
    }

    @Test func legacyEra() async throws {
        let labels = Mutex<[String]>([])
        let link = FakeLink { command, _ in
            command == "library.info"
                ? [
                    "id": "lib_01JD3R00000000000000000000", "name": "Main", "itemCount": 3,
                    "collectionCount": 1, "tagCount": 2, "hiddenCount": 0, "trashCount": 0,
                    "createdAt": "2026-11-13T08:00:00.000Z", "apiVersion": "0.2.0",
                    "latestCursor": ["epoch": "e1", "seq": 7],
                    "caller": [
                        "id": "cli_01JD3S00000000000000000000", "name": "Claude Code",
                        "kind": "agent", "scopes": ["read"],
                    ],
                ] : [:]
        }
        let harness = Harness(
            label: nil,
            link: { identity in
                labels.withLock { $0.append(identity.label) }
                return link
            })

        var out = await harness.send(
            #"{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"Claude Code","version":"2.0"}}}"#
        )
        #expect(
            out == [
                [
                    "jsonrpc": "2.0", "id": 0,
                    "result": [
                        "protocolVersion": "2025-11-25",
                        "capabilities": ["tools": [:], "resources": [:], "prompts": [:]],
                        "serverInfo": ["name": "squurl", "version": "1.2.3"],
                        "instructions": .string(Catalog.instructions),
                    ],
                ]
            ])

        out = await harness.send(#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#)
        #expect(out.isEmpty)

        out = await harness.send(#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#)
        #expect(out == [["jsonrpc": "2.0", "id": 1, "result": [:]]])

        out = await harness.send(
            #"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"library_info","arguments":{}}}"#
        )
        let result = try #require(out.first?["result"])
        #expect(result["resultType"] == nil && result["_meta"] == nil)
        #expect(
            result["content"]?.array?.first?["text"]
                == "The library has 3 items, 1 collection and 2 tags.")
        #expect(
            result["structuredContent"]?["you"]
                == [
                    "id": "cli_01JD3S00000000000000000000", "name": "Claude Code",
                    "scopes": ["read"],
                ])
        #expect(labels.withLock { $0 } == ["claude-code"])

        out = await harness.send(
            #"{"jsonrpc":"2.0","id":3,"method":"resources/read","params":{"uri":"squurl://items/itm_nope"}}"#
        )
        #expect(
            out == [
                [
                    "jsonrpc": "2.0", "id": 3,
                    "error": [
                        "code": -32002, "message": "Resource not found",
                        "data": ["uri": "squurl://items/itm_nope"],
                    ],
                ]
            ])

        out = await harness.send(
            #"{"jsonrpc":"2.0","id":4,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{}}}"#
        )
        #expect(out.first?["error"]?["code"] == -32600)

        // A modern request still works in the same process, statelessly.
        out = await harness.send(
            #"{"jsonrpc":"2.0","id":5,"method":"resources/read","params":{\#(Self.meta),"uri":"squurl://items/itm_nope"}}"#
        )
        #expect(out.first?["error"]?["code"] == -32602)
        #expect(out.first?["error"]?["data"] == ["uri": "squurl://items/itm_nope"])
    }

    @Test func legacyVersionIsEchoedWhenSupported() async {
        let harness = Harness(link: { _ in FakeLink() })
        let out = await harness.send(
            #"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{}}}"#
        )
        #expect(out.first?["result"]?["protocolVersion"] == "2025-06-18")
    }

    @Test func requestsBeforeInitializeNeedModernMeta() async {
        let harness = Harness(link: { _ in FakeLink() })
        var out = await harness.send(#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#)
        #expect(out.first?["error"]?["code"] == -32602)
        out = await harness.send(#"{"jsonrpc":"2.0","id":2,"method":"ping"}"#)
        #expect(out == [["jsonrpc": "2.0", "id": 2, "result": [:]]])
    }

    @Test func listsAreStaticAndCacheable() async {
        let link = FakeLink(state: .appNotRunning)
        let harness = Harness(link: { _ in link })
        let first = await harness.request("tools/list")
        _ = await harness.call("library_info")
        let second = await harness.request("tools/list", id: 2)
        #expect(first["result"] == second["result"])
        let tools = first["result"]?["tools"]?.array ?? []
        #expect(
            tools.compactMap { $0["name"]?.string } == [
                "library_info", "library_colors", "search_items", "get_items", "get_selection",
                "view_sheet",
                "view_image",
                "read_pdf",
                "find_similar",
                "list_collections",
                "list_tags", "add_items", "update_item", "organize_items", "edit_details",
                "describe_pictures", "edit_collection",
                "edit_tag", "trash_items", "restore_items", "sync_upsert", "sync_changes",
                "list_activity", "undo", "list_boards", "get_board", "view_board",
                "get_references", "edit_board",
            ])
        #expect(first["result"]?["ttlMs"] == 3_600_000)
        for name in ["prompts/list", "resources/list", "resources/templates/list"] {
            let a = await harness.request(name)
            #expect(a["result"]?["cacheScope"] == "public")
        }
        #expect(link.commands.isEmpty)
    }
}
