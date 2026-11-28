# @cueloop/browser

Render an HTML artifact as a stream of PNG frames and forward input to it.

The core API knows nothing about a specific browser. It owns the limits, the
session lifecycle, and frame coalescing. An engine adapter renders the page:
one drives WPE WebKit on Linux, the other an installed Chrome or Chromium.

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

## The WPE adapter (Linux)

`launchWpeEngine()` from `@cueloop/browser/wpe` renders with WPE WebKit 2.54 or
newer through a small native helper. cueloop uses it by default on Linux and
falls back to Chrome when WPE fails to start.

- It runs on the system's WPE WebKit (the helper is compiled against it on
  first launch) or on an optional runtime root; see
  [native/wpe/README.md](./native/wpe/README.md) for packages and setup.
- The engine runs under bubblewrap with no network namespace access, and
  WebKit's own sandbox stays on around each web process.
- Each page gets its own ephemeral session; requests other than the artifact,
  popups, downloads, permissions, dialogs and navigation away are refused.
- One started web process waits for the next page, so opening a page skips
  process start. `CUELOOP_WPE_PREWARM=0` turns that off and saves about
  45 MiB.

## Choosing the engine

`CUELOOP_BROWSER_ENGINE=chrome` or `=wpe` picks the engine cueloop renders HTML
prototypes with. Unset, Linux tries WPE first and uses Chrome when no WPE
runtime starts; macOS uses Chrome.

## Write an adapter

Implement `BrowserEngine` and `EnginePage` from this package and pass a launcher
to `createBrowser`. An adapter renders the bytes it is given, captures PNGs at
the requested viewport, applies input, and answers `targetAt`.
