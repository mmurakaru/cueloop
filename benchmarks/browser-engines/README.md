# Browser engine comparison

Measures the `@cueloop/browser` engine adapters against each other on one
machine. These are standalone scripts, not part of the `run.ts` sampler or the
release gate: they need installed Chrome and a WPE runtime, and each run takes
minutes.

- `compare-engines.ts --runs 10 --engines chrome,wpe --out results.json` -
  launch, page open, first capture, cold start to first frame, PSS and RSS of
  the engine's process tree (idle, one page, steady), capture and input
  latency, a scroll and hover loop, idle CPU and close, one fresh engine per
  run. With both engines the runs alternate, so drift on a shared machine lands
  on both sides; keep the machine otherwise idle.
- `summarize.ts results.json` - median and spread per metric as Markdown.
- `engine-gates.ts --out gates.json` - the interaction corpus (pointer, text,
  keys, `<select>`, checkbox, wheel), the hostile corpus (network, files,
  popups, permissions, storage, navigation), sandbox state of every engine
  process, and leftover processes, descriptors and temporary directories over
  repeated open and close.
