import type { Preview } from "@storybook/react-vite";
import "../dist/web/workspace.css";
import "../dist/web/ui/sidebar.css";
const preview: Preview = { tags: ["autodocs"], parameters: { a11y: { test: "error" } } };

export default preview;
