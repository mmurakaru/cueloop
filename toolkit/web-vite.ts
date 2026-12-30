import { fileURLToPath } from "node:url";

export const workspaceUI = {
  resolve: { dedupe: ["react", "react-dom", "react-aria-components", "react-resizable-panels"] },
  server: {
    fs: {
      allow: [
        fileURLToPath(new URL(".", import.meta.url)),
        fileURLToPath(new URL("../apps/web", import.meta.url)),
      ],
    },
  },
};
