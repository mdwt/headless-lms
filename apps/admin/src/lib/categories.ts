export function distinctCategories(rows: readonly { category: string }[]): string[] {
  const seen = new Map<string, string>();
  for (const row of rows) {
    const category = row.category.trim();
    if (category && !seen.has(category)) seen.set(category, category);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}
