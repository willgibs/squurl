import ArgumentParser
import Foundation
import SquurlIPC
import SquurlLink
import SquurlMCP
import SquurlModels

/// `--json`, `--quiet` and `--client`, shared by the command-line subcommands.
struct GlobalOptions: ParsableArguments {
    @Flag(name: .long, help: "Print the core’s result as one JSON document.")
    var json = false

    @Flag(name: .long, help: "Print nothing on success; errors still go to standard error.")
    var quiet = false

    @Option(name: .long, help: "The command line’s credential label in Squurl. Default: cli.")
    var client = "cli"

    func validate() throws {
        guard SocketProtocol.isValidLabel(client) else {
            throw ValidationError("--client must be a label such as cli or my-script")
        }
    }

    /// The tool, connected as kind `cli` to the running app's socket.
    func cli() -> CLI {
        let link = SocketCoreLink(
            identity: LinkIdentity(label: client, name: "Command line"),
            options: .init(kind: .cli, events: []))
        return CLI(
            link: link, output: CLI.Output(json: json, quiet: quiet),
            socketProblem: CLI.socketProblem(for: .standard()))
    }
}

struct Status: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        abstract: "Say whether Squurl is open and the command line is allowed.")

    @OptionGroup var global: GlobalOptions

    func run() async throws { throw ExitCode(await global.cli().status()) }
}

struct Colors: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        abstract:
            "The library’s main colors, at most 12, ordered by how much of its pictures each fills. Each line is a color and the number of pictures that have it."
    )

    @OptionGroup var global: GlobalOptions

    func run() async throws { throw ExitCode(await global.cli().colors()) }
}

struct Pair: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        abstract: "Ask Squurl to allow the command line, and wait for your answer there.")

    @OptionGroup var global: GlobalOptions

    func run() async throws { throw ExitCode(await global.cli().pair()) }
}

struct Add: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        abstract: "Add files by path, web addresses and notes to the open library.")

    @Argument(help: "Files, or addresses starting with http:// or https://.")
    var inputs: [String] = []

    @Option(name: .long, help: "Add a note with this text (repeatable).")
    var text: [String] = []

    @Option(name: .long, help: "The title, when there is exactly one input.")
    var title: String?

    @Option(name: .long, help: "A collection, by name or id.")
    var collection: String?

    @Option(name: .long, help: "A tag, by name or id (repeatable); a new name creates the tag.")
    var tag: [String] = []

    @OptionGroup var global: GlobalOptions

    func validate() throws {
        let count = inputs.count + text.count
        guard count > 0 else { throw ValidationError("give at least one file, address or --text") }
        if title != nil && count != 1 {
            throw ValidationError("--title applies only when there is exactly one input")
        }
    }

    func run() async throws {
        let request = CLI.AddRequest(
            inputs: inputs, texts: text, title: title, collection: collection, tags: tag)
        throw ExitCode(await global.cli().add(request))
    }
}

