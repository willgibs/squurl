import Foundation

/// What the app asks and offers: its questions, its menus and lists, and the ends of the pages of
/// Settings, which are longer than the window. Nothing asked here is answered.
extension ShellPictures {
    private static let tools = """
        const right = (el) => {
          const r = el.getBoundingClientRect();
          el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2,
            clientX: r.left + r.width / 2, clientY: r.top + Math.min(r.height / 2, 200) }));
        };
        const cards = () => P.all(".sq-grid [role=option]");
        const choose = (n) => cards().slice(0, n).forEach((card, i) =>
          card.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: i > 0 })));
        const press = async (name, among = "button") => {
          const it = () => P.named(among, name);
          if (!(await P.until(it, 4000))) return false;
          P.press(it());
          return true;
        };
        // An unseen window has no focus, so no event tells the field that it is written in.
        const enter = (field) => {
          field.focus();
          field.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
          field.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
        };
        const opened = (what, el = "[role=dialog], [role=alertdialog], [role=menu], [role=listbox]") =>
          P.until(() => P.all(el).length, 4000).then((is) => P.done(!!is, `${what} drew nothing`));
        """

    private static func asked(_ code: String) -> String { body(tools + "\n" + code) }

    /// A page of Settings at its end.
    private static func end(of page: String) -> String {
        asked(
            """
            P.emit("shell.settings", null);
            const link = () => document.querySelector('.sq-settings-rail a[href="#\(page)"]');
            if (!(await P.until(link, 4000))) return P.done(false, "Settings did not open");
            link().click();
            await P.settle(3000);
            let el = P.all(".sq-settings-page")[0];
            while (el && !(el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY !== "visible")) el = el.parentElement;
            if (el) el.scrollTop = el.scrollHeight;
            return P.done();
            """)
    }

    /// One of the lists that About opens.
    private static func about(_ row: String) -> String {
        asked(
            """
            P.emit("shell.settings", null);
            const link = () => document.querySelector('.sq-settings-rail a[href="#about"]');
            if (!(await P.until(link, 4000))) return P.done(false, "Settings did not open");
            link().click();
            return P.done(await press("\(row)"), "no \(row) in About");
            """)
    }

    static let askingStates: KeyValuePairs<String, String> = [
        "trash-chosen": asked(
            """
            P.cmd("view.trash");
            if (!(await P.until(() => cards().length, 4000))) return P.done(false, "nothing is in the Trash");
            await P.settle();
            choose(1);
            return P.done(await P.until(() => P.named("button", "Delete Forever"), 4000), "no Delete Forever in the bar");
            """),
        "trash-asks": asked(
            """
            P.cmd("view.trash");
            if (!(await P.until(() => cards().length, 4000))) return P.done(false, "nothing is in the Trash");
            await P.settle();
            choose(1);
            if (!(await press("Delete Forever"))) return P.done(false, "no Delete Forever in the bar");
            return opened("Delete Forever");
            """),
        "trash-asks-all": asked(
            """
            P.cmd("view.trash");
            if (!(await press("Empty Trash"))) return P.done(false, "no Empty Trash");
            return opened("Empty Trash");
            """),
        "collection-new": asked(#"P.cmd("collection.new"); return opened("New Collection");"#),
        "collections-menu": asked(
            """
            P.cmd("mode.collections");
            await P.settle();
            const card = P.all(".sq-collection")[0];
            if (!card) return P.done(false, "no collection to press");
            right(card);
            return opened("a right click on a collection", "[role=menu]");
            """),
        "search-offers": asked(
            """
            P.cmd("view.search");
            if (!(await P.until(() => P.searchInput(), 4000))) return P.done(false, "no search field");
            enter(P.searchInput());
            return P.done();
            """),
        "search-typing": asked(
            """
            P.cmd("view.search");
            if (!(await P.until(() => P.searchInput(), 4000))) return P.done(false, "no search field");
            enter(P.searchInput());
            P.setValue(P.searchInput(), "tag:s");
            return P.done();
            """),
        "focus-collections": asked(
            """
            const r = await P.focus(I.picture);
            if (!r.ok) return r;
            const add = () => P.all(".sq-shell-inspector button").find((b) => b.textContent.trim() === "Collection");
            if (!add()) P.cmd("focus.inspector");
            if (!(await P.until(add, 4000))) return P.done(false, "no Collection in the Inspector");
            await P.settle();
            P.press(add());
            return opened("Collection", "[role=listbox], [role=dialog]");
            """),
        "selection-menu": asked(
            """
            if (!(await P.until(() => cards().length > 3, 4000))) return P.done(false, "no cards");
            choose(3);
            await P.settle(1500);
            right(cards()[1]);
            return opened("a right click on three", "[role=menu]");
            """),
        "settings-general-end": end(of: "general"),
        "settings-capture-end": end(of: "capture"),
        "settings-agents-end": end(of: "agents"),
        "about-licenses": about("Open-Source Licenses"),
        "about-new": about("What’s New"),
    ]
}
