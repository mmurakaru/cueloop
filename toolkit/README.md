# Cueloop

Cueloop is a multiplayer agent toolkit for building malleable software.

## Open a workspace

From this directory, run `docker compose up --build -d`. Open [the workspace](http://127.0.0.1:4173) and paste the key from `docker compose exec workspace cueloop workspace key`. Keep the key private. The named volume stores the key, conversations and boards. Use `docker compose down` to stop the workspace and keep the data.

Select **New chat** and enter a title. Send a message with Enter or insert a line break with Shift+Enter. Type `/board Release checklist` or select **New board**. Add a card and change its status. Expand a session in the left panel to reopen a board. On a phone, use the back arrow to return to chat. Drafts stay in the tab when you change sessions. Settings stores the display theme in the browser.

**Share** creates a single-use link for the selected chat or board. The recipient can edit that item. Each link creates a separate identity and expires after 24 hours. An accepted grant remains active until revoked. Use a separate browser tab for each invitation. The default address works on the host machine. For remote use, provide an HTTPS reverse proxy with WebSocket support for `/socket` and open the workspace through that address before sharing.

## Run with Node.js

Use Node.js 24.12 or later. Run `npm ci`, `npm run build`, then `node bin/cueloop.js workspace`. In another terminal, run `node bin/cueloop.js workspace key`. Set `CUELOOP_HOME` to use a custom data directory. The default workspace directory is `~/.cueloop/workspace`.

Run `npm test` to install the packed toolkit in a temporary project and verify browser imports, session history, board persistence and CLI access.

## Build your own client

The browser SDK connects to a host. The server entry point registers actors and persists their state in SQLite. The sync entry point handles text updates. The Kundi entry point provides an agent executor for trusted hosts. The example workspace disables agent execution. Its board command creates the [registered board](examples/board/actor.js) directly.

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