struct Search: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        abstract: "Find items: one line per item, with its id, kind and title.")

    @Argument(
        help: ArgumentHelp(
            "Words to find, in any order.",
            discussion:
                "Each word must start a word, or be the plural or singular of one, in an item’s title, note, author, file name, source, address, tag names, the text read in its picture or what its picture shows, or of the words of its details or its description (there only a word of five letters or more finds one that it starts). Case is ignored, and so are accents in Latin, Greek, Cyrillic, Arabic and Hebrew. In Chinese, Japanese, Thai, Lao, Khmer and Myanmar, characters typed together must stand together in the item. Only white space is no filter; only punctuation finds nothing."
        ))
    var text: String?

    @Option(
        name: .long, help: "A collection, by name or id (repeatable: the item is in every one).")
    var collection: [String] = []

    @Option(name: .long, help: "A tag, by name or id (repeatable: the item has every one).")
    var tag: [String] = []

    @Option(name: .long, help: "image, gif, video, url, post, note or file (repeatable).")
    var kind: [String] = []

    @Option(name: .customLong("in"), help: ArgumentHelp(Search.scopes + "."))
    var scope: String?

    @Option(name: .long, help: ArgumentHelp(Search.colorHelp, valueName: "hex"))
    var color: String?

    @Option(name: .long, help: "At most this many items (1 to 5000). Default 50.")
    var limit = 50

    @Flag(
        name: .long,
        help:
            "When no item has every word, read color words as colors, or list the items that come closest. A line on stderr says so."
    )
    var closest = false

    @OptionGroup var global: GlobalOptions

    /// Every `ItemScope` in the contract, in its order: "library, unsorted, … or all".
    static let scopes: String = {
        let names = API.ItemScope.allCases.map(\.rawValue)
        return names.dropLast().joined(separator: ", ") + " or " + (names.last ?? "")
    }()

    static let colorHelp =
        "Only items whose picture has this color, six hex digits such as 1f6feb. The closest come first."
    static let colorProblem = "--color takes six hex digits, for example 1f6feb."

    /// Six hex digits, with or without a leading `#`, either case, as `0xRRGGBB`; else nil.
    static func rgb(_ text: String) -> Int? {
        let digits = text.hasPrefix("#") ? text.dropFirst() : Substring(text)
        guard digits.count == 6, digits.allSatisfy(\.isHexDigit) else { return nil }
        return Int(digits, radix: 16)
    }

    func validate() throws {
        let kinds = Set(API.ItemKind.allCases.map(\.rawValue))
        for value in kind where !kinds.contains(value) {
            throw ValidationError("unknown --kind \(value)")
        }
        if let scope, API.ItemScope(rawValue: scope) == nil {
            throw ValidationError("--in must be \(Search.scopes)")
        }
        if let color, Search.rgb(color) == nil { throw ValidationError(Search.colorProblem) }
        guard (1...5000).contains(limit) else { throw ValidationError("--limit must be 1 to 5000") }
    }

    func run() async throws {
        let request = CLI.SearchRequest(
            text: text, collections: collection, tags: tag, kinds: kind, scope: scope,
            color: color.flatMap(Search.rgb), limit: limit, closest: closest)
        throw ExitCode(await global.cli().search(request))
    }
}

struct Similar: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        abstract:
            "Find items whose pictures look like this item’s: one line per item, nearest first, with its distance last."
    )

    @Argument(help: "The id of the item whose picture to start from.")
    var id: String

    @Option(
        name: .long, help: "A collection, by name or id (repeatable: the item is in every one).")
    var collection: [String] = []

    @Option(name: .long, help: "A tag, by name or id (repeatable: the item has every one).")
    var tag: [String] = []

    @Option(name: .long, help: "image, gif, video, url, post, note or file (repeatable).")
    var kind: [String] = []

    @Option(name: .customLong("in"), help: ArgumentHelp(Search.scopes + "."))
    var scope: String?

    @Option(name: .long, help: ArgumentHelp(Search.colorHelp, valueName: "hex"))
    var color: String?

    @Option(name: .long, help: "At most this many items (1 to 200). Default 50.")
    var limit = 50

    @OptionGroup var global: GlobalOptions

    func validate() throws {
        let kinds = Set(API.ItemKind.allCases.map(\.rawValue))
        for value in kind where !kinds.contains(value) {
            throw ValidationError("unknown --kind \(value)")
        }
        if let scope, API.ItemScope(rawValue: scope) == nil {
            throw ValidationError("--in must be \(Search.scopes)")
        }
        if let color, Search.rgb(color) == nil { throw ValidationError(Search.colorProblem) }
        guard (1...200).contains(limit) else { throw ValidationError("--limit must be 1 to 200") }
    }

    func run() async throws {
        let request = CLI.SimilarRequest(
            id: id, collections: collection, tags: tag, kinds: kind, scope: scope,
            color: color.flatMap(Search.rgb), limit: limit)
        throw ExitCode(await global.cli().similar(request))
    }
}

struct Selected: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        abstract:
            "Print what is selected in Squurl’s window: one line per item, with its id, kind and title."
    )

    @Option(name: .long, help: "At most this many items (1 to 500). Default 100.")
    var limit = 100

    @OptionGroup var global: GlobalOptions

    func validate() throws {
        guard (1...500).contains(limit) else { throw ValidationError("--limit must be 1 to 500") }
    }

    func run() async throws { throw ExitCode(await global.cli().selected(limit: limit)) }
}

