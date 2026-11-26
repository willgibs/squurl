import Darwin
import Dispatch
import Foundation

/// Chrome's native-messaging host for the Squurl extension (docs/protocols/native-host.md).
/// stdout carries only frames; every log line goes to stderr.
@main
enum Main {
    static func main() {
        signal(SIGPIPE, SIG_IGN)
        let origin = CommandLine.arguments.dropFirst().first ?? ""
        guard ExtensionOrigins.allowed().contains(origin) else {
            log("refusing caller \(origin.isEmpty ? "(none)" : origin): not a Squurl extension")
            exit(1)
        }
        exit(serve(host: NativeHost(config: .standard(origin: origin)), input: 0, output: 1))
    }

    /// Reads frames until the port closes, answering each on its own task, so requests are
    /// pipelined. Returns the exit status: 0 at end of input, 1 for a broken stream.
    static func serve(host: NativeHost, input: Int32, output: Int32) -> Int32 {
        let writer = FrameWriter(fd: output)
        let running = DispatchGroup()
        var status: Int32 = 0
        loop: while true {
            switch Framing.read(from: input) {
            case .message(let message):
                running.enter()
                Task {
                    writer.write(await host.handle(message))
                    running.leave()
                }
            case .end:
                break loop
            case .broken(let why):
                log("broken input: \(why)")
                status = 1
                break loop
            }
        }
        // Answers still being made get a moment; then the socket closes and the host exits.
        _ = running.wait(timeout: .now() + 1)
        let closed = DispatchSemaphore(value: 0)
        Task {
            await host.close()
            closed.signal()
        }
        _ = closed.wait(timeout: .now() + 0.5)
        return status
    }

    static func log(_ line: String) {
        FileHandle.standardError.write(Data("SquurlNativeHost: \(line)\n".utf8))
    }
}
