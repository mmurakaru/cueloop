const paths = {
  new: "M12 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7 M10 14l1-4 8-8 3 3-8 8z",
  menu: "M3 4h18v16H3z M9 4v16",
  settings: "M4 8h6m4 0h6M4 16h10m4 0h2M10 6v4h4V6zM14 14v4h4v-4z",
  board: "M3 4h18v16H3z M9 4v16m6-16v16",
  share: "M12 15V3m-5 5 5-5 5 5M5 11H3v10h18V11h-2",
  send: "M12 20V4m-7 7 7-7 7 7",
  plus: "M12 5v14M5 12h14",
  rotate: "M20 7v5h-5M4 17v-5h5M5 8a8 8 0 0 1 15 4M19 16a8 8 0 0 1-15-4",
  back: "M21 12H3m7-7-7 7 7 7",
  expand: "m9 6 6 6-6 6",
  collapse: "m6 9 6 6 6-6",
  chat: "M3 5h18v13H9l-6 4z",
};

export const find = (selector) => document.querySelector(selector);

export function element(tag, text = "") {
  const node = document.createElement(tag);

  node.textContent = text;

  return node;
}

function decorate(button, icon) {
  const namespace = "http://www.w3.org/2000/svg";
  const graphic = document.createElementNS(namespace, "svg");
  const path = document.createElementNS(namespace, "path");

  graphic.setAttribute("viewBox", "0 0 24 24");
  graphic.setAttribute("aria-hidden", "true");
  path.setAttribute("d", paths[icon]);
  graphic.append(path);
  button.prepend(graphic);
}

for (const button of document.querySelectorAll("[data-icon]"))
  decorate(button, button.dataset.icon);

export function action(text, icon, click) {
  const button = element("button");

  button.append(element("span", text));
  button.addEventListener("click", click);
  decorate(button, icon);

  return button;
}

export function renderCards(cards, move, cycle, groups) {
  const list = find("#cards");

  list.replaceChildren();
  for (const { key: status, label } of groups ??
    (cycle ? ["High", "Normal", "Low"] : ["Todo", "Doing", "Done"]).map((key) => ({
      key,
      label: key,
    }))) {
    const group = cards.filter((card) => (cycle ? card.priority : card.status) === status);
    const heading = element("h2", label);

    heading.append(element("span", String(group.length)));
    list.append(heading);
    for (const card of group) {
      const row = element("article");
      const select = element("select");

      select.setAttribute("aria-label", "Status of " + card.title);
      for (const option of ["Todo", "Doing", "Done"])
        select.add(new Option(option, option, false, option === card.status));
      select.addEventListener("change", () => {
        const next = select.value;

        select.value = card.status;
        move(card.id, next);
      });
      row.append(element("span", card.title), select);

      if (cycle) row.append(action("Priority", "rotate", () => cycle(card.id)));

      list.append(row);
    }
  }
}

export function renderTree(sessions, boards, folded, current, activeBoard, select) {
  const tree = find("nav");
  const query = find("#search").value.trim().toLowerCase();
  const matches = (item) => item.state.title.toLowerCase().includes(query);
  const remaining = new Set(boards.keys());

  tree.replaceChildren();
  function addBoard(board, parent) {
    const button = action(board.state.title, "board", () => select(parent, board.id));

    button.className = parent ? "child" : "";
    button.setAttribute("aria-current", String(activeBoard === board.id));
    tree.append(button);
  }

  for (const session of sessions) {
    const children = session.state.messages
      .map((message) => boards.get(message.attachmentId))
      .filter(Boolean);

    for (const child of children) remaining.delete(child.id);

    if (!matches(session) && !children.some(matches)) continue;

    const row = element("div");
    const open = !!query || !folded.has(session.id);
    const button = action(session.state.title, "chat", () => select(session.id));

    row.setAttribute("aria-current", String(session.id === current));
    row.append(button);

    if (children.length) {
      const toggle = action("", open ? "collapse" : "expand", () => {
        if (open) {
          folded.add(session.id);
        } else {
          folded.delete(session.id);
        }

        renderTree(sessions, boards, folded, current, activeBoard, select);
      });

      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-label", "Boards in " + session.state.title);
      toggle.disabled = !!query;
      row.append(toggle);
    }

    tree.append(row);

    if (open) for (const child of children) addBoard(child, session.id);
  }

  for (const id of remaining) {
    const board = boards.get(id);

    if (matches(board)) addBoard(board);
  }

  if (!tree.childElementCount) tree.append(element("p", query ? "No matches" : "No sessions"));
}
