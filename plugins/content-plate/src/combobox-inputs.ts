const COMBOBOX_INPUTS = new Set(["slash_input", "emoji_input"]);

type Node = Record<string, unknown> & { children?: unknown };

function isComboboxInput(node: unknown): boolean {
  return (
    typeof node === "object" && node !== null && COMBOBOX_INPUTS.has(String((node as Node).type))
  );
}

export function withoutComboboxInputs<T>(nodes: T[]): T[] {
  return nodes
    .filter((node) => !isComboboxInput(node))
    .map((node) => {
      if (typeof node !== "object" || node === null || !Array.isArray((node as Node).children)) {
        return node;
      }
      const children = withoutComboboxInputs((node as Node).children as unknown[]);
      return { ...node, children: children.length > 0 ? children : [{ text: "" }] } as T;
    });
}
