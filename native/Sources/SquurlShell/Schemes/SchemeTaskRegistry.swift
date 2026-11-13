import Foundation
import WebKit

/// Live scheme tasks, keyed by a token that is never reused.
///
/// Calling `didReceive` or `didFinish` on a task after WebKit called `stop` raises an
/// Objective-C exception and crashes the app, and WebKit stops media tasks all the time during
/// seeks. Background work therefore holds only a token, and every delivery goes through here,
/// which drops it once the task has stopped. A plain `ObjectIdentifier` is not enough: a freed
/// task's address can be reused by the next one.
@MainActor
final class SchemeTaskRegistry {
    typealias Token = UInt64

    private var nextToken: Token = 1
    private var tasks: [Token: any WKURLSchemeTask] = [:]
    private var tokens: [ObjectIdentifier: Token] = [:]

    func begin(_ task: any WKURLSchemeTask) -> Token {
        let token = nextToken
        nextToken += 1
        tasks[token] = task
        tokens[ObjectIdentifier(task)] = token
        return token
    }

    /// WebKit called `stop`: forget the task so nothing is ever delivered to it again.
    func stop(_ task: any WKURLSchemeTask) {
        if let token = tokens.removeValue(forKey: ObjectIdentifier(task)) {
            tasks[token] = nil
        }
    }

    func isLive(_ token: Token) -> Bool { tasks[token] != nil }

    var liveCount: Int { tasks.count }

    func respond(_ token: Token, status: Int, headers: [String: String]) {
        guard let task = tasks[token], let url = task.request.url,
            let response = HTTPURLResponse(
                url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)
        else { return }
        task.didReceive(response)
    }

    func send(_ token: Token, _ data: Data) {
        tasks[token]?.didReceive(data)
    }

    func finish(_ token: Token) {
        guard let task = tasks[token] else { return }
        task.didFinish()
        end(token, task)
    }

    func fail(_ token: Token, _ error: any Error) {
        guard let task = tasks[token] else { return }
        task.didFailWithError(error)
        end(token, task)
    }

    /// Responds with an empty body and finishes.
    func complete(_ token: Token, status: Int, headers: [String: String] = [:]) {
        var headers = headers
        headers["Content-Length"] = headers["Content-Length"] ?? "0"
        respond(token, status: status, headers: headers)
        finish(token)
    }

    private func end(_ token: Token, _ task: any WKURLSchemeTask) {
        tasks[token] = nil
        tokens[ObjectIdentifier(task)] = nil
    }
}

/// Off-main file access for the scheme handlers.
enum SchemeFileIO {
    struct Info: Sendable {
        var size: Int
    }

    /// Size of a regular file, or nil if it is missing or not a regular file.
    @concurrent
    static func info(_ url: URL) async -> Info? {
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
            attrs[.type] as? FileAttributeType == .typeRegular,
            let size = (attrs[.size] as? NSNumber)?.intValue
        else { return nil }
        return Info(size: size)
    }

    @concurrent
    static func read(_ url: URL, offset: Int, count: Int) async throws -> Data {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        try handle.seek(toOffset: UInt64(offset))
        return try handle.read(upToCount: count) ?? Data()
    }
}
