# 0001. Swift core with a web interface

Status: accepted (2026-11-13)

## Context

Squurl must feel native and smooth, run for free on the user's Mac, and ship the interface fast enough to iterate on the look with Will. The reference product is a ~120 MB Electron app.

## Decision

A Swift core (`SquurlKit`, a SwiftPM package) owns data, search, ingest, intelligence, IPC and MCP. The interface is React, TypeScript and Tailwind running in a WKWebView inside a thin AppKit app. Only the Shell target and the executables import AppKit, so the rest can compile for iPhone later. The UI talks to the core only through a `CoreClient` supplied by its host.

## Consequences

- Small download and native integrations (menus, Quick Look, drag-out, capture) without Electron.
- The same UI runs in the Mac shell, the workbench and the site demo against the mock core.
- WKWebView smoothness (120 Hz, large masonry) is a known risk and is spiked before anything depends on it.
- Two toolchains (Swift and Node) to keep in the gate.
