import Foundation
import SquurlIPC
import SquurlModels

/// A tool execution error: a fixed sentence for the agent (written by the shim, never from
/// library text) and the error as data (`{ code, message, retryable?, details?, issues? }`),
/// which may quote library text and so only ever appears inside `<squurl-data>`.
struct ToolError: Error, Sendable {
    var sentence: String
    var code: String
    var message: String
    var retryable: Bool?
    var details: JSON?
    var issues: JSON?

    var structured: JSON {
        var error: [String: JSON] = ["code": .string(code), "message": .string(message)]
        if let retryable { error["retryable"] = .bool(retryable) }
        if let details { error["details"] = details }
        if let issues { error["issues"] = issues }
        return ["error": .object(error)]
    }

    /// Whether the command may have run all the same: the connection ended, or the time was up, before
    /// Squurl answered. The link cannot tell that from a command that never left.
    var isWithoutAnswer: Bool {
        switch code {
        case "APP_NOT_RUNNING", "INTERNAL": true
        // The service refuses a paused client's command before it runs; a client whose access ends
        // hears of it in place of an answer.
        case "ACCESS_DENIED": details?["reason"] != "paused"
        default: false
        }
    }

    // MARK: Sentences (docs/protocols/mcp.md, "Errors")

    enum Sentence {
        static let appNotRunning =
            "Squurl is not open. Ask the user to open Squurl, then try again."
        static let noLibrary =
            "Squurl has no library open. Ask the user to look at Squurl, then try again."
        static let pairingPending =
            "Squurl needs the user to allow this agent. A prompt is showing in Squurl."
        static let notAllowed =
            "Squurl has not allowed this agent. The user can change this in Squurl Settings › Agents."
        static let noIdentity = "Set up this agent in Squurl Settings › Agents."
        static let paused = "The user has paused agent access in Squurl."
        static let scopeDenied =
            "Squurl has not given this agent permission for that. The user can change this in Squurl Settings › Agents."
        static let boardsDenied =
            "Squurl has not allowed this agent to change boards. The user can change this in Squurl Settings › Agents."
        static let boardsSpent =
            "This agent has changed as much on boards as Squurl lets it for now. Tell the user; wait before changing more."
        static let boardsNotAllowed =
            "The user has not allowed this agent to use boards. They can: Squurl Settings › Agents, Allow Boards in this agent’s menu."
        static let invalid = "Squurl refused the arguments; see the issues."
        static let notApplied = "Squurl could not apply that; see the reason."
        static let cursorExpired = "The search moved on; run it again without a cursor."
        static let locked = "Squurl is busy; try again shortly."
        static let unknownCommand =
            "This version of Squurl does not support that yet; the user may need to update Squurl."
        static let internalError = "Something went wrong in Squurl."
        static let noPicture = "Squurl could not show this board; see the reason."
        static let noSheet = "Squurl could not make this contact sheet; see the reason."
    }

    static let appNotRunning = ToolError(
        sentence: Sentence.appNotRunning, code: "APP_NOT_RUNNING", message: "Squurl is not open.",
        retryable: true)

    /// The person's disk is away, or the library is not where it was. Neither the disk's name nor a
    /// path is said to an agent.
    static func noLibrary(_ why: LibraryMissing?, message: String) -> ToolError {
        ToolError(
            sentence: why?.forAgent ?? Sentence.noLibrary, code: "APP_NOT_RUNNING",
            message: message, retryable: true,
            details: ["reason": .string(why?.rawValue ?? "library_closed")])
    }

    static let busy = ToolError(
        sentence: Sentence.locked, code: "LIBRARY_LOCKED",
        message: "Squurl is open and did not answer in time.", retryable: true)

    static let noIdentity = ToolError(
        sentence: Sentence.noIdentity, code: "ACCESS_DENIED",
        message: "This agent sent no client name and was started without --client.",
        details: ["reason": "not_paired"])

    static let paused = ToolError(
        sentence: Sentence.paused, code: "ACCESS_DENIED",
        message: "Agent access is paused in Squurl.", retryable: true,
        details: ["reason": "paused"])

    static let pairingPending = ToolError(
        sentence: Sentence.pairingPending, code: "ACCESS_DENIED",
        message: "Waiting for the user to allow this agent in Squurl.", retryable: true,
        details: ["reason": "not_paired"])

    static func refused(reason: String, message: String) -> ToolError {
        ToolError(
            sentence: Sentence.notAllowed, code: "ACCESS_DENIED", message: message,
            details: ["reason": .string(reason)])
    }

