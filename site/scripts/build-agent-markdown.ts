import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { renderAgentMarkdownDocument } from "../src/agent/mdx-markdown";

const siteRoot = fileURLToPath(new URL("..", import.meta.url));
const docsRoot = join(siteRoot, "src/pages/docs");
const outputRoot = join(siteRoot, "dist");

interface MarkdownPage {
  route: string;
  markdown: string;
}

const standalonePages: MarkdownPage[] = [
  {
    route: "",
    markdown: `# cueloop

Cueloop is a multiplayer agent toolkit for building malleable software. Build with the [SDK](https://www.cueloop.dev/docs/reference/api/index.md) or [run the demo](https://www.cueloop.dev/docs/install/index.md).
`,
  },
  {
    route: "about",
    markdown: `# About cueloop

Cueloop is an open-source toolkit for building shared applications with people and agents. The server stores actor state and checks permissions.
`,
  },
  {
    route: "contact",
    markdown: `# Contact cueloop

Read the [documentation](https://www.cueloop.dev/docs/index.md) for setup and usage help. Email [hello@cueloop.dev](mailto:hello@cueloop.dev) for private support or security reports. Use the [public issue tracker](https://github.com/mmurakaru/cueloop/issues) for reproducible bugs and feature requests.
`,
  },
  {
    route: "privacy",
    markdown: `# Privacy

Your workspace host stores sessions, boards and grants. Agent prompts can send content to your configured model provider.

Terminal review shares pass through the hosted SSH gateway. They are encrypted before storage and expire after 30 days without an update. cueloop does not sell data, run advertising, or use third-party trackers.

Email [hello@cueloop.dev](mailto:hello@cueloop.dev) with privacy questions.
`,
  },
];

/** Maps a docs source file to its extension-stable public route. */
export function markdownRouteForDocsFile(filePath: string): string {
  const path = relative(docsRoot, filePath)
    .replaceAll("\\", "/")
    .replace(/\.mdx$/, "");

  return path === "index" ? "docs" : `docs/${path.replace(/\/index$/, "")}`;
}

function writeMarkdownPage(page: MarkdownPage): void {
  for (const prefix of ["_markdown", ""]) {
    const outputPath = join(outputRoot, prefix, page.route, "index.md");

    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, page.markdown);
  }
}

export async function buildAgentMarkdownPages(): Promise<void> {
  const glob = new Bun.Glob("**/*.mdx");

  for await (const relativePath of glob.scan({ cwd: docsRoot })) {
    const filePath = join(docsRoot, relativePath);

    writeMarkdownPage({
      route: markdownRouteForDocsFile(filePath),
      markdown: renderAgentMarkdownDocument(readFileSync(filePath, "utf8")),
    });
  }

  standalonePages.forEach(writeMarkdownPage);
}

if (import.meta.main) await buildAgentMarkdownPages();
