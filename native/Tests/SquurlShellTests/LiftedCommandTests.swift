import AppKit
import SquurlCore
import SquurlModels
import Synchronization
import Testing
import WebKit

@testable import SquurlShell

/// What is lifted out of a picture, copied and dragged out: a stand-in for the core, the clipboard
/// and the drag, and files in a temporary folder.
@MainActor @Suite(.timeLimit(.minutes(5))) struct LiftedCommandTests {
    let dir: TempDir
    let source = FakeDragSource()
    let effects = FakeHostEffects()
    let native: NativeCommands
    let asked = Asked()
    let id = ItemID.generate().rawValue

    final class Asked: Sendable {
        let params = Mutex<[API.ItemsCutoutParams]>([])
    }

    init() throws {
        dir = try TempDir()
        native = NativeCommands(
            webView: ShellWebView(frame: .zero, configuration: WKWebViewConfiguration()),
            resolver: MapResolver([:]), effects: effects)
        native.dragSource = source
        native.lifted = LiftedDesk(root: dir.url.appending(path: "out"))
        let folder = dir.url
        native.lifted.make = { [asked] params in
            asked.params.withLock { $0.append(params) }
            let file = folder.appending(path: "\(UUID().uuidString).png")
            // A round thing: its corners are clear.
            let image = NSImage(size: NSSize(width: 60, height: 60), flipped: false) { all in
                NSColor.red.setFill()
                NSBezierPath(ovalIn: all).fill()
                return true
            }
            let bitmap = try #require(image.tiffRepresentation.flatMap(NSBitmapImageRep.init))
            try #require(bitmap.representation(using: .png, properties: [:])).write(to: file)
            return (
                API.ItemsCutoutResult(
                    width: 60, height: 60, bytes: 1, crop: API.BoardCrop(x: 0, y: 0, w: 1, h: 1)),
                file
            )
        }
    }

    func lamp(_ at: String = #"[{"x":0.25,"y":0.5}]"#) -> String {
        #"{"id":"\#(id)","at":\#(at),"name":"Lamp / night","version":"1"}"#
    }

    @Test func oneFileServesACopyAndADragAndIsHeldByItsOwnShape() async throws {
        #expect(try await native.readyLifted(lamp()).contains(#""width":60"#))
        #expect(try await native.copyLifted(lamp()) == #"{"copied":true}"#)
        #expect(
            try await native.dragLifted(#"{"lifted":\#(lamp()),"grab":{"x":0,"y":0}}"#)
                == #"{"operation":"copy"}"#)
        let file = try #require(source.begun.first?.first?.item as? URL)
        #expect(effects.copiedFiles == [[file]])
        #expect(file.pathExtension == "png" && !file.lastPathComponent.contains("/"))
        let params = asked.params.withLock { $0 }
        #expect(params.count == 1)
        #expect(params.first?.at == [API.PicturePoint(x: 0.25, y: 0.5)])
        // Handed out, so it stays; the page lets go of it.
        _ = try await native.readyLifted("null")
        #expect(FileManager.default.fileExists(atPath: file.path(percentEncoded: false)))

        // No card behind it: where it is clear, what is under the drag shows.
        let held = DragPicture.draw(
            [DragPicture.Piece(thumbnail: NativeCommands.small(file), standsFree: true)],
            count: 1, grab: .zero, dark: false)
        let rep = try #require(held.image.representations.first as? NSBitmapImageRep)
        func alpha(_ x: CGFloat, _ y: CGFloat) -> CGFloat {
            rep.colorAt(x: Int((x - held.origin.x) * 2), y: Int((y - held.origin.y) * 2))?
                .alphaComponent ?? -1
        }
        #expect(alpha(DragPicture.free / 2, DragPicture.free / 2) == 1)
        #expect(alpha(4, 4) < 0.2)
    }

    @Test func aPageThatAsksForNoneOfAPicturesThingsIsRefused() async throws {
        for bad in [lamp("[]"), lamp(#"[{"x":2,"y":0}]"#), #"{"id":"x","name":"","version":""}"#] {
            await #expect(throws: BridgeError.badRequest("not the things of a picture")) {
                _ = try await native.copyLifted(bad)
            }
        }
        #expect(asked.params.withLock { $0.isEmpty })
    }
}
