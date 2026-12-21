# 0001. Swift core with a web interface

Status: accepted (2026-11-13)

## Context

Squurl must feel native and smooth, run for free on the user's Mac, and let the look of the interface change quickly while it is being designed. Electron would add a whole browser to the download.

## Decision

A Swift core (`SquurlKit`, a SwiftPM package) owns data, search, ingest, intelligence, IPC and MCP. The interface is React and TypeScript with plain CSS, running in a WKWebView inside a thin AppKit app. Only the Shell target and the executables import AppKit, so the rest can compile for iPhone later. The UI talks to the core only through a `CoreClient` supplied by its host.

## Consequences

- Small download and native integrations (menus, Quick Look, drag-out, capture) without Electron.
- The same UI runs in the Mac shell, the workbench and the site demo against the mock core.
- WKWebView's smoothness (120 Hz, a large masonry grid) was the known risk, so it was measured before anything depended on it.
- Two toolchains (Swift and Node) to keep in the gate.
