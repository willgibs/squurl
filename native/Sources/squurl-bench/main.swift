import Foundation
import SquurlBench

// The bench's helper (native/App/scripts/bench.sh runs it; never shipped in the app):
//   squurl-bench art <folder> <count>              the first <count> pictures as JPEG files
//   squurl-bench fill <library> <count>            fill a library to <count> items (BenchWriter)
//   squurl-bench report <mode> <lines> <json>      the table, the JSON, and the exit code
//   squurl-bench memory <name=pid>...              the processes' footprint in MB, summed, and
//                                                  each named (the memory Activity Monitor shows)

let arguments = Array(CommandLine.arguments.dropFirst())
func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data("squurl-bench: \(message)\n".utf8))
    exit(64)
}

switch (arguments.first, arguments.count) {
case ("art", 3):
    guard let count = Int(arguments[2]) else { fail("count is not a number") }
    let folder = URL(fileURLWithPath: arguments[1], isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    for index in 0..<count {
        guard let data = BenchArt.jpeg(BenchArt.spec(index)) else { fail("picture \(index)") }
        let title = BenchArt.text(index).title
        try data.write(to: folder.appending(path: "\(title).jpg"))
    }
case ("fill", 3):
    guard let count = Int(arguments[2]) else { fail("count is not a number") }
    let library = URL(fileURLWithPath: arguments[1], isDirectory: true)
    let scratch = library.deletingLastPathComponent().appending(path: "fill-scratch")
    let started = ContinuousClock.now
    let added = try await BenchWriter.fill(library: library, count: count, scratch: scratch) {
        FileHandle.standardError.write(Data("squurl-bench: \($0) items\n".utf8))
    }
    try? FileManager.default.removeItem(at: scratch)
    let seconds = (ContinuousClock.now - started) / .seconds(1)
    print("added \(added) items in \(String(format: "%.1f", seconds)) s")
case ("report", 4):
    guard let mode = BenchReport.Mode(rawValue: arguments[1]) else { fail("unknown mode") }
    let text = try String(contentsOfFile: arguments[2], encoding: .utf8)
    let lines = text.split(separator: "\n").compactMap(BenchReport.Line.init)
    let result = BenchReport.make(mode: mode, lines: lines)
    print(BenchReport.table(result))
    try BenchReport.json(result).write(to: URL(fileURLWithPath: arguments[3]))
    exit(result.exitCode)
case ("memory", 2...):
    var total = 0.0
    var parts: [String] = []
    for argument in arguments.dropFirst() {
        guard let equals = argument.lastIndex(of: "="),
            let pid = pid_t(argument[equals...].dropFirst())
        else { fail("not name=pid: \(argument)") }
        var info = rusage_info_v4()
        let read = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) {
                proc_pid_rusage(pid, RUSAGE_INFO_V4, $0)
            }
        }
        // One process that cannot be read makes the whole figure unmeasured: never a part.
        guard read == 0 else { fail("\(argument[..<equals]) (pid \(pid)) could not be read") }
        let megabytes = Double(info.ri_phys_footprint) / 1_048_576
        total += megabytes
        parts.append("\(argument[..<equals]) \(String(format: "%.1f", megabytes))")
    }
    print("\(String(format: "%.1f", total))\t\(parts.joined(separator: ", "))")
default:
    fail(
        "usage: squurl-bench art <folder> <count> | fill <library> <count> | report <mode> <lines> <json> | memory <name=pid>..."
    )
}
