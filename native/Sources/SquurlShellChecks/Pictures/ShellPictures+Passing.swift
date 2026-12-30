import Foundation

/// What a person sees for a moment, or once something was pressed: the ribbon in the order by color, a
/// link on its way to a picture and one that gets none, and the small panels of the bars.
extension ShellPictures {
    /// The link without a title, open, and Get Picture pressed, which this walk answers itself.
    private static func visited(_ then: String) -> String {
        body(
            """
            // The one before is over first: a second press would stop it.
            window.__picsAnswer?.({ picture: "none", titled: false });
            await P.settle(1500);
            window.__picsVisit = new Promise((answer) => { window.__picsAnswer = answer; });
            const r = await P.focus(I.linkBare);
            if (!r.ok) return r;
            const get = () => P.named("button", "Get Picture");
            if (!(await P.until(get, 4000))) return P.done(false, "no Get Picture on the link");
            P.press(get());
            \(then)
            """)
    }

    static let passingStates: KeyValuePairs<String, String> = [
        "grid-by-color-ribbon": body(
            """
            P.cmd("order.by_color");
            const strip = () => document.querySelector(".sq-color-strip:not([hidden])");
            const ribbon = () => strip()?.querySelector(".sq-color-strip-ribbon")?.style.backgroundImage;
            if (!(await P.until(() => ribbon()?.includes("gradient"), 8000))) return P.done(false, "no ribbon came");
            // Held, as a drag along it: a window that nobody sees has no focus and no pointer over it.
            const held = strip();
            held.setPointerCapture = () => {};
            const r = held.getBoundingClientRect();
            const at = (type, y) => held.dispatchEvent(new PointerEvent(type,
              { bubbles: true, cancelable: true, button: 0, clientX: r.right - 8, clientY: r.top + r.height * y }));
            window.__picsShown = true;
            at("pointerdown", 0.3);
            at("pointermove", 0.42);
            await P.settle(2000);
            return P.done(held.hasAttribute("data-held") && !!held.textContent.trim(), "the ribbon is not held at a color");
            """),
        "link-visited": visited(
            """
            await P.settle(1500);
            return { ok: true };
            """),
        "link-refused": visited(
            """
            await P.settle(600);
            window.__picsAnswer({ picture: "failed", titled: false,
              error: { code: "UNAVAILABLE", message: "", details: { reason: "timed_out" } } });
            return P.done(await P.until(() =>
              P.all(".sq-focus-page-said")[0]?.textContent.includes("took too long"), 5000), "nothing says why");
            """),
        "selection-tag": body(
            """
            const cards = P.all(".sq-grid [role=option]");
            for (const [i, card] of cards.slice(0, 3).entries())
              card.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: i > 0 }));
            const tag = () => P.named("button", "Tag");
            if (!(await P.until(tag, 4000))) return P.done(false, "no Tag in the selection bar");
            await P.settle(1000);
            P.press(tag());
            return P.done(await P.until(() => P.all(".sq-shell-tag-popover").length, 4000), "Tag drew no panel");
            """),
    ]
}
