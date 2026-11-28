# @cueloop/browser

Render an HTML artifact as a stream of PNG frames and forward input to it.

The core API knows nothing about a specific browser. It owns the limits, the
session lifecycle, and frame coalescing. An engine adapter renders the page.
The first adapter drives an installed Chrome or Chromium.

## Use

```ts
import { createBrowser } from "@cueloop/browser";
import { launchChromeEngine } from "@cueloop/browser/chrome";

const browser = createBrowser(() => launchChromeEngine());
const session = await browser.open(
  { html: new TextEncoder().encode("<button>Save</button>") },
  { viewport: { width: 800, height: 600, deviceScaleFactor: 2 }, colorScheme: "dark" },
);

for await (const frame of session.frames()) {
  // frame.png, frame.viewport, frame.sequence
}

await session.dispatch({ type: "pointer-down", point: { x: 40, y: 20 }, button: "left" });
await session.dispatch({ type: "pointer-up", point: { x: 40, y: 20 }, button: "left" });
const target = await session.targetAt({ x: 40, y: 20 }); // { selector, quote, rect } or null

await browser.close();
```

- `open` takes the HTML bytes, not a path. The page is served from an isolated
  origin and every other request is refused.
- `frames()` yields the latest frame. A burst of input produces at most one
  capture in flight and one follow-up, so a slow reader never queues frames.
- `dispatch` accepts pointer, wheel, keyboard, text, and focus input in CSS
  pixels.
- `targetAt` returns the element under a point as a validated selector, a short
  text quote, and its box.

## Limits

`createBrowser(launch, { limits })` overrides `DEFAULT_BROWSER_LIMITS`: 8 MiB of
HTML, 4096 x 4096 device pixels, 4096 characters per text input, and two hours
per session. A request over a limit throws `BrowserLimitError` before any page
opens.

## The Chrome adapter

`launchChromeEngine()` finds Chrome or Chromium in the standard install
locations, or takes `executablePath`. It throws `BrowserUnavailableError` when
none is installed.

- The Chrome sandbox stays on.
- Each page gets its own off-the-record context.
- Network, WebSocket, and local-address requests are refused, permissions are
  denied, and downloads are blocked.
- `window.open` returns `null`, any popup opened another way is closed, and a
  navigation away from the artifact leaves it in place.
- A focused `<select>` takes the arrow keys, Home and End without opening its
  native picker, which a capture cannot show, so Tab moves on afterwards.
- Element lookups run in an isolated world, so page scripts cannot change them.
- `close()` has a deadline. A browser that does not exit in time is killed with
  its process group, and the temporary profile is removed.

## Write an adapter

Implement `BrowserEngine` and `EnginePage` from this package and pass a launcher
to `createBrowser`. An adapter renders the bytes it is given, captures PNGs at
the requested viewport, applies input, and answers `targetAt`.
