export type MenuItem =
  | { type: "separator"; name?: unknown }
  | { type: "page"; url: string }
  | { type: "folder"; name?: unknown; index?: { url: string }; children: MenuItem[] };

export type Section<T> = { title: string; entries: T[] };

export function collectSections<T>(
  nodes: MenuItem[],
  title: string,
  find: (url: string) => T | undefined,
): Section<T>[] {
  const sections = new Map<string, T[]>();
  const add = (name: string, urls: string[]) => {
    const found = urls.map(find).filter((entry): entry is T => entry !== undefined);
    sections.set(name, [...(sections.get(name) ?? []), ...found]);
  };

  function walk(items: MenuItem[], name: string) {
    let current = name;
    let folders: Extract<MenuItem, { type: "folder" }>[] = [];
    const flush = () => {
      for (const folder of folders) {
        walk(
          [
            ...(folder.index ? [{ type: "page" as const, url: folder.index.url }] : []),
            ...folder.children,
          ],
          `${current}: ${String(folder.name)}`,
        );
      }
      folders = [];
    };
    add(current, []);
    for (const item of items) {
      if (item.type === "separator") {
        flush();
        current = String(item.name);
        add(current, []);
      } else if (item.type === "folder") {
        folders.push(item);
      } else {
        add(current, [item.url]);
      }
    }
    flush();
  }

  walk(nodes, title);
  return [...sections]
    .map(([name, entries]) => ({ title: name, entries }))
    .filter(({ entries }) => entries.length > 0);
}

export function linkTitles<T extends { title: string; menuTitle?: string }>(entries: T[]) {
  const counts = new Map<string, number>();
  for (const { title } of entries) {
    counts.set(title, (counts.get(title) ?? 0) + 1);
  }
  return entries.map((entry) =>
    (counts.get(entry.title) ?? 0) > 1 && entry.menuTitle ? entry.menuTitle : entry.title,
  );
}
