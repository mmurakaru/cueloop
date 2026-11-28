# WPE adapter (Linux)

The WPE adapter (`@cueloop/browser/wpe`) renders HTML artifacts with WPE WebKit
2.54 or newer through the WPEPlatform API. On Linux, cueloop uses it for HTML
prototypes when it starts, and falls back to installed Chrome when it does not;
`CUELOOP_BROWSER_ENGINE=chrome` or `=wpe` picks one engine.

## Runtime

The adapter looks for WebKit in this order:

1. A runtime root at `CUELOOP_WPE_RUNTIME` (default
   `~/.local/cueloop-wpe-runtime`), made by `setup-runtime.sh`: a separate
   Debian sid root with WPE WebKit 2.54.3 and a prebuilt helper, about 1.2 GB.
   For hosts whose distribution ships an older WebKit. Optional.
2. The system's WPE WebKit, when `pkg-config` finds `wpe-webkit-2.0` at 2.54 or
   newer with `wpe-platform-2.0`, `json-glib-1.0`, `cairo` and `libpng`. The
   helper is compiled with `cc` on first launch (a few seconds) into
   `~/.cache/cueloop/wpe-helper/<hash>/`, keyed by the helper source and the
   WebKit version, so an upgrade rebuilds it.

Neither found, or the helper fails to build or start: the engine reports
`WpeUnavailableError` and cueloop uses Chrome.

On Debian testing or unstable (WPE WebKit 2.54.3):

```sh
sudo apt install libwpewebkit-2.0-dev bubblewrap xdg-dbus-proxy gcc pkg-config \
  libjson-glib-dev libcairo2-dev libpng-dev
```

Other distributions with WPE WebKit 2.54 work the same way when their package
ships the `wpe-platform-2.0` pkg-config module. Unprivileged user namespaces
must be allowed for bubblewrap.

## Pieces

- `cueloop-wpe-helper.c` - a small GLib program that owns one WebKit web
  context and its pages. It defines three WPEPlatform classes:
  - a display with no EGL device and no DRM device, so WebKit renders into
    shared-memory buffers (Skia on the CPU);
  - a capture view whose `render_buffer` copies only the damaged rows of each
    SHM buffer into a retained frame and reports every frame and its damage;
  - a toplevel that resizes its views and stays active.
    It speaks line-delimited JSON with optional raw payloads on stdin/stdout.
    A capture whose frame has not changed reuses the last PNG; new frames are
    encoded with libpng (unfiltered rows, deflate level 6).
- `Containerfile` and `setup-runtime.sh` - build the optional runtime root,
  the helper inside it, and a font cache for the host fonts.
- `build-helper.sh` - rebuild only the runtime root's helper.

## Isolation

`launchWpeEngine()` starts the helper with bubblewrap:

- `/usr` and the few host files WebKit reads (loader cache, fonts) are
  mounted read-only, or the runtime root in their place, with fresh user, PID,
  IPC, UTS, cgroup and network namespaces, an empty home and a cleared
  environment, so the engine has no network at all and the artifact arrives
  over a pipe;
- WebKit's own bubblewrap and seccomp sandbox stays on around every web process;
- inside the page, a content filter blocks every request except the artifact,
  a dead proxy catches anything that passes it, each page has its own
  ephemeral session, popups, downloads, permissions and dialogs are refused,
  and navigation away from the artifact is ignored.

## Page open

Starting a web process (WebKit's sandbox setup and process launch) is most of
the cost of opening a page, so the helper keeps one spare page ready: a hidden
web view with its own ephemeral session and a started web process, holding an
empty document at the artifact URL. Opening a page loads the artifact into it,
a same-site navigation that keeps that process, and starts the next spare
while the page loads. Nothing but the empty document has run in a spare, and
each page still gets a fresh session and web process. Launch resolves once the
first spare is ready (capped at 2 s). The spare costs about 45 MiB PSS with a
page open; `CUELOOP_WPE_PREWARM=0` turns it off.

## Input

- Pointer, wheel and key events go to the view as WPEPlatform events; text
  goes through an input method context's `committed` signal, so emoji and
  non-ASCII text arrive whole (the page sees a `keydown` of `Unidentified`
  for it, as with an input method).
- WebKit queues button and key events and hands them to the page one at a
  time. A user script in the DOM bridge's isolated world counts them from
  document start, and the adapter waits until the page has seen every event
  it queued, so a read right after input sees its effect. The same user
  script keeps that world alive with the page; without one WebKit makes a
  fresh world for every call.
- Wheel deltas are CSS pixels; WebKit multiplies precise mouse deltas by 2.5,
  so the helper divides by that. Smooth scrolling is off, so one wheel event
  is one scroll and one frame.
- An open `<select>` menu is handled in the helper with the keyboard (arrows,
  Enter or Space, Escape). It has no visual yet.

## Tuning knobs

- `CUELOOP_WPE_EXTRA_ENV="NAME=value,..."` - extra environment for the helper
  and WebKit inside the sandbox.
- `CUELOOP_WPE_CAPTURE_QUIET_MS` (default 34) - how long a capture waits for a
  frame before it returns the retained one.
- `CUELOOP_WPE_PNG_LEVEL`, `CUELOOP_WPE_PNG_FILTERS` - libpng deflate level and
  filter mask.
- `CUELOOP_WPE_FEATURES="Identifier=1,Identifier=0"` and
  `CUELOOP_WPE_LIST_FEATURES=1` - WebKit feature flags, for experiments.
- `CUELOOP_WPE_PREWARM=0` - no spare page (see Page open).
- `CUELOOP_WPE_TRACE=1` - timing on stderr.

## Set up for development

```sh
bun test packages/browser/src/wpe                         # skips when no runtime is found
CUELOOP_BROWSER_ENGINE=wpe bun run packages/cli/src/main.ts
packages/browser/native/wpe/setup-runtime.sh             # optional runtime root: podman + bubblewrap
```
