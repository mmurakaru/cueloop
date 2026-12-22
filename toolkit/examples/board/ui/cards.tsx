import { Fragment } from "react";
import { Action, Choice } from "./controls";

interface Card {
  id: string;
  title: string;
  status: string;
  priority?: string;
}
interface CardsProps {
  cards: Card[];
  groups?: { key: string; label: string }[];
  editable: boolean;
  onMove: (id: string, status: string) => void;
  onCycle: (id: string) => void;
}
const statuses = { Todo: "Todo", Doing: "Doing", Done: "Done" };
const defaultGroups = Object.keys(statuses).map((key) => ({ key, label: key }));

export function Cards({ cards, groups, editable, onMove, onCycle }: CardsProps) {
  return (
    <div className="cards" role="group" aria-label="Cards" tabIndex={0}>
      {(groups ?? defaultGroups).map(({ key, label }) => {
        const group = cards.filter((card) => (groups ? card.priority : card.status) === key);

        return (
          <Fragment key={key}>
            <h2>
              {label}
              <span>{group.length}</span>
            </h2>
            {group.map((card) => (
              <article key={card.id} aria-label={card.title}>
                <span>{card.title}</span>
                <Choice
                  label={"Status of " + card.title}
                  value={card.status}
                  options={statuses}
                  disabled={!editable}
                  onChange={(status) => onMove(card.id, status)}
                />
                {groups && (
                  <Action
                    icon="rotate"
                    isDisabled={!editable}
                    aria-label={"Change priority of " + card.title}
                    onPress={() => onCycle(card.id)}
                  >
                    Priority
                  </Action>
                )}
              </article>
            ))}
          </Fragment>
        );
      })}
    </div>
  );
}
