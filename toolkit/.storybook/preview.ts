import type { Preview } from "@storybook/react-vite";
import "../../apps/web/workspace.css";
import "../../apps/web/ui/sidebar.css";
const preview: Preview = { tags: ["autodocs"], parameters: { a11y: { test: "error" } } };

export default preview;
