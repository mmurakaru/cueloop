#!/usr/bin/env node
if (process.argv[2] === "workspace") {
  const { runWorkspace } = await import("../dist/web/workspace.js");

  await runWorkspace();
} else {
  await import("../dist/cli/main.js");
}
