import { describe, expect, it } from 'vitest';
import { inUseMessage } from './uses.js';
import type { AssetUse } from '../types/index.js';

const course: AssetUse = {
  kind: 'thumbnail',
  item: { type: 'course', id: 'crs_1', title: 'Intro to Sales', parentId: null },
};
const lesson: AssetUse = {
  kind: 'file',
  item: { type: 'activity', id: 'act_1', title: 'Week 1', parentId: 'crs_1' },
};

describe('the refusal names where a file is used', () => {
  it('names one use', () => {
    expect(inUseMessage([course])).toBe(
      'This file is used as the thumbnail of the course "Intro to Sales", so it can\'t be deleted.',
    );
  });

  it('names two uses', () => {
    expect(inUseMessage([course, lesson])).toBe(
      'This file is used as the thumbnail of the course "Intro to Sales" and as a file in the lesson "Week 1", so it can\'t be deleted.',
    );
  });

  it('names the first three and counts the rest', () => {
    expect(
      inUseMessage([
        course,
        lesson,
        {
          kind: 'cover',
          item: { type: 'space', id: 'spc_1', title: 'General', parentId: 'cmt_1' },
        },
        {
          kind: 'background',
          item: { type: 'space', id: 'spc_1', title: 'General', parentId: 'cmt_1' },
        },
        {
          kind: 'thumbnail',
          item: { type: 'event', id: 'evt_1', title: 'Open day', parentId: null },
        },
      ]),
    ).toBe(
      'This file is used as the thumbnail of the course "Intro to Sales", as a file in the lesson "Week 1", as the cover of the space "General" and 2 other places, so it can\'t be deleted.',
    );
  });

  it('says one other place in the singular and names an untitled lesson', () => {
    expect(
      inUseMessage([
        course,
        { kind: 'file', item: { type: 'activity', id: 'act_2', title: ' ', parentId: 'crs_1' } },
        { kind: 'icon', item: { type: 'space', id: 'spc_1', title: 'General', parentId: 'cmt_1' } },
        {
          kind: 'thumbnail',
          item: { type: 'event', id: 'evt_1', title: 'Open day', parentId: null },
        },
      ]),
    ).toBe(
      'This file is used as the thumbnail of the course "Intro to Sales", as a file in an untitled lesson, as the icon of the space "General" and 1 other place, so it can\'t be deleted.',
    );
  });
});
