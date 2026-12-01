import ArgumentParser
import Foundation
import SquurlIPC
import SquurlLink
import SquurlMCP
import SquurlModels

/// `--json`, `--quiet` and `--client`, shared by the command-line subcommands.
struct GlobalOptions: ParsableArguments {
    @Flag(name: .long, help: "Print the core's result as one JSON document.")
    var json = false

    @Flag(name: .long, help: "Print nothing on success; errors still go to standard error.")
    var quiet = false

    @Option(name: .long, help: "The command line's credential label in Squurl. Default: cli.")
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
                "Each word must start a word of an item's title, note, author, file name, source, address, tag names or the text read in its picture. Case is ignored, and so are accents on Latin letters. Only white space is no filter; only punctuation finds nothing."
        ))
    var text: String?

    @Option(name: .long, help: "A collection, by name or id.")
    var collection: String?

    @Option(name: .long, help: "A tag, by name or id.")
    var tag: String?

    @Option(name: .long, help: "image, gif, video, url, post, note or file (repeatable).")
    var kind: [String] = []

    @Option(name: .customLong("in"), help: ArgumentHelp(Search.scopes + "."))
    var scope: String?

    @Option(name: .long, help: "At most this many items (1 to 5000). Default 50.")
    var limit = 50

    @OptionGroup var global: GlobalOptions

    /// Every `ItemScope` in the contract, in its order: "library, unsorted, … or all".
    static let scopes: String = {
        let names = API.ItemScope.allCases.map(\.rawValue)
        return names.dropLast().joined(separator: ", ") + " or " + (names.last ?? "")
    }()

    func validate() throws {
        let kinds = Set(API.ItemKind.allCases.map(\.rawValue))
        for value in kind where !kinds.contains(value) {
            throw ValidationError("unknown --kind \(value)")
        }
        if let scope, API.ItemScope(rawValue: scope) == nil {
            throw ValidationError("--in must be \(Search.scopes)")
        }
        guard (1...5000).contains(limit) else { throw ValidationError("--limit must be 1 to 5000") }
    }

    func run() async throws {
        let request = CLI.SearchRequest(
            text: text, collection: collection, tag: tag, kinds: kind, scope: scope, limit: limit)
        throw ExitCode(await global.cli().search(request))
    }
}

struct Similar: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        abstract:
            "Find items whose pictures look like this item's: one line per item, nearest first, with its distance last."
    )

    @Argument(help: "The id of the item whose picture to start from.")
    var id: String

    @Option(name: .long, help: "A collection, by name or id.")
    var collection: String?

    @Option(name: .long, help: "A tag, by name or id.")
    var tag: String?

    @Option(name: .long, help: "image, gif, video, url, post, note or file (repeatable).")
    var kind: [String] = []

    @Option(name: .customLong("in"), help: ArgumentHelp(Search.scopes + "."))
    var scope: String?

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
        guard (1...200).contains(limit) else { throw ValidationError("--limit must be 1 to 200") }
    }

    func run() async throws {
        let request = CLI.SimilarRequest(
            id: id, collection: collection, tag: tag, kinds: kind, scope: scope, limit: limit)
        throw ExitCode(await global.cli().similar(request))
    }
}
