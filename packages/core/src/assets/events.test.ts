import { describe, expect, it } from 'vitest';
import { publicRunEvent } from '../automations/index.js';
import { assetEvents } from './events.js';

const storedData = {
  orgId: 'org_1',
  id: 'asset_1',
  key: 'org/org_1/video/asset_1/lesson-1.mp4',
  kind: 'video',
  source: 'library',
  filename: 'lesson-1.mp4',
  contentType: 'video/mp4',
  size: 1024,
  status: 'ready',
  uploadedBy: 'user_1',
  contentId: null,
  createdAt: '2026-05-01T10:00:00.000Z',
  updatedAt: '2026-05-01T10:05:00.000Z',
};

const publicFields = {
  orgId: 'org_1',
  id: 'asset_1',
  kind: 'video',
  source: 'library',
  filename: 'lesson-1.mp4',
  contentType: 'video/mp4',
  size: 1024,
  status: 'ready',
  uploadedBy: 'user_1',
};

describe('the public shape of an asset event', () => {
  it.each([assetEvents.assetCreated, assetEvents.assetReady, assetEvents.assetDeleted])(
    'reads a stored $type event that has no host or video fields',
    ({ publicData }) => {
      expect(publicData.parse(storedData)).toEqual({
        ...publicFields,
        host: 'storage',
        durationSeconds: null,
        failureReason: null,
        processingPercent: null,
        createdAt: new Date(storedData.createdAt),
        updatedAt: new Date(storedData.updatedAt),
      });
    },
  );

  it('keeps the host and video fields an event was stored with', () => {
    const video = {
      host: 'cloudflare',
      durationSeconds: 780,
      failureReason: 'bad input',
      processingPercent: 40,
    };
    expect(assetEvents.assetReady.publicData.parse({ ...storedData, ...video })).toMatchObject(
      video,
    );
  });

  it('shows what each new event adds and keeps the defaults', () => {
    for (const [event, type, added] of [
      [assetEvents.assetProcessing, 'asset.processing', {}],
      [assetEvents.assetProcessingProgressed, 'asset.processing.progressed', { percent: 40 }],
      [assetEvents.assetFailed, 'asset.failed', { stage: 'upload', code: null }],
    ] as const) {
      expect(event).toMatchObject({ type, version: 1 });
      expect(event.publicData.parse({ ...storedData, ...added })).toEqual({
        ...publicFields,
        ...added,
        host: 'storage',
        durationSeconds: null,
        failureReason: null,
        processingPercent: null,
        createdAt: new Date(storedData.createdAt),
        updatedAt: new Date(storedData.updatedAt),
      });
    }
  });

  it('publishes a usage report as it is stored', () => {
    const report = {
      orgId: 'org_1',
      host: 'cloudflare',
      day: '2026-12-23',
      videos: 1,
      storedSeconds: 780,
      storedBytes: 1503238553,
      provider: { deliveredSeconds: 600, storedSeconds: 780, storedBytes: null },
      providerRead: true,
    };
    expect(assetEvents.assetUsageReported).toMatchObject({
      type: 'asset.usage.reported',
      version: 1,
    });
    expect(assetEvents.assetUsageReported.publicData.parse(report)).toEqual(report);
  });

  it('refuses a usage report whose day is not YYYY-MM-DD', () => {
    const report = {
      orgId: 'org_1',
      host: 'cloudflare',
      videos: 1,
      storedSeconds: 780,
      storedBytes: 1503238553,
      provider: { deliveredSeconds: null, storedSeconds: null, storedBytes: null },
    };
    const accepted = (day: string) =>
      assetEvents.assetUsageReported.publicData.safeParse({ ...report, day }).success;

    expect(accepted('2026-12-23')).toBe(true);
    for (const day of ['23/12/2026', '2026-12-23T00:00:00.000Z', '2026-12-32', '2026-1-2', '']) {
      expect([day, accepted(day)]).toEqual([day, false]);
    }
  });

  it('publicRunEvent returns the data of an event stored without them', () => {
    const shown = publicRunEvent({
      type: 'asset.ready',
      version: 1,
      id: 'evt_1',
      orgId: 'org_1',
      occurredAt: '2026-05-01T10:05:00.000Z',
      data: storedData,
    });
    expect(shown.data).toEqual({
      ...publicFields,
      host: 'storage',
      durationSeconds: null,
      failureReason: null,
      processingPercent: null,
      createdAt: storedData.createdAt,
      updatedAt: storedData.updatedAt,
    });
  });
});
