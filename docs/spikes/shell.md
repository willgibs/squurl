# Spike: the native shell (AppKit and WKWebView)

13 November 2026. Apple M3 Max, macOS 26.5.2, on the built-in 120 Hz display. The code is at the tag `spikes-archive`, in `spikes/shell/`.

## Question

Can an AppKit app with the interface in a WKWebView be smooth enough to build Squurl on?

## Answer

Yes, with one condition. WKWebView on macOS 26 caps main-thread rendering at 60 Hz. The private `PreferPageRenderingUpdatesNear60FPSEnabled` feature flag removes the cap (`native/Sources/SquurlShell/Host/FrameRate.swift`). If a later WebKit renames it, the app drops to 60 Hz without an error, so the app checks that it applied. CSS and Web Animations on `transform` and `opacity` run on the compositor at 120 Hz with or without the flag. The custom schemes, seeking in video, HEIC and the bridge all worked.

The risk to smoothness is not WebKit but the work the page does in one frame.

## Numbers

Other builds were running (load average 30 to 250 on 16 cores). Frame rates repeated cleanly; treat times as upper bounds.

Frame rate, `requestAnimationFrame` over 5 s, three runs each:

| setting | average fps | frames near 8 ms | frames near 17 ms |
|---|---|---|---|
| default | 60.1, 60.1, 60.1 | 0 to 1 | about 290 |
| flag off | 119.1, 119.7, 118.6 | 545 to 592 | 0 to 7 |

500 thumbnails, 400 px wide, through `squurl-media://` until every one had decoded:

| how they were inserted | JPEG | HEIC | frames over 50 ms | worst frame |
|---|---|---|---|---|
| all in one frame | 108 to 1055 ms | 391 to 589 ms | 1 to 2 | 90 to 380 ms |
| 25 per frame | 264 to 425 ms | 367 to 551 ms | 0 | 20 to 49 ms |

So the grid windows its cards and stages inserts.

Bridge, 1,000 calls:

- A page, native, page round trip is 0.10 to 0.11 ms at the median and 0.34 to 1.0 ms at the 99th percentile.
- 1,000 calls in flight finish in 12 to 17 ms.
- A 5,000-record reply costs 18 to 22 ms as an object graph and 7 to 8 ms as a JSON string. Large replies go as strings, encoded off the main thread.
