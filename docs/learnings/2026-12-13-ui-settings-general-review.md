# ST7 review: Settings choices that wait for the host

- A choice stored only after the host answers leaves the control on the old value meanwhile, so SegmentedControl's "same value" guard does not stop a double click: guard the pending choice yourself (Settings.tsx `askingAppearance`).
- The workbench's `__hostMock.hold` holds a host command until `release()`; that is how a test sees calls made while the host is still answering.
- In ShellSmoke, put the reset of anything app-wide (`NSApplication.shared.appearance`) in a `defer` beside `begin(...)`, so a throw in the page script cannot skip it.
