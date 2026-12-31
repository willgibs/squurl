import AVFoundation
import AppKit
import SquurlModels
import SquurlShell

/// Things lifted out of their pictures: on a board, by its own key, in the open picture, and as they
/// leave the app. What is found in the pictures is what this Mac finds.
extension ShellPictures {
    static func lifted(_ walk: inout Walk, host: ShellHost) async {
        await walk.everywhere(liftedStates)
        guard walk.wants(liftedFiles) else { return }
        // Made as the app makes them for a person, who then saves, copies or drags them.
        let make = host.configuration
        let made =
            (try? await walk.page("return JSON.stringify(window.__picsIds.features);")) ?? [:]
        guard let board = (made["lifts"] as? String).flatMap(BoardID.init),
            let thing = (made["things"] as? [String])?.dropFirst().first.flatMap(ItemID.init)
        else { return walk.missing.append("\(liftedFiles): what they show was not made") }
        func write(_ name: String, _ file: () async throws -> URL?) async {
            let name = "\(name)-default"
            guard walk.wants(name) else { return }
            begin(name)
            do {
                guard let file = try await file() else {
                    throw Unready(message: "no file was made")
                }
                defer { try? FileManager.default.removeItem(at: file) }
                try await keep(file, name, in: &walk)
            } catch {
                walk.missing.append("\(name): \(error)")
                walk.undrawn.append((name, name))
            }
        }
        for (name, ground) in [("light", API.BoardBackground.light), ("dark", .dark)] {
            await write("board-lifted-out-\(name)") {
                try await make.boardPicture?(
                    API.BoardsPictureParams(id: board, scale: 2, background: ground)
                ).file
            }
        }
        await write("board-lifted-pdf-light") {
            try await make.boardPDF?(
                API.BoardsPdfParams(id: board, background: .light, credits: false), { _ in }
            ).file
        }
        await write("board-lifted-movie-light") {
            try await make.boardMovie?(
                API.BoardsMovieParams(id: board, background: .light, shape: .wide, pace: .calm),
                { _ in }
            ).file
        }
        await write("lifted-out-light") {
            try await make.lifted?(API.ItemsCutoutParams(id: thing)).file
        }
    }

    /// The files' names, without their width.
    static let liftedFiles = [
        "board-lifted-out-light", "board-lifted-out-dark", "board-lifted-pdf-light",
        "board-lifted-movie-light",
        "lifted-out-light",
    ]

    /// Keeps the file itself among the pictures, or a frame of a movie. A PDF is drawn once the app has
    /// ended (pictures.sh): in here nothing opens one.
    private static func keep(_ file: URL, _ name: String, in walk: inout Walk) async throws {
        if file.pathExtension == "mp4" {
            let frames = AVAssetImageGenerator(asset: AVURLAsset(url: file))
            let (frame, _) = try await frames.image(at: CMTime(seconds: 1, preferredTimescale: 600))
            let size = NSSize(width: frame.width, height: frame.height)
            return try walk.write(NSImage(cgImage: frame, size: size), name, size: size)
        }
        let kept = walk.folder.appending(path: "\(name).\(file.pathExtension)")
        try FileManager.default.copyItem(at: file, to: kept)
        if file.pathExtension == "png" { walk.taken.append((name, kept)) }
    }

    static let liftedStates: KeyValuePairs<String, String> = [
        "board-lifted": featureBoard(
            "F.lifts",
            """
            const node = (id) => document.querySelector(`.sq-board-page [data-node-id="${id}"]`);
            const chosen = (id) => node(id)?.matches('[aria-selected="true"]');
            const stands = (id) => !!node(id)?.matches("[data-cutout]");
            for (const id of F.liftNodes) {
              if (stands(id)) continue;
              // A lifted thing may come later in the order than its picture did: then back again.
              for (const shiftKey of [false, true]) {
                for (let i = 0; i < F.liftNodes.length && !chosen(id); i++) {
                  board.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true }));
                  await P.settle(500, 100);
                }
              }
              if (!chosen(id)) return P.done(false, "a picture could not be chosen");
              P.key("x", board);
              // Of several things all.
              if (!(await P.until(() => stands(id) || P.named(".sq-board-bar *", "Lift All"), 20000)))
                return P.done(false, "nothing was lifted out of a picture");
              if (!stands(id)) P.named(".sq-board-bar button", "Lift All").click();
              if (!(await P.until(() => stands(id), 5000))) return P.done(false, "a thing does not stand");
              await P.settle(3000, 900);
            }
            P.key("Escape", board);
            document.activeElement?.blur();
            return P.done(await P.until(() => P.all(".sq-board-page [data-cutout] img").every((i) => i.complete), 5000),
              "a lifted thing did not load");
            """),
        "focus-lifted": feature(
            """
            const id = F.things[1];
            window.__picsShown = true;
            P.emit("shell.showItem", { id });
            await P.until(() => P.all(".sq-grid [aria-selected='true']").length > 0, 5000);
            P.cmd("item.openFocused");
            const lift = () => P.named(".sq-focus-corner button", "Lift Out of Its Picture");
            if (!(await P.until(lift, 8000))) return P.done(false, "nothing can be lifted out of the open picture");
            await P.settle();
            lift().click();
            return P.done(await P.until(() => P.all(".sq-lift[data-stands]").length > 0, 20000), "nothing was lifted out");
            """),
    ]
}
