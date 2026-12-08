import Foundation
import SquurlBench

// The bench's helper (native/App/scripts/bench.sh runs it; never shipped in the app):
//   squurl-bench art <folder> <count>              the first <count> pictures as JPEG files
//   squurl-bench fill <library> <count>            fill a library to <count> items (BenchWriter)
//   squurl-bench report <mode> <lines> <json>      the table, the JSON, and the exit code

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
default:
    fail(
        "usage: squurl-bench art <folder> <count> | fill <library> <count> | report <mode> <lines> <json>"
    )
}
