<p align="center">
  <a href="https://cueloop.dev">
    <img src="assets/cueloop-logo.svg" width="128" height="128" alt="cueloop" />
  </a>
</p>
<p align="center">
  <a href="https://www.npmjs.com/package/cueloop"><img alt="npm" src="https://img.shields.io/npm/v/cueloop/alpha?label=npm%40alpha&style=flat-square" /></a>
  <a href="./LICENSE"><img alt="license" src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square" /></a>
</p>

# cueloop

A multiplayer agent toolkit.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/cueloop-sdk-dark.png">
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/cueloop-sdk-light.png">
  <img src=".github/assets/cueloop-sdk-light.png" alt="Cueloop SDK with Effect. Create a Thread, prompt an agent, and request a revision with anchored feedback." width="100%">
</picture>

## The primitives

- **reply**
- **plan**
- **diff**
- **review**
- **prototype**
- **refine**

## Install

```bash
curl -fsSL https://cueloop.dev/install.sh | sh
cueloop --help
```

[releases](https://github.com/mmurakaru/cueloop/releases) - [changelog](./packages/cli/CHANGELOG.md)

## Harness installation

### Claude Code

This plugin uses the experimental Claude Mod feature:

```bash
claude plugin marketplace add mmurakaru/cueloop
claude plugin install cueloop@cueloop
CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1 claude
```

To update the plugin:

```bash
claude plugin marketplace update cueloop
claude plugin update cueloop@cueloop
```

### Codex

```bash
codex plugin marketplace add mmurakaru/cueloop
codex plugin add cueloop@cueloop
```

To update the plugin:

```bash
codex plugin marketplace upgrade cueloop
```

### pi

```bash
pi install npm:@cueloop/pi
```

To update the extension:

```bash
pi update npm:@cueloop/pi
```

The pi package includes cueloop workflow skills. Use `/cueloop:plan`, `/cueloop:diff`, `/cueloop:pair`, `/cueloop:review`, `/cueloop:reply`, `/cueloop:prototype`, or `/cueloop:refine` inside pi.

## Packages

| package                                                                                        | description                                           |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| [`cueloop`](https://www.npmjs.com/package/cueloop)                                             | the CLI and TUI                                       |
| [`@cueloop/sdk`](./packages/sdk)                                                               | Promise and Effect APIs for Threads and agent prompts |
| [`@cueloop/schema`](https://www.npmjs.com/package/@cueloop/schema)                             | the Thread primitive, anchors, feedback serialization |
| [`@cueloop/daemon`](https://www.npmjs.com/package/@cueloop/daemon)                             | the session daemon and its client                     |
| [`@cueloop/client`](https://www.npmjs.com/package/@cueloop/client)                             | the review UI                                         |
| [`@cueloop/sync`](https://www.npmjs.com/package/@cueloop/sync)                                 | general-purpose sync for terminals                    |
| [`@cueloop/extension-api`](https://www.npmjs.com/package/@cueloop/extension-api)               | the typed extension contract                          |
| [`@cueloop/adapters`](https://www.npmjs.com/package/@cueloop/adapters)                         | Claude Code, pi and codex adapters                    |
| [`@cueloop/integration-obsidian`](https://www.npmjs.com/package/@cueloop/integration-obsidian) | the Obsidian vault export integration                 |
| [`@cueloop/browser`](https://www.npmjs.com/package/@cueloop/browser)                           | sandboxed HTML rendering for prototype review         |
| [`@cueloop/gateway`](./packages/gateway)                                                       | the SSH sharing gateway                               |
