#!/usr/bin/env node
if (process.argv[2] === "workspace") {
  const { runWorkspace } = await import("../examples/board/workspace.js");

  await runWorkspace();
} else {
  await import("../dist/cli/main.js");
}
