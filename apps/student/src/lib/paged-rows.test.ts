import { describe, expect, it } from "vitest";

import { appendRows, firstRows, type RowsPage } from "./paged-rows";

type Row = { id: string };

function page(n: number, ids: string[], total: number, pageSize = 2): RowsPage<Row> {
  return { rows: ids.map((id) => ({ id })), total, page: n, pageSize };
}

const ids = (rows: Row[]) => rows.map((row) => row.id);

describe("firstRows", () => {
  it("offers the next page while rows remain past this page", () => {
    expect(firstRows(page(1, ["a", "b"], 5)).nextPage).toBe(2);
  });

  it("offers nothing when the first page holds every row", () => {
    expect(firstRows(page(1, ["a", "b"], 2)).nextPage).toBeNull();
  });

  it("offers nothing for an empty list", () => {
    expect(firstRows(page(1, [], 0)).nextPage).toBeNull();
  });
});

describe("appendRows", () => {
  it("adds the next page and offers the one after it", () => {
    const state = appendRows(firstRows(page(1, ["a", "b"], 5)), page(2, ["c", "d"], 5));
    expect(ids(state.rows)).toEqual(["a", "b", "c", "d"]);
    expect(state.nextPage).toBe(3);
  });

  it("stops after the last page", () => {
    const state = appendRows(firstRows(page(1, ["a", "b"], 3)), page(2, ["c"], 3));
    expect(ids(state.rows)).toEqual(["a", "b", "c"]);
    expect(state.nextPage).toBeNull();
  });

  it("moves on by page number when a row already shown shifts onto the next page", () => {
    let state = firstRows(page(1, ["a", "b"], 4));
    state = appendRows(state, page(2, ["b", "c"], 4));
    expect(ids(state.rows)).toEqual(["a", "b", "c"]);
    expect(state.nextPage).toBeNull();
  });

  it("keeps offering pages by number when a shifted row leaves fewer rows than the total", () => {
    let state = firstRows(page(1, ["a", "b"], 6));
    state = appendRows(state, page(2, ["b", "c"], 6));
    expect(state.nextPage).toBe(3);
    state = appendRows(state, page(3, ["d", "e"], 6));
    expect(ids(state.rows)).toEqual(["a", "b", "c", "d", "e"]);
    expect(state.nextPage).toBeNull();
  });

  it("stops when a page comes back empty", () => {
    const state = appendRows(firstRows(page(1, ["a", "b"], 5)), page(2, [], 5));
    expect(ids(state.rows)).toEqual(["a", "b"]);
    expect(state.nextPage).toBeNull();
  });
});
