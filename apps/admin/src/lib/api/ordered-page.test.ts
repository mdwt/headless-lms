import { describe, expect, it } from "vitest";

import { appendPage, everyRow, orderedPage } from "./ordered-page";

const row = (id: string) => ({ id });

describe("orderedPage", () => {
  it("offers the next page while rows remain past this one", () => {
    expect(orderedPage({ rows: [row("a")], total: 3, page: 1, pageSize: 1 })).toEqual({
      rows: [row("a")],
      page: 1,
      more: true,
    });
    expect(orderedPage({ rows: [row("c")], total: 3, page: 3, pageSize: 1 }).more).toBe(false);
  });

  it("offers no further page after an empty one", () => {
    expect(orderedPage({ rows: [], total: 5, page: 2, pageSize: 100 }).more).toBe(false);
  });
});

describe("appendPage", () => {
  it("adds the next page after the rows shown, once each", () => {
    const first = orderedPage({ rows: [row("a"), row("b")], total: 4, page: 1, pageSize: 2 });
    const second = orderedPage({ rows: [row("b"), row("c")], total: 4, page: 2, pageSize: 2 });
    expect(appendPage(first, second, (r) => r.id)).toEqual({
      rows: [row("a"), row("b"), row("c")],
      page: 2,
      more: false,
    });
  });
});

describe("everyRow", () => {
  it("holds a whole list with nothing more to load", () => {
    expect(everyRow([row("a"), row("b")])).toEqual({
      rows: [row("a"), row("b")],
      page: 1,
      more: false,
    });
    expect(everyRow([])).toEqual({ rows: [], page: 1, more: false });
  });
});
