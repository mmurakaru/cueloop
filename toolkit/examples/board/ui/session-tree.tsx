import { useState } from "react";
import { Tree, TreeItem, TreeItemContent, Button, SearchField, Input } from "react-aria-components";
import { Icon } from "./controls";

interface Item {
  id: string;
  title: string;
}
export interface SessionItem extends Item {
  boards?: Item[];
}
interface TreeProps {
  items: SessionItem[];
  selected?: string;
  onOpen: (id: string) => void;
}

export function SessionTree({ items, selected, onOpen }: TreeProps) {
  const [query, setQuery] = useState("");
  const [folded, setFolded] = useState(new Set<string>());
  const search = query.trim().toLowerCase();
  const matches = ({ title }: Item) => title.toLowerCase().includes(search);
  const filtered = items.filter((item) => matches(item) || item.boards?.some(matches));
  const parents = filtered.filter((item) => item.boards?.length).map((item) => item.id);
  const expanded = parents.filter((id) => search || !folded.has(id));

  function row({ id, title, boards }: SessionItem) {
    return (
      <TreeItem key={id} id={id} textValue={title}>
        <TreeItemContent>
          {({ isExpanded, hasChildItems }) => (
            <>
              <Icon name={boards ? "chat" : "board"} />
              <span>{title}</span>
              {hasChildItems && (
                <Button slot="chevron" aria-label={"Boards in " + title} isDisabled={!!search}>
                  <Icon name={isExpanded ? "collapse" : "expand"} />
                </Button>
              )}
            </>
          )}
        </TreeItemContent>
        {boards?.map(row)}
      </TreeItem>
    );
  }

  return (
    <>
      <SearchField aria-label="Search sessions" value={query} onChange={setQuery}>
        <Input id="search" placeholder="Search sessions" />
      </SearchField>
      <h2>Sessions</h2>
      <nav aria-label="Sessions">
        <Tree
          aria-label="Chats and boards"
          selectionMode="single"
          selectedKeys={selected ? [selected] : []}
          selectionBehavior="replace"
          onAction={(id) => onOpen(String(id))}
          onSelectionChange={(keys) => {
            if (keys !== "all" && keys.size) onOpen(String([...keys][0]));
          }}
          expandedKeys={expanded}
          onExpandedChange={(keys) => setFolded(new Set(parents.filter((id) => !keys.has(id))))}
          renderEmptyState={() => "No matching sessions"}
        >
          {filtered.map(row)}
        </Tree>
      </nav>
    </>
  );
}
