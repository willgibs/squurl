import CryptoKit
import Foundation

/// `clients.json` as Squurl wrote it before the levels named boards: the command line and one agent of
/// each level, each with the token made of its letter.
enum BeforeBoards {
    static let clients = [("cli", "A"), ("reader", "B"), ("adder", "C"), ("organizer", "D")]
    static func token(_ letter: String) -> String {
        "sqt_" + String(repeating: letter, count: 43)
    }
    static let registry = [
        #"{"agentAccess":true,"agentsPaused":false,"clients":["#,
        #"{"createdAt":"2026-12-22T11:02:19.414Z","id":"cli_01MAEPN70P1BX1DFTGBZPTJK7Y","kind":"cli","label":"cli","name":"squurl","scopes":["read","add","organize"],"setup":"manual","state":"active","tokenSha256":"\#(hash("A"))"},"#,
        #"{"createdAt":"2026-12-22T11:02:19.445Z","id":"cli_01MAEPN71NAYE7SJESR3B11WN2","kind":"agent","label":"reader","name":"Reader","scopes":["read"],"setup":"manual","state":"active","tokenSha256":"\#(hash("B"))"},"#,
        #"{"createdAt":"2026-12-22T11:02:19.455Z","id":"cli_01MAEPN71Z84R4P5RR2SM8K7G6","kind":"agent","label":"adder","name":"Adder","scopes":["read","add"],"setup":"cursor","state":"active","tokenSha256":"\#(hash("C"))"},"#,
        #"{"createdAt":"2026-12-22T11:02:19.466Z","id":"cli_01MAEPN72954GWTX0E75JVTNJP","kind":"agent","label":"organizer","name":"Organizer","scopes":["read","add","organize"],"setup":"claude_desktop","state":"active","tokenSha256":"\#(hash("D"))"}"#,
        #"],"declined":[],"version":1}"#, "\n",
    ].joined()

    private static func hash(_ letter: String) -> String {
        SHA256.hash(data: Data(token(letter).utf8)).map { String(format: "%02x", $0) }.joined()
    }

    /// Puts the file and the tokens where the service looks for them.
    static func write(to support: String) throws {
        let files = FileManager.default
        try files.createDirectory(
            atPath: support + "/credentials", withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700])
        func write(_ text: String, _ path: String) {
            _ = files.createFile(
                atPath: support + path, contents: Data(text.utf8),
                attributes: [.posixPermissions: 0o600])
        }
        write(registry, "/clients.json")
        for (label, letter) in clients {
            write(token(letter) + "\n", "/credentials/\(label).token")
        }
    }
}
