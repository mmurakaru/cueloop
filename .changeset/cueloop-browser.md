---
"@cueloop/browser": minor
"@cueloop/client": minor
---

Add `@cueloop/browser`, engine-neutral browser sessions with two sandboxed adapters: WPE WebKit on Linux and installed Chrome. The experimental pixel prototype view now renders the Thread's HTML through it with the engine's sandbox on and no network, draws frames through OpenTUI's image renderable, and gains an interact mode: press `i` to send clicks, hover, scrolling and typing to the page, and `esc` to return to commenting. On Linux it uses WPE WebKit 2.54 or newer when installed and falls back to Chrome; macOS uses Chrome. `CUELOOP_BROWSER_ENGINE=chrome` or `=wpe` picks one.
