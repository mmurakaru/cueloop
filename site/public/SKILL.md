---
name: cueloop
description: Discover and call methods on a Cueloop multiplayer server.
---

# cueloop

Connect with a scoped credential supplied by the host. Keep tokens and invitation fragments private.

1. Use `cueloop_list` to discover available methods.
2. Use `cueloop_describe` to inspect parameters, examples and permissions.
3. Call `cueloop_call` with the method and params.
4. Save the operation ID before submitting a write and reuse it only for identical retries.
5. Subscribe to `actor.changed` through MCP Events or call `events.list`.

Stop on access denial. Ask the owner for the specific action required. Read https://www.cueloop.dev/docs/reference/vcs-extensions/ for connection details.
