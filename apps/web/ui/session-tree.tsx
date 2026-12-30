import { useEffect, useMemo, useRef, useState } from "react";
import { Tree, TreeItem, TreeItemContent, Button, SearchField, Input } from "react-aria-components";
import { Icon } from "./controls";

interface Item {
  id: string;
  title: string;
  progress?: { done: number; total: number };
}
export interface SessionItem extends Item {
  boards?: Item[];
}
interface TreeProps {
  items: SessionItem[];
  selected?: string;
  onOpen: (id: string) => void;
}

function filterSessions(items: SessionItem[], search: string) {
  const matches = ({ title }: Item) => title.toLowerCase().includes(search);
  const filtered: SessionItem[] = [];
  let first: Item | undefined;

  for (const item of items) {
    if (matches(item)) {
      filtered.push(item);
      first ??= item;
    } else {
      const boards = item.boards?.filter(matches);

      if (boards?.length) {
        filtered.push({ ...item, boards });
        first ??= boards[0];
      }
    }
  }

  return { filtered, first };
}

function row(
  { id, title, boards, progress }: SessionItem,
  selected: string | undefined,
  searching: boolean,
) {
  const description =
    progress && progress.total > 0
      ? progress.done + " of " + progress.total + " cards done"
      : undefined;

  return (
    <TreeItem
      key={id}
      id={id}
      textValue={title}
      aria-label={description ? title + ", " + description : title}
      render={(props) => <div {...props} aria-current={selected === id ? "page" : undefined} />}
      data-current-parent={boards?.some((board) => board.id === selected) || undefined}
    >
      <TreeItemContent>
        {({ isExpanded, hasChildItems }) => (
          <>
            {!boards && <Icon name={progress ? "board" : "app"} />}
            <span title={title}>{title}</span>
            {progress && progress.total > 0 && (
              <small className="progress" aria-hidden="true" title={description}>
                {progress.done}/{progress.total}
              </small>
            )}
            {hasChildItems && (
              <Button slot="chevron" aria-label={"Items in " + title} isDisabled={searching}>
                <Icon name={isExpanded ? "collapse" : "expand"} />
              </Button>
            )}
          </>
        )}
      </TreeItemContent>
      {boards?.map((child) => row(child, selected, searching))}
    </TreeItem>
  );
}

export function SessionTree({ items, selected, onOpen }: TreeProps) {
  const [query, setQuery] = useState("");
  const [folded, setFolded] = useState(new Set<string>());
  const tree = useRef<HTMLDivElement>(null);
  const search = query.trim().toLowerCase();
  const { filtered, first } = useMemo(
    () => (search ? filterSessions(items, search) : { filtered: items, first: undefined }),
    [items, search],
  );
  const rows = useMemo(
    () => filtered.map((item) => row(item, selected, !!search)),
    [filtered, selected, search],
  );
  const parents = filtered.filter((item) => item.boards?.length).map((item) => item.id);
  const expanded = parents.filter((id) => search || !folded.has(id));

  useEffect(() => {
    if (selected && !search)
      tree.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [selected, search]);

  function open(id: string) {
    if (search) {
      const parent = filtered.find((item) => item.boards?.some((child) => child.id === id));

      if (parent && folded.has(parent.id)) {
        const next = new Set(folded);

        next.delete(parent.id);
        setFolded(next);
      }

      setQuery("");
    }

    onOpen(id);
  }

  return (
    <>
      <SearchField
        aria-label="Search sessions"
        value={query}
        onChange={setQuery}
        onSubmit={() => first && open(first.id)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" || !filtered.length) {
            event.continuePropagation();

            return;
          }

          event.preventDefault();
          const id = first?.id ?? filtered[0].id;

          tree.current?.querySelector<HTMLElement>('[data-key="' + CSS.escape(id) + '"]')?.focus();
        }}
      >
        <Icon name="search" />
        <Input id="search" placeholder="Search" autoComplete="off" />
        {query ? (
          <Button>
            <Icon name="close" />
          </Button>
        ) : (
          <kbd aria-hidden="true">{navigator.platform.includes("Mac") ? "⌘ K" : "Ctrl K"}</kbd>
        )}
      </SearchField>
      <h2>{search ? "Results" : items.some((item) => !item.boards) ? "Workspace" : "Chats"}</h2>
      <nav aria-label="Sessions">
        <Tree
          ref={tree}
          aria-label="Chats, boards and apps"
          onAction={(id) => open(String(id))}
          expandedKeys={expanded}
          onExpandedChange={(keys) => {
            if (!search) setFolded(new Set(parents.filter((id) => !keys.has(id))));
          }}
          renderEmptyState={() => <p role="status">{search ? "No matches" : "No chats yet"}</p>}
        >
          {rows}
        </Tree>
      </nav>
    </>
  );
}
