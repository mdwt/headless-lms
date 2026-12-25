export function pastLastPage(total: number, page: number, pageSize: number): number | null {
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  return total > 0 && page > lastPage ? lastPage : null;
}
