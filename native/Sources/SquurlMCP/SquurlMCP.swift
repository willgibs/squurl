import Darwin
import Foundation
import SquurlIPC

/// The `squurl mcp` entry point. The subcommand parses `--client` (or `SQUURL_CLIENT`), makes
/// the socket link, and calls `run`.
public enum SquurlMCP {
    public static let name = "mcp"

    /// Serves MCP on stdin and stdout until stdin ends; logs go to stderr. Returns the exit
    /// status: 0; 64 (usage) for a label that is not `^[a-z][a-z0-9-]{0,31}$`; 70 when standard
    /// output cannot be claimed for the protocol.
    public static func run(configuration: MCPConfiguration, link: @escaping LinkFactory) async
        -> Int32
    {
        if let label = configuration.label, !SocketProtocol.isValidLabel(label) {
            standardError(
                "squurl mcp: --client must be a lowercase label such as claude-code (a-z, 0-9, -; at most 32)"
            )
            return 64
        }
        // A client that goes away must not kill the shim mid-write.
        signal(SIGPIPE, SIG_IGN)
        let channel = claimOutput(protocol: STDOUT_FILENO, diagnostics: STDERR_FILENO)
        guard channel >= 0 else {
            standardError("squurl mcp: could not set up standard output")
            return 70
        }
        let server = MCPServer(configuration: configuration, link: link) { data in
            writeAll(channel, data)
        }
        await serve(fd: STDIN_FILENO, server: server, maxLineBytes: configuration.maxLineBytes)
        await server.finish()
        return 0
    }

    /// Reads lines from `fd` until end of file and hands each to `server`. A line longer than
    /// `maxLineBytes` is skipped as it streams and answered with one invalid-request error.
    public static func serve(fd: Int32, server: MCPServer, maxLineBytes: Int) async {
        let lines = AsyncStream<LineSplitter.Piece> { continuation in
            Thread.detachNewThread {
                var splitter = LineSplitter(maxLineBytes: maxLineBytes)
                var buffer = [UInt8](repeating: 0, count: 65_536)
                while true {
                    let n = buffer.withUnsafeMutableBytes {
                        Darwin.read(fd, $0.baseAddress, $0.count)
                    }
                    if n < 0, errno == EINTR { continue }
                    guard n > 0 else { break }
                    for piece in splitter.feed(buffer[0..<n]) { continuation.yield(piece) }
                }
                if let last = splitter.finish() { continuation.yield(last) }
                continuation.finish()
            }
        }
        for await piece in lines {
            switch piece {
            case .line(let data): server.receive(data)
            case .tooLong: server.receiveOversized()
            }
        }
    }

    static func writeAll(_ fd: Int32, _ data: Data) {
        data.withUnsafeBytes { raw in
            var offset = 0
            while offset < raw.count {
                let n = Darwin.write(fd, raw.baseAddress! + offset, raw.count - offset)
                if n < 0, errno == EINTR { continue }
                guard n > 0 else { return }
                offset += n
            }
        }
    }

    /// Keeps `fd` (standard output) for protocol messages only: returns a private duplicate for
    /// the server to write to, and points `fd` itself at `diagnostics` (standard error), so a
    /// stray `print`, a library that logs to standard output or a runtime message can never
    /// corrupt the stream the agent parses. -1 when the descriptors cannot be set up.
    static func claimOutput(protocol fd: Int32, diagnostics: Int32) -> Int32 {
        let channel = fcntl(fd, F_DUPFD_CLOEXEC, 3)
        guard channel >= 0 else { return -1 }
        fflush(stdout)
        guard dup2(diagnostics, fd) >= 0 else {
            close(channel)
            return -1
        }
        return channel
    }

    static func standardError(_ line: String) {
        writeAll(STDERR_FILENO, Data((line + "\n").utf8))
    }
}

/// Splits a byte stream into lines, never holding more than `maxLineBytes` of one line.
public struct LineSplitter: Sendable {
    public enum Piece: Sendable, Hashable {
        case line(Data)
        case tooLong
    }

    let maxLineBytes: Int
    private var current = Data()
    private var overflowing = false

    public init(maxLineBytes: Int) { self.maxLineBytes = maxLineBytes }

    public mutating func feed<Bytes: Collection<UInt8>>(_ bytes: Bytes) -> [Piece] {
        var pieces: [Piece] = []
        var rest = bytes[...]
        while !rest.isEmpty {
            let newline = rest.firstIndex(of: 0x0A)
            let chunk = rest[..<(newline ?? rest.endIndex)]
            if !overflowing {
                if current.count + chunk.count > maxLineBytes {
                    overflowing = true
                    current = Data()
                } else {
                    current.reserveRoom(forLine: maxLineBytes, adding: chunk.count)
                    current.append(contentsOf: chunk)
                }
            }
            guard let newline else { break }
            pieces.append(overflowing ? .tooLong : .line(current))
            current = Data()
            overflowing = false
            rest = rest[rest.index(after: newline)...]
        }
        return pieces
    }

    /// What is left at end of file (a last line without a newline).
    public mutating func finish() -> Piece? {
        defer {
            current = Data()
            overflowing = false
        }
        if overflowing { return .tooLong }
        return current.isEmpty ? nil : .line(current)
    }
}
