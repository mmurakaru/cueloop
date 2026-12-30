<p align="center">
  <a href="https://cueloop.dev">
    <img src="assets/cueloop-logo.svg" width="128" height="128" alt="cueloop" />
  </a>
</p>
<p align="center">
  <a href="./LICENSE"><img alt="license" src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square" /></a>
</p>

# cueloop

Multiplayer agent toolkit for building malleable software.

Start a conversation, create a board and invite your team. Ask an agent to add priorities while people edit cards. Inspect the proposed change or grant permission to publish it for a specific board revision. Roll back the view and keep the edits.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/public/landing/plan-dark-2480.webp">
  <img src="site/public/landing/plan-light-2480.webp" alt="A team discusses a launch in chat beside a shared checklist grouped by priority." width="100%">
</picture>

## Run locally

From the repository root or `toolkit/`, use Node.js 24.12+ with npm on macOS or Linux. If pnpm is installed, `pnpm run dev` works from the root too.

```sh
npm run dev
```

The first launch installs dependencies, builds the workspace and opens a private browser link. Choose **Continue with ChatGPT**, **Continue with Grok** or **Skip for now**. Chat and boards work without a provider. When you sign in, Cueloop selects the provider’s default model when available, otherwise the first model listed. Open **Settings → Connect provider** to sign in later or renew access. Send a prompt directly in chat or choose **Ask agent for priorities** on a board.

The dev server listens on 127.0.0.1:4173. Keep the single-use startup link private. Development data and provider credentials persist separately under `~/.cueloop/dev`. Kundi tools run with your local permissions. Only grant prompt access to people you trust. Stop with Ctrl+C and rerun after source changes. The legacy Thread command is available from the root with `bun run dev:thread`.

## Start a workspace

From a checkout with Docker Compose, run these commands.

```sh
cd toolkit
docker compose up --build --wait
docker compose exec workspace cueloop workspace key
```

Open [the workspace](http://127.0.0.1:4173) and paste the private owner key. Send `/board Launch checklist`, add a card and change its status. Agent actions require a [connected provider](toolkit/README.md#connect-an-agent). To invite a teammate, use **Share** and include the board. A remote teammate needs a reachable HTTPS address with WebSocket support.

Run `docker compose down` from the same directory to stop the workspace. The named volumes retain workspace data and agent credentials.

## Apps

- [Web](apps/web/) runs with `pnpm run dev`.
- [iPhone and iPad](apps/ios/) connect to the same workspace from a native SwiftUI app.

## Build a client

The [toolkit guide](toolkit/README.md) covers Node.js, Docker, the CLI, MCP, agent setup, the [web app](apps/web/) and [native iOS app](apps/ios/). To build the package from the repository root, use Node.js 24.12 or later.

```sh
cd toolkit
npm ci
npm test
npm pack
```

Install the resulting archive in your application with `npm install /path/to/archive.tgz`. Use `npx cueloop --version` in that project to check the local command.

| Import                      | Purpose                                                      |
| --------------------------- | ------------------------------------------------------------ |
| `@90percent/cueloop`        | Connect a browser or Node.js client                          |
| `@90percent/cueloop/server` | Define actors, check permissions and persist state in SQLite |
| `@90percent/cueloop/sync`   | Synchronize collaborative text                               |
| `@90percent/cueloop/kundi`  | Run an agent on a trusted host                               |

## Migrate a Thread integration

Keep existing Thread data and the workspace data directory separate. Create a session for each conversation you want to migrate. Send the relevant text and attach new actors through the client. Issue fresh invitations for each session. The toolkit does not import Thread files, credentials or grants automatically.

- **Retained** - The [sharing gateway](packages/gateway/) serves existing SSH shares. Keep its credentials and storage in place.
- **Separate installation** - The unscoped `cueloop` package, shell installer, editor plugins and `@cueloop/*` packages serve the [Thread workflow](https://github.com/mmurakaru/cueloop/blob/ac14869f819a6d845db4ffb0bcb26eec77e7d843/README.md). Both CLIs use the name `cueloop`. Use the project-local command to avoid a global command conflict.
- **Excluded from the toolkit** - The terminal reviewer, session daemon, repository watchers, browser adapter and export integrations stay outside the workspace install. Start the workspace explicitly with `npx cueloop workspace` in the project where you installed the archive.
