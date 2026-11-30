import ArgumentParser
import Darwin
import Foundation
import SquurlLink
import SquurlMCP
import SquurlModels

struct MCP: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        commandName: SquurlMCP.name,
        abstract: "Serve Squurl's tools to an agent app over MCP (stdio).",
        discussion: """
            The agent app starts this; it connects to the running Squurl app as an agent client \
            and never opens the library itself. Standard output carries only MCP messages; \
            diagnostics go to standard error. See docs/protocols/mcp.md.
            """)

    @Option(
        name: .long,
        help:
            "This agent's label in Squurl (such as claude-code). Default: SQUURL_CLIENT, or the agent's own name."
    )
    var client: String?

    func run() async throws {
        let log: @Sendable (String) -> Void = { line in
            let text = Data((line + "\n").utf8)
            text.withUnsafeBytes { _ = Darwin.write(STDERR_FILENO, $0.baseAddress, $0.count) }
        }
        let configuration = Self.configuration(
            label: client ?? ProcessInfo.processInfo.environment["SQUURL_CLIENT"], log: log)
        let code = await SquurlMCP.run(configuration: configuration) { identity in
            SocketCoreLink(identity: identity, options: .init(kind: .agent, log: log))
        }
        throw ExitCode(code)
    }

    /// The server's configuration: `serverInfo.version` is the app's version (`AppVersion`).
    static func configuration(label: String?, log: @escaping @Sendable (String) -> Void)
        -> MCPConfiguration
    {
        MCPConfiguration(label: label, serverVersion: AppVersion.current, log: log)
    }
}
