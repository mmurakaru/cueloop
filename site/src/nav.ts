export interface NavItem {
  title: string;
  href: string;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

export const docsNav: NavGroup[] = [
  {
    title: "Get started",
    items: [
      { title: "Overview", href: "/docs/" },
      { title: "Install and quickstart", href: "/docs/install/" },
    ],
  },
  {
    title: "Use cueloop",
    items: [
      { title: "Sessions and boards", href: "/docs/concepts/plan-diff-review/" },
      { title: "Live edits", href: "/docs/concepts/diffs/" },
      { title: "Preview and publish", href: "/docs/concepts/html-prototypes/" },
      { title: "Share a session", href: "/docs/sharing/" },
      { title: "Connect coding agents", href: "/docs/agents/" },
    ],
  },
  {
    title: "Understand cueloop",
    items: [
      { title: "Actors and principals", href: "/docs/concepts/thread/" },
      { title: "Messages", href: "/docs/concepts/comments/" },
      { title: "History", href: "/docs/concepts/history/" },
    ],
  },
  {
    title: "Sync",
    items: [
      { title: "Sync overview", href: "/docs/sync/" },
      { title: "Sync quickstart", href: "/docs/sync/quickstart/" },
      { title: "Build an application", href: "/docs/sync/applications/" },
      { title: "Text operations", href: "/docs/sync/commands/" },
      { title: "Operations and recovery", href: "/docs/sync/recovery/" },
      { title: "Deploy and observe", href: "/docs/sync/deployment/" },
    ],
  },
  {
    title: "Reference",
    items: [
      { title: "Commands", href: "/docs/reference/commands/" },
      { title: "Configuration", href: "/docs/reference/configuration/" },
      { title: "MCP tools and events", href: "/docs/reference/vcs-extensions/" },
      { title: "Custom actors", href: "/docs/reference/extensions/" },
      { title: "Keyboard and mouse", href: "/docs/reference/keyboard/" },
      { title: "Public API", href: "/docs/reference/api/" },
      { title: "Security and privacy", href: "/docs/sharing/security/" },
      { title: "Performance", href: "/docs/reference/performance/" },
    ],
  },
];

/** Normalise a pathname so trailing-slash differences never break matching. */
export function normalizePath(path: string): string {
  if (path.length > 1 && path.endsWith("/")) return path.slice(0, -1);

  return path;
}
