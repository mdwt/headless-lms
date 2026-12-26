import { type Descendant, ElementApi, KEYS } from "platejs";

export const TOGGLE_GROUP = "toggle_group";

interface OpenToggle {
  indent: number;
  group: Descendant[];
}

export function withToggleGroups<T extends Descendant>(nodes: T[]): T[] {
  const grouped: Descendant[] = [];
  const toggles: OpenToggle[] = [];

  for (const node of nodes as Descendant[]) {
    if (!ElementApi.isElement(node)) {
      grouped.push(node);
      continue;
    }
    const indent = typeof node.indent === "number" ? node.indent : 0;
    const level = node.listStyleType && indent > 0 ? indent - 1 : indent;

    let enclosing = toggles.at(-1);
    while (enclosing && enclosing.indent >= level) {
      toggles.pop();
      enclosing = toggles.at(-1);
    }
    const siblings = enclosing?.group ?? grouped;

    if (node.type === KEYS.toggle) {
      const group: Descendant[] = [node];
      siblings.push({ type: TOGGLE_GROUP, children: group });
      toggles.push({ indent, group });
    } else {
      siblings.push({ ...node, children: withToggleGroups(node.children) });
    }
  }
  return grouped as T[];
}
