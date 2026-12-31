import Foundation
import Testing

@testable import SquurlMCP

/// The words a fresh agent reads (server instructions, tool descriptions with every argument's
/// description, prompts) are enough to build a collection for another project and to read it
/// (docs/guides/collections-for-other-projects.md), and name nothing that is not listed.
@Suite struct AgentWordsTests {
    static func descriptions(_ schema: JSON) -> [String] {
        if let object = schema.object {
            let own = object["description"]?.string.map { [$0] } ?? []
            return own + object.values.flatMap(descriptions)
        }
        return schema.array?.flatMap(descriptions) ?? []
    }

    static func words(_ tool: Tool) -> String {
        ([tool.description] + descriptions(tool.inputSchema)).joined(separator: " ")
    }

    static var everything: [String] {
        let prompts = Catalog.promptOrder.compactMap { name -> String? in
            guard let prompt = Catalog.prompts[name] else { return nil }
            let text = prompt.text(["theme": "rings", "collection": "Rings", "system": "raindrop"])
            return text + " " + descriptions(prompt.listing).joined(separator: " ")
        }
        return [Catalog.instructions] + Catalog.tools.map(words) + prompts
    }

    /// `docs/protocols/mcp.md` quotes the server instructions word for word.
    @Test func theProtocolDocQuotesTheInstructions() throws {
        let doc = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().appending(path: "docs/protocols/mcp.md")
        let text = try String(contentsOf: doc, encoding: .utf8)
        let section = try #require(text.range(of: "\n## Server instructions\n"))
        let quoted = try #require(
            text[section.upperBound...].split(separator: "\n").first { $0.hasPrefix("> ") })
        #expect(String(quoted.dropFirst(2)) == Catalog.instructions)
    }

    @Test func nameOnlyListedTools() throws {
        let listed = Set(Catalog.tools.map(\.name))
        let values: Set = [
            "last_batch", "nearest_color", "best_match", "by_color", "by_likeness",
            "not_this", "put_back",
        ]
        let pattern = try Regex(#"\b[a-z]+(?:_[a-z]+)+\b"#)
        for text in Self.everything {
            for match in text.matches(of: pattern) {
                let name = String(text[match.range])
                #expect(listed.contains(name) || values.contains(name), "\(name) in: \(text)")
            }
        }
    }

    @Test func americanSpelling() {
        let british = [
            "colour", "summarise", "organise", "recognise", "behaviour", "cancelled", "centre",
            "favourite", "catalogue",
        ]
        for text in Self.everything {
            for word in british {
                #expect(!text.lowercased().contains(word), "\(word) in: \(text)")
            }
        }
    }

    @Test func labelsAreSearchedAndFetched() throws {
        let search = Self.words(try #require(Catalog.toolsByName["search_items"]))
        let read = "tag names, the text read in its picture or what its picture shows"
        #expect(search.contains(read), "a search's labels are not named: \(search)")
        let get = try #require(Catalog.toolsByName["get_items"]).description
        #expect(get.contains("the picture’s palette, labels and analysis state"), "\(get)")
    }

    /// Which order rules where text and a color are both given, and what the tool does without a
    /// sort, where the core would answer the newest first (`SearchConditionsTests`).
    @Test func theOrderOfASearchIsStated() throws {
        let search = try #require(Catalog.toolsByName["search_items"])
        let order = "nearest_color with a color, else best_match with text, else newest"
        #expect(search.description.contains(order), "\(search.description)")
        let sort = try #require(
            search.inputSchema["properties"]?["sort"]?["description"]?.string)
        #expect(sort.hasPrefix("Left out: \(order)."), "\(sort)")
        #expect(!sort.contains("filter."), "names what this tool does not take: \(sort)")
        // Every order it takes is explained where its name does not say it.
        for order in ["nearest_color:", "best_match:", "by_color:", "by_likeness:"] {
            #expect(sort.contains(order), "\(sort)")
        }
    }

    @Test func pagingCollectionsAndLimitsAreStated() throws {
        let search = Self.words(try #require(Catalog.toolsByName["search_items"]))
        #expect(search.contains("cursor is null"), "the last page is not explained: \(search)")
        #expect(search.contains("same limit"), "a page size is kept only if sent again: \(search)")
        #expect(search.contains("list_collections"), "where collectionId comes from: \(search)")
        let organize = Self.words(try #require(Catalog.toolsByName["organize_items"]))
        #expect(organize.contains("500 items"), "\(organize)")
        let view = Self.words(try #require(Catalog.toolsByName["view_image"]))
        #expect(view.contains("up to 8"), "\(view)")
        let get = Self.words(try #require(Catalog.toolsByName["get_items"]))
        #expect(get.contains("up to 100"), "\(get)")
    }

    /// Reads are in the activity, so an agent is told they are not undone.
    @Test func undoSaysReadsCannotBeUndone() throws {
        let undo = try #require(Catalog.toolsByName["undo"])
        #expect(
            undo.description.hasSuffix(
                " Searches and other reads are listed in the activity too, but they changed nothing, so they cannot be undone."
            ))
    }
}
