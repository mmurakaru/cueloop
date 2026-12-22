import type { Preview } from "@storybook/react-vite";
import "../examples/board/workspace.css";
const preview: Preview = { tags: ["autodocs"], parameters: { a11y: { test: "error" } } };

export default preview;
