#!/usr/bin/env node
if (process.argv[2] === "workspace") {
  await import("../examples/board/workspace.js");
} else {
  await import("../dist/cli/main.js");
}
