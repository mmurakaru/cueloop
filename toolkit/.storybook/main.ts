import { workspaceUI } from "../web-vite.ts";
import { mergeConfig } from "vite";
import type { StorybookConfig } from "@storybook/react-vite";
const config: StorybookConfig = {
  framework: "@storybook/react-vite",
  viteFinal: async (current) => mergeConfig(current, workspaceUI),
  stories: ["../stories/**/*.stories.tsx"],
  addons: ["@storybook/addon-docs", "@storybook/addon-a11y", "@storybook/addon-vitest"],
};

export default config;