    static func scopeDenied(_ scope: String) -> ToolError {
        if scope == API.Scope.canvas.rawValue {
            return ToolError(
                sentence: Sentence.boardsDenied, code: "SCOPE_DENIED",
                message:
                    "This agent may not change boards in Squurl. The Organize level includes boards; an app set to Organize before they were part of it gets them when the user chooses Allow Boards in its menu.",
                details: ["scope": .string(scope)])
        }
        return ToolError(
            sentence: Sentence.scopeDenied, code: "SCOPE_DENIED",
            message: "This agent does not have the \(scope) permission in Squurl.",
            details: ["scope": .string(scope)])
    }

    /// Arguments the shim itself refuses, before asking the core.
    static func invalid(_ message: String, path: String = "$") -> ToolError {
        ToolError(
            sentence: Sentence.invalid, code: "INVALID", message: message,
            issues: [["path": .string(path), "message": .string(message)]])
    }

    static func invalid(issues: [ValidationIssue]) -> ToolError {
        ToolError(
            sentence: Sentence.invalid, code: "INVALID", message: "The arguments are not valid.",
            issues: .array(
                issues.map { ["path": .string($0.path), "message": .string($0.message)] }))
    }

    /// Others kept changing the board while places on it were worked out.
    static let boardBusy = ToolError(
        sentence: Sentence.notApplied, code: "CONFLICT",
        message: "Others are changing this board just now, so nothing was done. Try again shortly.",
        retryable: true, details: ["reason": "stale_rev"])

    /// `what` of the arguments would lie past the edge of the board.
    static func noRoom(_ what: String, path: String) -> ToolError {
        let message =
            "The board ends before there is room for \(what) on that side. Choose another side, or put it beside something else."
        return ToolError(
            sentence: Sentence.notApplied, code: "CONFLICT", message: message,
            details: [
                "reason": "board_full", "of": "place",
                "limit": .double(API.Limits.boardCoordMax),
            ],
            issues: [["path": .string(path), "message": .string(message)]])
    }

    /// The board could not be drawn, or its picture cannot be sent.
    static func noPicture(_ message: String) -> ToolError {
        ToolError(
            sentence: Sentence.noPicture, code: "INTERNAL", message: message, retryable: true)
    }

    /// The contact sheet cannot be sent.
    static func noSheet(_ message: String) -> ToolError {
        ToolError(sentence: Sentence.noSheet, code: "INTERNAL", message: message, retryable: true)
    }

    /// What the shim itself finds in the way of a change, before anything is changed: in the core's
    /// own code and reason, with the place in the arguments.
    static func notApplied(
        _ code: String, _ message: String, reason: String?, _ more: [String: JSON] = [:],
        path: String
    ) -> ToolError {
        var details = more
        if let reason { details["reason"] = .string(reason) }
        return ToolError(
            sentence: Sentence.notApplied, code: code, message: message,
            details: details.isEmpty ? nil : .object(details),
            issues: [["path": .string(path), "message": .string(message)]])
    }

    static func notFound(_ message: String) -> ToolError {
        ToolError(sentence: Sentence.notApplied, code: "NOT_FOUND", message: message)
    }

    /// Maps a Core API error (`ApiError` JSON) to the sentence the contract gives its code.
    static func fromCore(_ error: JSON) -> ToolError {
        let code = error["code"]?.string ?? "INTERNAL"
        let reason = error["details"]?["reason"]?.string
        // The service's own refusal, told in exactly the words the shim has always used.
        if code == "ACCESS_DENIED", reason == "paused" { return .paused }
        // A library that is missing has the code of one that is busy. Only the busy one is worth
        // another try.
        if code == "LIBRARY_LOCKED", let why = reason.flatMap(LibraryMissing.init(rawValue:)) {
            return .noLibrary(why, message: error["message"]?.string ?? why.message)
        }
        let sentence: String =
            switch code {
            case "APP_NOT_RUNNING": Sentence.appNotRunning
            case "ACCESS_DENIED": reason == "paused" ? Sentence.paused : Sentence.notAllowed
            case "SCOPE_DENIED":
                reason == "boards_not_allowed"
                    ? Sentence.boardsNotAllowed
                    : error["details"]?["scope"]?.string == API.Scope.canvas.rawValue
                        ? Sentence.boardsDenied : Sentence.scopeDenied
            case "INVALID": Sentence.invalid
            case "NOT_FOUND", "CONFLICT": Sentence.notApplied
            case "CURSOR_EXPIRED": Sentence.cursorExpired
            case "RATE_LIMITED" where reason == "board_changes": Sentence.boardsSpent
            case "LIBRARY_LOCKED", "RATE_LIMITED": Sentence.locked
            case "UNKNOWN_COMMAND": Sentence.unknownCommand
            default: Sentence.internalError
            }
        return ToolError(
            sentence: sentence, code: code,
            message: error["message"]?.string ?? "",
            retryable: error["retryable"]?.bool,
            details: error["details"], issues: error["issues"])
    }
}

/// One problem with a value, at a JSON path such as `$.ids[2]`.
struct ValidationIssue: Sendable, Hashable {
    var path: String
    var message: String
}
