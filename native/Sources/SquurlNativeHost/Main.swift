import Darwin
import Dispatch
import Foundation
import SquurlIPC

/// Chrome's native-messaging host for the Squurl extension (docs/protocols/native-host.md).
/// stdout carries only frames; every log line goes to stderr.
@main
enum Main {
    static func main() {
        signal(SIGPIPE, SIG_IGN)
        guard let output = takeProtocolOutput() else { exit(1) }
        // Chrome's first argument; later ones (a window handle on Windows) are not ours to read.
        let origin = CommandLine.arguments.dropFirst().first ?? ""
        let config = HostConfig.standard(origin: origin)
        guard ExtensionOrigins.allowed(supportFolder: config.supportFolder).contains(origin) else {
            log("refusing the caller: not a Squurl extension this app allows")
            exit(1)
        }
        exit(serve(host: NativeHost(config: config), input: 0, output: output))
    }

    /// Moves the protocol stream off descriptor 1 and points descriptor 1 at stderr, so nothing
    /// but frames can ever reach Chrome: not a stray `print`, a library's log or a crash report.
    /// The private descriptor is not inherited by anything the host might start.
    static func takeProtocolOutput(_ stdout: Int32 = 1, logs: Int32 = 2) -> Int32? {
        let output = fcntl(stdout, F_DUPFD_CLOEXEC, 3)
        guard output >= 0, dup2(logs, stdout) == stdout else { return nil }
        return output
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
                let turn = host.take(message)
                Task {
                    writer.write(await host.handle(message, turn))
                    host.finish(turn)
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
