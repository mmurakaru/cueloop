# Cueloop

Cueloop is a multiplayer agent toolkit for building malleable software.

## Open a workspace

From this directory, run `docker compose up --build -d`. Open [the workspace](http://127.0.0.1:4173) and paste the key from `docker compose exec workspace cueloop workspace key`. Keep the key private. The named volume stores the key, conversations and boards. Use `docker compose down` to stop the workspace and keep the data.

Select **New chat** and enter a title. Send a message with Enter or insert a line break with Shift+Enter. Type `/board Release checklist` or select **New board**. Add a card and change its status. Expand a session in the left panel to reopen a board. On a phone, use the back arrow to return to chat. Drafts stay in the tab when you change sessions. Settings stores the display theme in the browser.

**Share** creates a single-use link for an editor or viewer. A chat invitation can include the attachments present when you create the link. Review and revoke each grant from the corresponding Share dialog. Each link creates a separate identity and expires after 24 hours. An accepted grant remains active until revoked. Use a separate browser tab for each invitation. The default address works on the host machine. For remote use, provide an HTTPS reverse proxy with WebSocket support for `/socket` and open the workspace through that address before sharing.

## Run with Node.js

Use Node.js 24.12 or later. Run `npm ci`, `npm run build`, then `node bin/cueloop.js workspace`. In another terminal, run `node bin/cueloop.js workspace key`. Set `CUELOOP_HOME` to use a custom data directory. The default workspace directory is `~/.cueloop/workspace`.

Run `npm test` to install the packed toolkit in a temporary project and verify browser imports, session history, board persistence and CLI access.

## Build your own client

The browser SDK connects to a host. The server entry point registers actors and persists their state in SQLite. The sync entry point handles text updates. The Kundi entry point provides an agent executor for trusted hosts. The board command creates the [registered board](examples/board/actor.js) directly.

```js
import { createCueloop } from "@90percent/cueloop";

using client = await createCueloop({
  url: process.env.CUELOOP_URL,
  token: process.env.CUELOOP_TOKEN,
});
const chat = await client.sessions.create({ title: "Launch" });
await chat.send("Track the release here.");
const board = await client.actors.create("board", {
  sessionId: chat.id,
  initial: { title: "Release checklist" },
});
await board.call("addCard", { title: "Check the mobile layout" });
```

## Preview a board change

Open a board and choose **Preview priorities**. The local example evaluates a bundled JavaScript function with the current cards. Inspect the proposed priorities and source. Publish the result or keep the current view. An edit invalidates the preview.

**Allow auto-publish** grants the runtime permission for one specific board revision. Run the preview again to use the grant. Revocation before completion prevents activation. Select **Priority** on a card to advance its priority. **Roll back** restores the status view. The cards and stored priorities remain available.

The host passes a JSON copy of the input to a fresh QuickJS context in a worker. The context has no host tools or network bindings. Each preview has a 12 MiB interpreter heap, a 250 ms interrupt deadline and a two-second worker timeout. The host validates the returned priorities and transition table. The browser only renders data.

## Connect an agent

The local example works without credentials. For custom prompts, sign in with Kundi on the trusted host and set `CUELOOP_MODEL` to an available model before starting the workspace. In Compose, run `docker compose exec workspace node node_modules/@90percent/kundi/kundi.mjs login openai` and recreate the workspace with the model set. Use `/agent` followed by a prompt in chat. The host owns the Kundi credentials. Only the owner can approve shell requests.

Kundi tools run with the host process permissions. Use a dedicated environment for trusted users and review shell requests before approval. The preview limits apply to generated functions. They do not confine the host agent or its tools.

## Programmatic access

Run `cueloop api list --json` and `cueloop api describe board.addCard` against a running workspace. For MCP, issue a separate principal with the SDK, grant only the actions it needs and pass its connection as `CUELOOP_URL` and `CUELOOP_TOKEN` to `cueloop mcp`. The client can discover, describe and invoke methods and poll the authorized change stream.

Use `npm pack` in this directory to create a tarball. Install the tarball in a separate Node project with `npm install /path/to/archive.tgz`. The installed command is `npx cueloop workspace`. The host data directory contains credentials and must stay private.
