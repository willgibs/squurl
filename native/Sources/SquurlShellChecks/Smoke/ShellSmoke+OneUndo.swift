import SquurlShell
import WebKit

/// What a person does in one go is undone in one go, by the real core: a drop too large for one call
/// goes in with two, and Undo in the menu bar takes all of it back with one.
extension ShellSmoke {
    private static let oneUndoMilliseconds = 30_000

    static func checkOneUndo(_ host: ShellHost, _ check: (String, Bool, String) -> Void)
        async throws
    {
        let done = try await evaluate(in: host, oneUndoChecks, ["ceiling": oneUndoMilliseconds])
        func text(_ key: String) -> String { done[key].map { "\($0)" } ?? "?" }
        let late = (done["timedOut"] as? [String] ?? []).joined(separator: ", ")
        check(
            "201 links dropped at once: one Undo takes them back, one Redo brings them again",
            done["counts"] as? String == "201, 0, 201, 0"
                && done["calls"] as? String == "2 to add, 3 to undo and redo",
            "\(text("counts")); \(text("calls"))" + (late.isEmpty ? "" : "; timed out: \(late)"))
    }

    private static let oneUndoChecks = #"""
        const out = { timedOut: [] };
        const end = Date.now() + ceiling;
        const { client, host } = window.__squurlBoot;
        const call = client.call;
        const count = async () => (await call.call(client, "library.info", {})).itemCount;
        const before = await count();
        const counts = [];
        // What the library holds beyond what it did, once it holds that many or the time is up.
        const settles = async (more, name) => {
          while ((await count()) !== before + more && Date.now() < end) {
            await new Promise((r) => setTimeout(r, 50));
          }
          const now = (await count()) - before;
          if (now !== more) out.timedOut.push(name);
          counts.push(now);
        };
        const menu = (command) => window.squurlBridge._deliver(
          JSON.stringify([["shell.menuCommand", JSON.stringify({ command })]]));
        // Until the interface has its answer and offers the next step.
        const answered = async (command, times) => {
          while (!(sent.get(command)?.done >= times) && Date.now() < end) {
            await new Promise((r) => setTimeout(r, 20));
          }
          await new Promise((r) => setTimeout(r, 0));
        };
        const sent = new Map();
        client.call = async (command, ...rest) => {
          const about = sent.get(command) ?? { asked: 0, done: 0 };
          sent.set(command, about);
          about.asked++;
          try {
            return await call.call(client, command, ...rest);
          } finally {
            about.done++;
          }
        };
        // The shell names what a drop from outside carries; nothing was dragged here, so for this
        // one drop the addresses are given in its place.
        const drop = host.intake.drop;
        const links = Array.from({ length: 201 }, (_, i) => ({ url: `https://example.com/undo/${i}` }));
        host.intake.drop = async () => ({ paths: [], links });
        try {
          const dataTransfer = new DataTransfer();
          dataTransfer.setData("text/uri-list", links[0].url);
          for (const type of ["dragenter", "dragover", "drop"]) {
            document.querySelector(".sq-shell-grid").dispatchEvent(
              new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
          }
          await settles(201, "the links added");
          await answered("items.add", 2);
          menu("history.undo");
          await settles(0, "the undo");
          await answered("history.undo", 1);
          menu("history.redo");
          await settles(201, "the redo");
          await answered("history.undo", 2);
          menu("history.undo");
          await settles(0, "the undo of the redo");
          await answered("history.undo", 3);
          out.calls = `${sent.get("items.add")?.asked} to add, `
            + `${sent.get("history.undo")?.asked} to undo and redo`;
        } finally {
          host.intake.drop = drop;
          client.call = call;
        }
        out.counts = counts.join(", ");
        return JSON.stringify(out);
        """#
}
