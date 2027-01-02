# @cueloop/schema

## 0.1.0-alpha.126

No changes in this release.

## 0.1.0-alpha.125

No changes in this release.

## 0.1.0-alpha.124

### Minor Changes

- [#772](https://github.com/mmurakaru/cueloop/pull/772) [`0dc0460`](https://github.com/mmurakaru/cueloop/commit/0dc0460cc7489d5d3d2a510ee17da0684227a3df) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Use Kundi for new Thread agent sessions and preserve existing pi and fx sessions.
  Allow owners to import a Thread into a sync workspace through Promises or Effect.

## 0.1.0-alpha.123

### Patch Changes

- [#754](https://github.com/mmurakaru/cueloop/pull/754) [`dacafe0`](https://github.com/mmurakaru/cueloop/commit/dacafe0d0e706b64e0d0bd75a44be1201e47fe6d) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Resolve comments faster in large reviews when the quote and its surrounding text match at the saved position.

## 0.1.0-alpha.122

No changes in this release.

## 0.1.0-alpha.121

No changes in this release.

## 0.1.0-alpha.120

No changes in this release.

## 0.1.0-alpha.119

No changes in this release.

## 0.1.0-alpha.118

No changes in this release.

## 0.1.0-alpha.117

No changes in this release.

## 0.1.0-alpha.116

### Patch Changes

- [#652](https://github.com/mmurakaru/cueloop/pull/652) [`3d04a30`](https://github.com/mmurakaru/cueloop/commit/3d04a30d95198c59d5334dcebf4fc2ee45410e59) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Add authorized collaborative plan editing with durable text operations, recoverable local drafts, and an experimental terminal editor.

## 0.1.0-alpha.115

No changes in this release.

## 0.1.0-alpha.114

No changes in this release.

## 0.1.0-alpha.113

No changes in this release.

## 0.1.0-alpha.112

No changes in this release.

## 0.1.0-alpha.111

No changes in this release.

## 0.1.0-alpha.110

No changes in this release.

## 0.1.0-alpha.109

No changes in this release.

## 0.1.0-alpha.108

No changes in this release.

## 0.1.0-alpha.107

No changes in this release.

## 0.1.0-alpha.106

No changes in this release.

## 0.1.0-alpha.105

No changes in this release.

## 0.1.0-alpha.104

### Minor Changes

- [#573](https://github.com/mmurakaru/cueloop/pull/573) [`d972348`](https://github.com/mmurakaru/cueloop/commit/d9723485ebf595ce927ebf3fa4e2eb762bbe1b30) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Make new Thread model and reasoning effort defaults configurable in Settings and TOML. Prefer GPT-6.1 Sol at medium effort for pi and Grok 4.7 at medium effort for fx, and preserve restored conversation choices.

  Show the harness, provider or subscription, model and supported reasoning effort in the Thread footer.

- [#573](https://github.com/mmurakaru/cueloop/pull/573) [`d972348`](https://github.com/mmurakaru/cueloop/commit/d9723485ebf595ce927ebf3fa4e2eb762bbe1b30) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Include a validated snapshot of the visible conversation when publishing a Thread, so shares of empty artifacts show their conversation. Preserve collaborator annotations on the original artifact and restrict the sidebar Thread actions menu to local owners.

## 0.1.0-alpha.103

### Minor Changes

- [#567](https://github.com/mmurakaru/cueloop/pull/567) [`371d2b9`](https://github.com/mmurakaru/cueloop/commit/371d2b96e4c272b378fbac04d694db377a0b0f2b) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Add owner-controlled pi/fx switching with durable execution and continuation handoffs in Thread settings and CLI selection. Bundle subscription OAuth flows into native binaries and display failed model requests in Threads. Preserve fx dispatch receipts and progress across restarts without repeating uncertain external effects.

## 0.1.0-alpha.102

No changes in this release.

## 0.1.0-alpha.101

### Minor Changes

- [#561](https://github.com/mmurakaru/cueloop/pull/561) [`5498727`](https://github.com/mmurakaru/cueloop/commit/54987277ce52b78aaae7f9f4130a9edb1fd8a730) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Add owner-hosted durable Thread conversations and opt-in agent messages for shared Threads. Persist collaborator requests at the gateway, reconnect to the owner's daemon without duplicate acceptance, and show Owner offline while execution is unavailable. Keep model credentials and workspace execution on the owner machine.

## 0.1.0-alpha.100

### Patch Changes

- [#559](https://github.com/mmurakaru/cueloop/pull/559) [`d8fb343`](https://github.com/mmurakaru/cueloop/commit/d8fb343060e60eae362b8363a6566b8bc079be12) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Keep interface bodies free of comments and consolidate sharing on per-link metadata. Remove scalar sharing fields, obsolete socket methods, and compatibility helpers; use link policy and ownership consistently in CLI, TUI, and gateway flows.

## 0.1.0-alpha.99

### Minor Changes

- [#557](https://github.com/mmurakaru/cueloop/pull/557) [`34353cf`](https://github.com/mmurakaru/cueloop/commit/34353cfc947bc49ef5e250abe921960c326f73c6) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Expose a reusable daemon SDK with a scoped Effect service, typed transport failures,
  receipt-backed review messages and agent prompts, and reconnecting subscriptions.
  Preserve accepted operation identities after lost responses and daemon restarts.

## 0.1.0-alpha.98

### Minor Changes

- [#545](https://github.com/mmurakaru/cueloop/pull/545) [`5f8d2b0`](https://github.com/mmurakaru/cueloop/commit/5f8d2b0ac9d0251372ed05ea5243a8a0cf337700) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Add experimental.thread_agent-gated, local-owner harness replies inside the existing Thread document, with Control Enter submission mirrors, plain final-line prompts with blinking continuation cursors, comments on selected text, empty Thread creation, model and reasoning controls, cueloop tools, and resumable local sessions.

  Keep fx skill-catalog and skill-discovery startup notices out of new Thread conversations.

### Patch Changes

- [#545](https://github.com/mmurakaru/cueloop/pull/545) [`5f8d2b0`](https://github.com/mmurakaru/cueloop/commit/5f8d2b0ac9d0251372ed05ea5243a8a0cf337700) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Route harness diagnostics into bounded private logs outside Thread history. Support ACP session notices and pi typed output normalization, and preserve errors sharing a legacy fx startup message ID.

## 0.1.0-alpha.97

No changes in this release.

## 0.1.0-alpha.96

No changes in this release.

## 0.1.0-alpha.95

No changes in this release.

## 0.1.0-alpha.94

No changes in this release.

## 0.1.0-alpha.93

No changes in this release.

## 0.1.0-alpha.92

No changes in this release.

## 0.1.0-alpha.91

No changes in this release.

## 0.1.0-alpha.90

No changes in this release.

## 0.1.0-alpha.89

No changes in this release.

## 0.1.0-alpha.88

No changes in this release.

## 0.1.0-alpha.87

No changes in this release.

## 0.1.0-alpha.86

### Minor Changes

- [#511](https://github.com/mmurakaru/cueloop/pull/511) [`5881bb2`](https://github.com/mmurakaru/cueloop/commit/5881bb28f35b0eba32495b625e233ff0615d73e4) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Add an agent-driven pull-request review workflow with configurable skills and workspaces, line-anchored findings, explicit GitHub publishing, PR refresh state, and self-hosted severity badges.

  Keep the welcome screen version tied to the published client package.

## 0.1.0-alpha.85

No changes in this release.

## 0.1.0-alpha.84

### Minor Changes

- [#505](https://github.com/mmurakaru/cueloop/pull/505) [`b5f43e5`](https://github.com/mmurakaru/cueloop/commit/b5f43e5adaa95275420e474281c122826ad91acb) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Add non-resolving Comment messages and exact character Cut/restore behavior.

  Keep held marks moving at viewport edges, preserve their visual column across
  vertical keyboard movement, center empty project panels, and remove success
  toasts from edit actions. Point pi version mismatches at its extension update
  command and streamline the installation, harness, Thread, and sharing docs.

## 0.1.0-alpha.83

No changes in this release.

## 0.1.0-alpha.82

No changes in this release.

## 0.1.0-alpha.81

No changes in this release.

## 0.1.0-alpha.80

No changes in this release.

## 0.1.0-alpha.79

No changes in this release.

## 0.1.0-alpha.78

## 0.1.0-alpha.77

## 0.1.0-alpha.76

## 0.1.0-alpha.75

## 0.1.0-alpha.74

## 0.1.0-alpha.73

## 0.1.0-alpha.72

## 0.1.0-alpha.71

## 0.1.0-alpha.70

## 0.1.0-alpha.69

## 0.1.0-alpha.68

## 0.1.0-alpha.67

### Minor Changes

- [#343](https://github.com/mmurakaru/cueloop/pull/343) [`cda40b3`](https://github.com/mmurakaru/cueloop/commit/cda40b31f22f21eb6105d9e2a9a7fe217c37967c) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Sharpen the sidebar and header. Long thread titles fade to a clean right-edge mask instead of wrapping; hovering or selecting a thread reveals a kebab that opens an inline pin / rename / delete menu, pinning lifts the thread into a Pinned section at the top, and a thread can be renamed through a new daemon title command. The header is one segmented bar that mirrors the open thread's name with the owner's Edit and Share beside it, and the diff pane reads as a flat editor surface without its own frame.

## 0.1.0-alpha.66

### Minor Changes

- [#336](https://github.com/mmurakaru/cueloop/pull/336) [`8889294`](https://github.com/mmurakaru/cueloop/commit/88892948ecbc37caf94e9ef01a5d53750afc2364) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Reshape the review surface into an edgy app shell. The sidebar groups reviews into Projects and Threads keyed by a location-proof repo identity that survives moving or re-cloning the repo, and jumps between threads beside the thread view. The thread footer carries the repo and branch with a send-message control, brand-purple accents and nerd-font icons run throughout, and `cueloop dev` opens the TUI on an isolated home seeded with example threads.

## 0.1.0-alpha.65

### Minor Changes

- [#327](https://github.com/mmurakaru/cueloop/pull/327) [`3199a76`](https://github.com/mmurakaru/cueloop/commit/3199a76ec6af4fd6cc8c38a451522224c11229ea) Thanks [@mmurakaru](https://github.com/mmurakaru)! - A review session's history is a tree of entries.

  - Every write records an entry: the root revision, each new comment and each removal, each verdict, each merged collaborator comment, and each agent revision on `main`.
  - Branches are named tips, checkpoints are labelled entries, and the artifact text and open comments derive from the active path; navigating and forking are pure operations on the history, ready for their primitives.
  - Records written before histories existed migrate to a one-branch tree on read; a record with no revision keeps reading without one.
  - Session storage sits behind one contract with a conformance suite run against the file store and an in-memory adapter.

- [#324](https://github.com/mmurakaru/cueloop/pull/324) [`dcbd48d`](https://github.com/mmurakaru/cueloop/commit/dcbd48d2325e74230b7911038b0c51a0a2e3449b) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Thread view, discussions, spanning anchors, and realtime share sync.

  - An anchor may span consecutive blocks: the quote joins the blocks with a blank line, the end block travels as a hint, and resolution maps a match back to its start and end block.
  - A reply carries `replyTo`, the id of the root comment it answers, and shares its anchor; the feedback document renders a discussion as one item with its replies in time order.
  - Behind `CUELOOP_THREAD_VIEW=1`, plans and replies open in the thread view: character-precise marks across rows and blocks, type-to-comment, inline discussion cards, folding, the quick-action palette, and scroll markers; the keybinds dialog lists the grammar.
  - Shares sync live: the gateway store notifies every viewer of a change, collaborators refresh in place, and the owner follows the share over a `cueloop-watch` stream with reconnect instead of polling.
  - Every callable action is a primitive; the gateway share metrics label is `primitive` instead of `verb`.

### Patch Changes

- [#331](https://github.com/mmurakaru/cueloop/pull/331) [`1b8253c`](https://github.com/mmurakaru/cueloop/commit/1b8253c0f2159e99244e1fdae9a3350eabb68055) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Cutting a plan block, restoring it, rejecting diff hunks, and marking files as viewed are daemon primitives. The TUI routes every one of them through the daemon, so an agent or a script can shape the artifact the same way a reviewer does: `cueloop session cut`, `restore`, `curate`, and `set-viewed`. Reject decisions live on the session, and each change appends a reviewer revision to the history.

- [#335](https://github.com/mmurakaru/cueloop/pull/335) [`3adc09e`](https://github.com/mmurakaru/cueloop/commit/3adc09e5294ef384872c1a8e578231c65ce76ce4) Thanks [@mmurakaru](https://github.com/mmurakaru)! - A share follows one named branch (`main` by default) and carries that branch's entry log, so a collaborator sees the branch's plan wherever the owner has navigated their own view. A collaborator removing their own comment records a removal entry that reaches the owner and every other collaborator through the same additive union - the note is shelved, never erased - and merging a share applies each removal once by its entry id. The owner navigating another branch does not change what collaborators see.

- [#332](https://github.com/mmurakaru/cueloop/pull/332) [`8e56045`](https://github.com/mmurakaru/cueloop/commit/8e56045b6081a851a757cf33b676382c04c07446) Thanks [@mmurakaru](https://github.com/mmurakaru)! - The owner walks a session's history tree from the command line: `cueloop session label`, `branch`, `switch`, `navigate`, and `fork`, plus `cueloop share --fork` to hand a fork to a second teammate. What the session shows follows the current branch's path; comments the path no longer reaches are shelved rather than deleted, and the agent's next revision lands on `main` wherever its tip was moved. A fork copies the path's revisions, open comments, labels, and participant names into a new pending session that names its parent.

## 0.1.0-alpha.64

## 0.1.0-alpha.63

### Minor Changes

- [#303](https://github.com/mmurakaru/cueloop/pull/303) [`17d2789`](https://github.com/mmurakaru/cueloop/commit/17d278988d2c65f7e1e5e635fc103c5de79f961a) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Any cueloop primitive can now return its verdict into a live pi session. The schema's artifact types become one runtime union (ARTIFACT_TYPES); daemon wire validation, `cueloop session create --type`, and the pi extension's request_review tool all derive their supported set from it. request_review takes `content` plus an optional `type` (default plan) and `title`, keeping the same waiter map, write gate, and shutdown abort for every primitive. A resubmit under the same agent session id only revises a session of the same artifact type, and a reply review's feedback document references reply.md.

## 0.1.0-alpha.62

### Minor Changes

- Annotations collapse to a single `comment` kind. The `s` suggest keybinding is gone (the key is now unbound), and the suggestion "Replace/With" feedback rendering is removed - every annotation serializes as a comment. Working-copy edits and hunk curation already give a stronger, directly-applied way to propose a concrete change, so the suggestion kind was redundant.

  BREAKING (alpha) for `@cueloop/schema`: `AnnotationKind` no longer lists `"suggestion"`. The kind set stays open (`"comment" | (string & {})`) for forward-compat with agent notes and other kinds.

### Patch Changes

- Diff hunk curation: while reviewing a working-tree diff, the owner can accept or reject individual hunks and changes in the terminal. `x` rejects (or restores) the change under the cursor, `⇧X` the whole hunk; rejected lines render struck through and dimmed. The curated result - the accepted changes only - becomes the review's working copy and flows to the agent as feedback, serialized as an exactly applyable unified diff.

  To make that exact, `cueloop diff` now captures the full old/new contents of every changed file (new optional `Artifact.files`), and curation re-parses each file with `@pierre/diffs` so a reject reverts precisely the chosen hunk or change. PR reviews carry a partial patch with no file contents, so curation stays disabled there with a clear status message.

- The diff review sheet now highlights the change within a modified line, not just the whole line: a deletion paired with its addition is word-diffed so the removed and added words keep the diff color while the unchanged part of the line dims. The plan tracked-changes view shares the same engine. Both are backed by a single whitespace-lossless word-diff (jsdiff diffWordsWithSpace), replacing the coarser home-grown LCS word diff, so quote anchors stay exact. In a multi-line hunk, lines are aligned to their real counterpart by similarity (not by position), so an inserted or removed line never paints a misleading word diff against an unrelated line.

  BREAKING (alpha): `@cueloop/schema` no longer exports `wordDiff` - it is superseded by the client-side word-diff engine and had no other consumer. `lcsDiff` (its building block) stays exported.

## 0.1.0-alpha.61

### Minor Changes

- Annotations collapse to a single `comment` kind. The `s` suggest keybinding is gone (the key is now unbound), and the suggestion "Replace/With" feedback rendering is removed - every annotation serializes as a comment. Working-copy edits and hunk curation already give a stronger, directly-applied way to propose a concrete change, so the suggestion kind was redundant.

  BREAKING (alpha) for `@cueloop/schema`: `AnnotationKind` no longer lists `"suggestion"`. The kind set stays open (`"comment" | (string & {})`) for forward-compat with agent notes and other kinds.

### Patch Changes

- Diff hunk curation: while reviewing a working-tree diff, the owner can accept or reject individual hunks and changes in the terminal. `x` rejects (or restores) the change under the cursor, `⇧X` the whole hunk; rejected lines render struck through and dimmed. The curated result - the accepted changes only - becomes the review's working copy and flows to the agent as feedback, serialized as an exactly applyable unified diff.

  To make that exact, `cueloop diff` now captures the full old/new contents of every changed file (new optional `Artifact.files`), and curation re-parses each file with `@pierre/diffs` so a reject reverts precisely the chosen hunk or change. PR reviews carry a partial patch with no file contents, so curation stays disabled there with a clear status message.

- The diff review sheet now highlights the change within a modified line, not just the whole line: a deletion paired with its addition is word-diffed so the removed and added words keep the diff color while the unchanged part of the line dims. The plan tracked-changes view shares the same engine. Both are backed by a single whitespace-lossless word-diff (jsdiff diffWordsWithSpace), replacing the coarser home-grown LCS word diff, so quote anchors stay exact. In a multi-line hunk, lines are aligned to their real counterpart by similarity (not by position), so an inserted or removed line never paints a misleading word diff against an unrelated line.

  BREAKING (alpha): `@cueloop/schema` no longer exports `wordDiff` - it is superseded by the client-side word-diff engine and had no other consumer. `lcsDiff` (its building block) stays exported.

## 0.1.0-alpha.60

## 0.1.0-alpha.59

## 0.1.0-alpha.58

## 0.1.0-alpha.57

## 0.1.0-alpha.56

## 0.1.0-alpha.55

## 0.1.0-alpha.54

## 0.1.0-alpha.53

## 0.1.0-alpha.52

## 0.1.0-alpha.51

## 0.1.0-alpha.50

## 0.1.0-alpha.49

## 0.1.0-alpha.48

## 0.1.0-alpha.47

## 0.1.0-alpha.46

## 0.1.0-alpha.45

## 0.1.0-alpha.44

## 0.1.0-alpha.43

## 0.1.0-alpha.42

## 0.1.0-alpha.41

## 0.1.0-alpha.40

## 0.1.0-alpha.39

## 0.1.0-alpha.38

## 0.1.0-alpha.37

## 0.1.0-alpha.36

## 0.1.0-alpha.35

## 0.1.0-alpha.34

### Minor Changes

- [#196](https://github.com/mmurakaru/cueloop/pull/196) [`b241ac8`](https://github.com/mmurakaru/cueloop/commit/b241ac8398871f67a141e909ad72292a8245cadd) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Annotations collapse to a single `comment` kind. The `s` suggest keybinding is gone (the key is now unbound), and the suggestion "Replace/With" feedback rendering is removed - every annotation serializes as a comment. Working-copy edits and hunk curation already give a stronger, directly-applied way to propose a concrete change, so the suggestion kind was redundant.

  BREAKING (alpha) for `@cueloop/schema`: `AnnotationKind` no longer lists `"suggestion"`. The kind set stays open (`"comment" | (string & {})`) for forward-compat with agent notes and other kinds.

### Patch Changes

- [#193](https://github.com/mmurakaru/cueloop/pull/193) [`8d8abab`](https://github.com/mmurakaru/cueloop/commit/8d8ababc2c44b3a7352f18c7341af01d23f6042a) Thanks [@mmurakaru](https://github.com/mmurakaru)! - Diff hunk curation: while reviewing a working-tree diff, the owner can accept or reject individual hunks and changes in the terminal. `x` rejects (or restores) the change under the cursor, `⇧X` the whole hunk; rejected lines render struck through and dimmed. The curated result - the accepted changes only - becomes the review's working copy and flows to the agent as feedback, serialized as an exactly applyable unified diff.

  To make that exact, `cueloop diff` now captures the full old/new contents of every changed file (new optional `Artifact.files`), and curation re-parses each file with `@pierre/diffs` so a reject reverts precisely the chosen hunk or change. PR reviews carry a partial patch with no file contents, so curation stays disabled there with a clear status message.

- [#190](https://github.com/mmurakaru/cueloop/pull/190) [`d5ef124`](https://github.com/mmurakaru/cueloop/commit/d5ef124532a4e5137cc0a6ca8a1bf7b8dee840e1) Thanks [@mmurakaru](https://github.com/mmurakaru)! - The diff review sheet now highlights the change within a modified line, not just the whole line: a deletion paired with its addition is word-diffed so the removed and added words keep the diff color while the unchanged part of the line dims. The plan tracked-changes view shares the same engine. Both are backed by a single whitespace-lossless word-diff (jsdiff diffWordsWithSpace), replacing the coarser home-grown LCS word diff, so quote anchors stay exact. In a multi-line hunk, lines are aligned to their real counterpart by similarity (not by position), so an inserted or removed line never paints a misleading word diff against an unrelated line.

  BREAKING (alpha): `@cueloop/schema` no longer exports `wordDiff` - it is superseded by the client-side word-diff engine and had no other consumer. `lcsDiff` (its building block) stays exported.

## 0.1.0-alpha.33

## 0.1.0-alpha.32

## 0.1.0-alpha.31

## 0.1.0-alpha.30

## 0.1.0-alpha.29

## 0.1.0-alpha.28

## 0.1.0-alpha.27

## 0.1.0-alpha.26

## 0.1.0-alpha.25

## 0.1.0-alpha.24

## 0.1.0-alpha.23

## 0.1.0-alpha.22

## 0.1.0-alpha.21

## 0.1.0-alpha.20

## 0.1.0-alpha.19

## 0.1.0-alpha.18

## 0.1.0-alpha.17

## 0.1.0-alpha.16

## 0.1.0-alpha.15

## 0.1.0-alpha.14

## 0.1.0-alpha.13

## 0.1.0-alpha.12

## 0.1.0-alpha.11

## 0.1.0-alpha.10

## 0.1.0-alpha.9

## 0.1.0-alpha.8

## 0.1.0-alpha.7

## 0.1.0-alpha.6

## 0.1.0-alpha.5

## 0.1.0-alpha.4

## 0.1.0-alpha.3

## 0.1.0-alpha.2

## 0.1.0-alpha.1

## 0.1.0-alpha.0
