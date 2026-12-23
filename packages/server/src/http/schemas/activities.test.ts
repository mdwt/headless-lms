import { describe, it, expect } from 'vitest';
import { ActivityDetail } from './activities.js';

const file = {
  assetId: 'ast_1',
  seq: 0,
  url: 'https://play.test/m.m3u8',
  delivery: 'hls',
  downloadUrl: 'https://files.test/lesson-1.mp4',
  filename: 'lesson-1.mp4',
  contentType: 'video/mp4',
  size: 5000,
  kind: 'video',
};

const parses = (entry: object) =>
  ActivityDetail.safeParse({
    orgId: 'org_1',
    id: 'act_1',
    moduleId: 'mod_1',
    courseId: 'crs_1',
    seq: 0,
    settings: null,
    createdAt: new Date('2026-10-22T00:00:00Z'),
    updatedAt: new Date('2026-10-22T00:00:00Z'),
    files: [entry],
  }).success;

describe('the files of an activity', () => {
  it('carry a download link, or null when the file cannot be saved', () => {
    expect(parses(file)).toBe(true);
    expect(parses({ ...file, downloadUrl: null })).toBe(true);
  });

  it('are refused without the download link field', () => {
    const { downloadUrl: _downloadUrl, ...without } = file;

    expect(parses(without)).toBe(false);
  });
});
