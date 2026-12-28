import ArgumentParser
import Foundation
import SquurlMCP
import SquurlModels
import SquurlPDF

@main
struct Squurl: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        commandName: "squurl",
        abstract: "Squurl’s command-line tool.",
        version: "squurl \(AppVersion.current) (api \(API.version))",
        subcommands: [
            Status.self, Colors.self, Pair.self, Add.self, BringIn.self,
            SaveCollection.self, Search.self, Similar.self, Selected.self, Show.self,
            Tag.self,
            Trash.self, Restore.self, History.self, Undo.self, MCP.self, RPC.self,
        ])

    /// ArgumentParser prints help to standard output. An agent app reads `squurl mcp`'s
    /// standard output as protocol, so for `mcp` help and usage errors go to standard error.
    static func main() async {
        // Started by Squurl to read a PDF or to draw SVGs: then it is nothing else.
        PDFHelper.runIfAsked()
        await SVGHelper.runIfAsked()
        let arguments = Array(CommandLine.arguments.dropFirst())
        do {
            var command = try parseAsRoot(arguments)
            if var command = command as? any AsyncParsableCommand {
                try await command.run()
            } else {
                try command.run()
            }
        } catch {
            guard arguments.first == SquurlMCP.name else { exit(withError: error) }
            let message = fullMessage(for: error)
            if !message.isEmpty {
                FileHandle.standardError.write(Data((message + "\n").utf8))
            }
            Foundation.exit(exitCode(for: error).rawValue)
        }
    }
}

struct RPC: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        commandName: "rpc",
        abstract: "Call any Core API command the command line may call, as JSON.",
        discussion: """
            `squurl rpc <command> [<params-json> | -]` sends one command with the parameters \
            (a JSON object; `-` reads them from standard input) and prints the result as JSON. \
            `squurl rpc --stdio` reads one request envelope per line from standard input and \
            writes one response envelope per line, on one connection. Squurl decides what the \
            command line may do; deleting forever is not among it.

            With `--library <dir>`, `--stdio` is instead a development and test host, not for \
            everyday use: it opens the library’s database directly, holding its lock while it \
            runs, and trusts the client identities it is told. Debug builds only; release \
            builds refuse it.

            One process serves one library and multiplexes sessions, one line per message:

              open <session> {"name": ..., "kind": ..., "scopes": [...], "id"?: ..., \
            "allowedCommands"?: [...], "fileRoots"?: [...]}
              req <session> <request envelope>
              close <session>

            and writes `opened`, `failed`, `res`, `evt` and `closed` lines. Logs go to \
            stderr. Closing stdin ends the process. The library is created when <dir> does \
            not exist.
            """)

    @Argument(help: "A command name, such as library.info.")
    var command: String?

    @Argument(help: "The parameters as a JSON object, or - to read them from standard input.")
    var params: String?

    @Flag(name: .long, help: "Read request envelopes, one per line, from standard input.")
    var stdio = false

    @Option(name: .long, help: "Tests only: the library folder (created when missing).")
    var library: String?

    @Flag(
        name: .long,
        help:
            "Download url inputs from the conformance fake (media.squurl.test fixtures), never the network."
    )
    var fakeFetch = false

    @Option(
        name: .long,
        help:
            "The conformance clock: this file holds milliseconds to add to the real time (absent: none)."
    )
    var fakeClock: String?

    @Option(
        name: .long,
        help:
            "Also serve the app-level service on a socket in this folder (clients.json, credentials/, run/core.sock)."
    )
    var service: String?

    @Option(name: .long, help: "With --service: the one extension origin the service accepts.")
    var extensionOrigin: String?

    @OptionGroup var global: GlobalOptions

    func validate() throws {
        if library != nil {
            guard stdio else { throw ValidationError("only --stdio is supported") }
            guard command == nil else { throw ValidationError("--library takes no command") }
            return
        }
        guard service == nil, extensionOrigin == nil, fakeClock == nil, !fakeFetch else {
            throw ValidationError("--service, --fake-fetch and the like need --library")
        }
        if stdio {
            guard command == nil else { throw ValidationError("--stdio takes no command") }
        } else if command == nil {
            throw ValidationError("give a command name, or --stdio")
        }
    }

    func run() async throws {
        if let library {
            #if DEBUG
                let code = await RPCHost.run(
                    library: URL(fileURLWithPath: library), fakeFetch: fakeFetch,
                    fakeClock: fakeClock.map { URL(fileURLWithPath: $0) },
                    service: service.map { URL(fileURLWithPath: $0) },
                    extensionOrigin: extensionOrigin)
                throw ExitCode(code)
            #else
                FileHandle.standardError.write(
                    Data(
                        "squurl rpc --stdio --library is for debug builds only: it opens the database directly and trusts the identities it is told.\n"
                            .utf8))
                throw ExitCode(2)
            #endif
        }
        let cli = global.cli()
        if stdio { throw ExitCode(await cli.rpcStream { readLine() }) }
        let text: String?
        if params == "-" {
            text = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)
        } else {
            text = params
        }
        let parsed: [String: Any]
        do throws(CLI.Failure) {
            parsed = try CLI.rpcParams(text)
        } catch {
            throw ExitCode(cli.report(error))
        }
        throw ExitCode(await cli.rpc(command: command ?? "", params: parsed))
    }
}
