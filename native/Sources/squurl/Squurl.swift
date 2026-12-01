import ArgumentParser
import Foundation
import SquurlMCP
import SquurlModels

@main
struct Squurl: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        commandName: "squurl",
        abstract: "Squurl's command-line tool.",
        version: "squurl \(AppVersion.current) (api \(API.version))",
        subcommands: [
            Status.self, Pair.self, Add.self, Search.self, Similar.self, MCP.self, RPC.self,
        ])

    /// ArgumentParser prints help to standard output. An agent app reads `squurl mcp`'s
    /// standard output as protocol, so for `mcp` help and usage errors go to standard error.
    static func main() async {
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
        abstract: "Serve the Core API over standard input and output (development and tests).",
        discussion: """
            A development and test host, not for everyday use: it opens the library's database \
            directly, holding its lock while it runs, and trusts the client identities it is \
            told. Debug builds only; release builds refuse it.

            One process serves one library and multiplexes sessions, one line per message:

              open <session> {"name": ..., "kind": ..., "scopes": [...], "id"?: ..., \
            "allowedCommands"?: [...], "fileRoots"?: [...]}
              req <session> <request envelope>
              close <session>

            and writes `opened`, `failed`, `res`, `evt` and `closed` lines. Logs go to \
            stderr. Closing stdin ends the process. The library is created when <dir> does \
            not exist.
            """)

    @Flag(name: .long, help: "Speak the line protocol on standard input and output.")
    var stdio = false

    @Option(name: .long, help: "The library folder (created when missing).")
    var library: String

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

    func validate() throws {
        guard stdio else { throw ValidationError("only --stdio is supported") }
    }

    func run() async throws {
        #if DEBUG
            let code = await RPCHost.run(
                library: URL(fileURLWithPath: library), fakeFetch: fakeFetch,
                fakeClock: fakeClock.map { URL(fileURLWithPath: $0) },
                service: service.map { URL(fileURLWithPath: $0) }, extensionOrigin: extensionOrigin)
            throw ExitCode(code)
        #else
            FileHandle.standardError.write(
                Data(
                    "squurl rpc --stdio --library is for debug builds only: it opens the database directly and trusts the identities it is told.\n"
                        .utf8))
            throw ExitCode(2)
        #endif
    }
}
