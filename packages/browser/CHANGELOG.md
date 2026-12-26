# @cueloop/browser

## 0.1.0-alpha.126

### Patch Changes

- [#775](https://github.com/mmurakaru/cueloop/pull/775) [`0eac78e`](https://github.com/mmurakaru/cueloop/commit/0eac78e328e68b016ad4c32326f94d31d7fe471e) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Update OpenTUI, TanStack Virtual and Puppeteer.

- [#804](https://github.com/mmurakaru/cueloop/pull/804) [`1758b9d`](https://github.com/mmurakaru/cueloop/commit/1758b9d34cb8339f8d8640cfcca7c3fdd4d7cbf9) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Update Puppeteer, Zustand and the MCP server SDK.

## 0.1.0-alpha.125

No changes in this release.

## 0.1.0-alpha.124

### Patch Changes

- [#771](https://github.com/mmurakaru/cueloop/pull/771) [`e2682cd`](https://github.com/mmurakaru/cueloop/commit/e2682cd47f4fd4024d6dcdcf4659045a9ac5a4c4) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Update OpenTUI, TanStack Virtual, Chord, pi AI, pi durable, Puppeteer, the MCP server, Zero and Postgres.

## 0.1.0-alpha.123

### Patch Changes

- [#752](https://github.com/mmurakaru/cueloop/pull/752) [`5186f8e`](https://github.com/mmurakaru/cueloop/commit/5186f8e46011e7471f0ed9dd37f808bf33da0fe4) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Update effect, Valibot, the Valibot JSON Schema converter, postgres and @pierre/diffs.
  Update OpenTUI, TanStack Virtual, Chord, pi AI and pi durable.

## 0.1.0-alpha.122

### Patch Changes

- [#729](https://github.com/mmurakaru/cueloop/pull/729) [`b0be001`](https://github.com/mmurakaru/cueloop/commit/b0be0014bfa2f04b052d791780ffef28570752ed) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Update Chord, pi, Puppeteer, OpenTUI, virtual-core, Pierre Diffs, and Effect dependencies.

## 0.1.0-alpha.121

No changes in this release.

## 0.1.0-alpha.120

### Minor Changes

- [#698](https://github.com/mmurakaru/cueloop/pull/698) [`3e4353b`](https://github.com/mmurakaru/cueloop/commit/3e4353ba9c80add6112886c57b2939d4e7571570) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Add `@cueloop/browser`, engine-neutral browser sessions with two sandboxed adapters: WPE WebKit on Linux and installed Chrome. The experimental pixel prototype view now renders the Thread's HTML through it with the engine's sandbox on and no network, draws frames through OpenTUI's image renderable, and gains an interact mode: press `i` to send clicks, hover, scrolling and typing to the page, and `esc` to return to commenting. On Linux it uses WPE WebKit 2.54 or newer when installed and falls back to Chrome; macOS uses Chrome. `CUELOOP_BROWSER_ENGINE=chrome` or `=wpe` picks one.
