import Foundation
import WebKit

/// A state shows an error only where that is what it is for. A picture of a view that failed is drawn
/// as readily as any other, and nobody reads every one of several hundred: so the page is asked.
extension ShellPictures {
    /// The states that show one, and a part of its words.
    static let errorsMeant = [
        "any-app-none": "No results for",
        "file-broken": "could not be opened",
        "focus-svg-undrawn": "cannot be drawn",
        "trash-asks": "cannot be undone",
        "trash-asks-all": "cannot be undone",
    ]

    /// What stands in the page of something that went wrong, each once: an alert, the message of the
    /// panel over other apps, and any words that say so, those that are only read aloud too.
    static let errorsShown = #"""
        const wrong = /\b(could not|couldn.t|can ?not be|went wrong|failed|trying again)\b/i;
        const shown = (el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
        };
        const words = (text) => (text ?? "").replace(/\s+/g, " ").trim();
        const said = new Set();
        for (const el of document.querySelectorAll("[role=alert], .sq-any-message"))
          if (shown(el)) said.add(words(el.innerText));
        const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        while (texts.nextNode()) {
          const text = words(texts.currentNode.data);
          const el = texts.currentNode.parentElement;
          if (wrong.test(text) && el && !el.closest("[role=alert], .sq-any-message, script, style") && shown(el))
            said.add(text);
        }
        said.delete("");
        return JSON.stringify({ said: [...said] });
        """#

    /// What is wrong with `said` in a picture of `state`; nil when it is as it is meant to be.
    static func judge(_ said: [String], in state: String, meant: [String: String]) -> String? {
        let words = said.map { "“\($0)”" }.joined(separator: ", ")
        guard let one = meant[state] else {
            return said.isEmpty ? nil : "says \(words)"
        }
        if said.contains(where: { !$0.contains(one) }) {
            return "says \(words), of which only “\(one)” is meant"
        }
        return said.isEmpty ? "does not say “\(one)”, which it is there for" : nil
    }

    /// The state of a picture's name, which ends with the appearance and the width.
    static func state(of name: String) -> String {
        name.split(separator: "-").dropLast(2).joined(separator: "-")
    }
}

extension ShellPictures.Walk {
    mutating func lookForErrors(
        in web: WKWebView, _ name: String, until end: ContinuousClock.Instant
    ) async throws {
        let json = try await ShellPictures.inTime(end) {
            try await web.callAsyncJavaScript(
                ShellPictures.errorsShown, arguments: [:], in: nil, contentWorld: .page) as? String
        }
        let said = try JSONDecoder().decode(
            [String: [String]].self, from: Data((json ?? "{}").utf8))
        let state = ShellPictures.state(of: name)
        if let why = ShellPictures.judge(
            said["said"] ?? [], in: state, meant: ShellPictures.errorsMeant)
        {
            wrong.append("\(name) \(why)")
        }
    }

    /// All that is wrong though every picture was drawn; it is in `MISSING.txt` then too.
    mutating func faults() async -> [String] {
        // What the page said before this has come once it answers.
        _ = try? await page("return '{}';")
        let all = wrong + PageFaults.shared.report
        missing += all.map { "WRONG: \($0)" }
        for late in PageFaults.shared.late {
            print("pictures: sizes that settled a frame late: \(late)")
        }
        return all
    }
}