struct Show: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        abstract: "Print items as key: value lines, with the path of the file when there is one.")

    @Argument(help: "Item ids.")
    var ids: [String]

    @OptionGroup var global: GlobalOptions

    func validate() throws {
        guard !ids.isEmpty else { throw ValidationError("give at least one item id") }
        guard ids.count <= 5000 else { throw ValidationError("at most 5000 ids") }
    }

    func run() async throws { throw ExitCode(await global.cli().show(ids: ids)) }
}

struct Tag: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        abstract: "Tag items, or with --remove take the tag off them. A new name makes the tag.")

    @Argument(help: "The tag’s name or id.")
    var name: String

    @Argument(help: "Item ids.")
    var ids: [String]

    @Flag(name: .long, help: "Take the tag off instead of putting it on.")
    var remove = false

    @OptionGroup var global: GlobalOptions

    func validate() throws {
        guard !ids.isEmpty else { throw ValidationError("give at least one item id") }
        guard ids.count <= 5000 else { throw ValidationError("at most 5000 ids") }
    }

    func run() async throws {
        throw ExitCode(await global.cli().tag(name: name, ids: ids, remove: remove))
    }
}

struct Trash: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        abstract:
            "Move items to the Trash. Squurl deletes an item after \(API.Limits.trashDaysBeforeDeletion) days there.",
        discussion: "Deleting forever is done in Squurl’s window only.")

    @Argument(help: "Item ids.")
    var ids: [String]

    @OptionGroup var global: GlobalOptions

    func validate() throws {
        guard !ids.isEmpty else { throw ValidationError("give at least one item id") }
        guard ids.count <= 5000 else { throw ValidationError("at most 5000 ids") }
    }

    func run() async throws {
        throw ExitCode(await global.cli().move(ids: ids, restore: false))
    }
}

struct Restore: AsyncParsableCommand {
    static let configuration = CommandConfiguration(abstract: "Bring items back from the Trash.")

    @Argument(help: "Item ids.")
    var ids: [String]

    @OptionGroup var global: GlobalOptions

    func validate() throws {
        guard !ids.isEmpty else { throw ValidationError("give at least one item id") }
        guard ids.count <= 5000 else { throw ValidationError("at most 5000 ids") }
    }

    func run() async throws {
        throw ExitCode(await global.cli().move(ids: ids, restore: true))
    }
}

struct History: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        abstract:
            "List recent activity, newest first: time, client, command, summary and id, tab-separated."
    )

    @Option(name: .long, help: "At most this many activities (1 to 500). Default 50.")
    var limit = 50

    @Flag(name: .long, help: "Only the changes this command line made.")
    var mine = false

    @OptionGroup var global: GlobalOptions

    func validate() throws {
        guard (1...500).contains(limit) else { throw ValidationError("--limit must be 1 to 500") }
    }

    func run() async throws {
        let request = CLI.HistoryRequest(limit: limit, mine: mine)
        throw ExitCode(await global.cli().history(request))
    }
}

struct Undo: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        abstract: "Undo one change, a batch of changes, or the command line’s newest batch.")

    @Argument(help: "An id as `history` lists it: of an activity (act_…) or a batch (bat_…).")
    var id: String?

    @Option(name: .long, help: "A batch id (bat_…): every change in it.")
    var batch: String?

    @Flag(name: .long, help: "The newest batch this command line made.")
    var last = false

    @Flag(
        name: .long,
        help: "Also remove what other clients added later on top of the undone change.")
    var force = false

    @OptionGroup var global: GlobalOptions

    func validate() throws {
        let given = [id != nil, batch != nil, last].filter { $0 }.count
        guard given == 1 else {
            throw ValidationError("give exactly one of an id, --batch or --last")
        }
    }

    static func target(_ id: String) -> CLI.UndoTarget {
        id.hasPrefix("bat_") ? .batch(id) : .activity(id)
    }

    func run() async throws {
        let target: CLI.UndoTarget =
            last ? .last : batch.map { .batch($0) } ?? Self.target(id ?? "")
        throw ExitCode(await global.cli().undo(target, force: force))
    }
}
