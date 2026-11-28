import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { anyOf, ListQuery, parseSort, sortSchema } from './shared.js';

const Query = ListQuery.extend({ sort: sortSchema(['title', 'createdAt']).optional() });

describe('list query', () => {
  it('defaults page and pageSize', () => {
    expect(Query.parse({})).toEqual({ page: 1, pageSize: 20 });
  });

  it('accepts every key of the sort set in both directions', () => {
    for (const sort of ['title', '-title', 'createdAt', '-createdAt']) {
      expect(Query.safeParse({ sort }).success).toBe(true);
    }
  });

  it('rejects a sort key outside the set', () => {
    expect(Query.safeParse({ sort: 'name' }).success).toBe(false);
    expect(Query.safeParse({ sort: '-name' }).success).toBe(false);
    expect(Query.safeParse({ sort: '--title' }).success).toBe(false);
  });

  it('rejects unknown parameters', () => {
    expect(Query.safeParse({ limit: '5' }).success).toBe(false);
  });

  it('keeps pageSize between 1 and 100', () => {
    expect(Query.safeParse({ pageSize: '0' }).success).toBe(false);
    expect(Query.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(Query.parse({ pageSize: '100' }).pageSize).toBe(100);
  });

  it('splits a sort key into field and direction', () => {
    expect(parseSort('title')).toEqual({ field: 'title', direction: 'asc' });
    expect(parseSort('-title')).toEqual({ field: 'title', direction: 'desc' });
  });
});

describe('comma-separated filters', () => {
  const Filter = anyOf(z.enum(['draft', 'published', 'canceled']));

  it('read one value or several, trimmed and without repeats', () => {
    expect(Filter.parse('draft')).toEqual(['draft']);
    expect(Filter.parse('draft, published,draft')).toEqual(['draft', 'published']);
  });

  it('refuse an empty list and a value outside the set', () => {
    expect(Filter.safeParse('').success).toBe(false);
    expect(Filter.safeParse(',').success).toBe(false);
    expect(Filter.safeParse('draft,archived').success).toBe(false);
  });
});
