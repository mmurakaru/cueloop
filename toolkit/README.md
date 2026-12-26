# Cueloop

Cueloop is a multiplayer agent toolkit for building malleable software.

## Run locally

From the repository root or `toolkit/`, use Node.js 24.12+ with npm on macOS or Linux. If pnpm is installed, `pnpm run dev` works from the root too.

```sh
npm run dev
```

The first launch installs dependencies, builds the workspace and opens a private browser link. Choose **Continue with ChatGPT**, **Continue with Grok** or **Skip for now**. Chat and boards work without a provider. When you sign in, Cueloop selects the provider’s default model when available, otherwise the first model listed. Open **Settings → Connect provider** to sign in later or renew access. Send a prompt directly in chat or choose **Ask agent for priorities** on a board.

The dev server listens on 127.0.0.1:4173. Keep the single-use startup link private. Development data and provider credentials persist separately under `~/.cueloop/dev`. Kundi tools run with your local permissions. Only grant prompt access to people you trust. Stop with Ctrl+C and rerun after source changes. The legacy Thread command is available from the root with `bun run dev:thread`.

## Open a workspace

From this directory, run `docker compose up --build -d`. Open [the workspace](http://127.0.0.1:4173) and paste the key from `docker compose exec workspace cueloop workspace key`. Keep the key private. The named volume stores the key, conversations and boards. Use `docker compose down` to stop the workspace and keep the data.

Select **New chat**. The first message gives it a title in the sidebar. Press Ctrl+K or ⌘K to search. Send a message with Enter or insert a line break with Shift+Enter. Type `/board Release checklist` or select **New board**. Add a card and change its status. Expand a session in the left panel to reopen a board. On a phone, use the back arrow to return to chat. Drafts stay in the tab when you change sessions. Settings stores the display theme in the browser.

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

With a provider connected, open a board and choose **Ask agent for priorities**. Inspect the proposed priorities and source. Publish the result or keep the current view. An edit invalidates the preview.

**Allow auto-publish** grants the runtime permission for one specific board revision. Run the preview again to use the grant. Revocation before completion prevents activation. Select **Priority** on a card to advance its priority. **Roll back** restores the status view. The cards and stored priorities remain available.

The host passes a JSON copy of the input to a fresh QuickJS context in a worker. The context has no host tools or network bindings. Each preview has a 12 MiB interpreter heap, a 250 ms interrupt deadline and a two-second worker timeout. The host validates the returned priorities and transition table. The browser only renders data.

## Connect an agent

For a workspace started outside the dev launcher, sign in with Kundi on the trusted host and set `CUELOOP_MODEL` to an available model before starting the workspace. In Compose, run `docker compose exec workspace node node_modules/@90percent/kundi/kundi.mjs login openai` and recreate the workspace with the model set. Send a prompt in chat. The host owns the Kundi credentials. Only the owner can approve shell requests.

Kundi tools run with the host process permissions. Use a dedicated environment for trusted users and review shell requests before approval. The preview limits apply to generated functions. They do not confine the host agent or its tools.

## Programmatic access

Run `cueloop api list --json` and `cueloop api describe board.addCard` against a running workspace. For MCP, issue a separate principal with the SDK, grant only the actions it needs and pass its connection as `CUELOOP_URL` and `CUELOOP_TOKEN` to `cueloop mcp`. The client can discover, describe and invoke methods and poll the authorized change stream.

Use `npm pack` in this directory to create a tarball. Install the tarball in a separate Node project with `npm install /path/to/archive.tgz`. The installed command is `npx cueloop workspace`. The host data directory contains credentials and must stay private.

## Arrange a workspace

Select **Split right** or **Split below** in the chat header to open another attachment. If there are no unused attachments, the owner can create a board. Drag the divider or focus it and use the arrow keys. Maximize a pane to work in it alone. Restore the panes to return to the split. Closing a pane keeps the board in the session tree.

With a provider connected and prompt access, messages go to **Agent** by default. Choose **Team** to send messages without invoking the agent. Your choice stays with the chat while the tab is open. Each board and app has its own prompt field. Share each new attachment with the people who need access.

## Build an interactive app

As the workspace owner, try “Build a two-player tic-tac-toe game.” A complete HTML response opens as an app beside the conversation. Enter “Make the background red” below the app. Ask a question in the app composer to get a reply without creating a version. The agent receives the current source and up to three recent app prompts, each limited to 500 characters. Small edits can replace matching fragments in one step. Anyone with app access can read app prompts and replies. A valid result replaces that version only if nobody else changed it first. Keep the tab open until the edit finishes.

Keep the app open and use the main chat to ask about its current state. Owner prompts include up to 32,000 characters of rendered text per open app in the session. App edits include the app's rendered text and source. Both prompts include app state when its JSON fits in 32,000 characters. Treat preview content as data you share with the model. Replies appear in the session.

Run `cueloop api call actor.list` to find the artifact ID. Run `cueloop app inspect ACTOR_ID` as the owner to read the saved source, live HTML, rendered text, app state and revision as JSON. The agent can request this command through shell approval. Keep the current version open in one owner tab. Inspection reads the DOM, including ordinary form values. To expose data such as filtered cards, define a synchronous function such as `window.cueloopState = () => ({ cards })` in the app. Return a JSON object and omit sensitive values. The inspector cannot read other JavaScript variables or canvas pixels. The preview response has a 1 MB limit.

Use **Source** to inspect the HTML. Select an earlier version and choose **Restore** to save it as the newest revision. Revisions preserve code. Each load starts a new instance, so temporary game state resets when you change versions.

Apps run inline HTML, CSS and JavaScript automatically in a sandboxed iframe with an opaque origin. Use self-contained documents up to 64,000 characters. The frame cannot access the parent DOM or owner session. External scripts, fetch, WebSockets, forms and top-level navigation are blocked. This browser sandbox does not impose CPU or memory quotas. Only open attachments from people you trust.

## Develop the workspace components

Run these commands from the toolkit directory after `npm ci`.

```sh
npm run storybook
```

Open [Storybook](http://localhost:6006) to inspect the controls, session tree, composer, cards and panes. The workspace and stories use the same React Aria components in `examples/board/ui` and the same theme. The SDK and server imports work without React.

```sh
npm run check-ui
npm run build-storybook
npx playwright install chromium --only-shell
npm run test-ui
```

The browser tests run the stories, keyboard interactions and accessibility checks. For manual checks, use Tab to move through controls, Escape to return from a dialog, and Shift+Enter to insert a line in a message. Check the phone layout, both themes and reduced motion.
