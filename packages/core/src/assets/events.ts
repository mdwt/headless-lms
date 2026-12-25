import { z } from 'zod';
import { assetSchema, assetUsageReportSchema } from '../types/schemas/index.js';
import { defineEvent, type EventOf, type EventOfValues } from '../shared/ports.js';

const publicAsset = assetSchema
  .pick({
    orgId: true,
    id: true,
    kind: true,
    source: true,
    filename: true,
    contentType: true,
    size: true,
    status: true,
    uploadedBy: true,
    createdAt: true,
    updatedAt: true,
  })
  .extend({
    host: assetSchema.shape.host.default('storage'),
    durationSeconds: assetSchema.shape.durationSeconds.default(null),
    failureReason: assetSchema.shape.failureReason.default(null),
    processingPercent: assetSchema.shape.processingPercent.default(null),
  })
  .strip();

const progressed = { percent: z.number().int().min(0).max(100) };

const failed = {
  stage: z.enum(['upload', 'processing', 'missing']),
  code: z.string().nullable(),
};

export const assetEvents = {
  assetCreated: defineEvent({
    type: 'asset.created',
    version: 1,
    data: assetSchema,
    publicData: publicAsset,
  }),
  assetProcessing: defineEvent({
    type: 'asset.processing',
    version: 1,
    data: assetSchema,
    publicData: publicAsset,
  }),
  assetProcessingProgressed: defineEvent({
    type: 'asset.processing.progressed',
    version: 1,
    data: assetSchema.extend(progressed),
    publicData: publicAsset.extend(progressed),
  }),
  assetReady: defineEvent({
    type: 'asset.ready',
    version: 1,
    data: assetSchema,
    publicData: publicAsset,
  }),
  assetFailed: defineEvent({
    type: 'asset.failed',
    version: 1,
    data: assetSchema.extend(failed),
    publicData: publicAsset.extend(failed),
  }),
  assetDeleted: defineEvent({
    type: 'asset.deleted',
    version: 1,
    data: assetSchema,
    publicData: publicAsset,
  }),
  assetUsageReported: defineEvent({
    type: 'asset.usage.reported',
    version: 1,
    data: assetUsageReportSchema,
    publicData: assetUsageReportSchema,
  }),
};

export type AssetCreated = EventOf<typeof assetEvents.assetCreated>;
export type AssetProcessing = EventOf<typeof assetEvents.assetProcessing>;
export type AssetProcessingProgressed = EventOf<typeof assetEvents.assetProcessingProgressed>;
export type AssetReady = EventOf<typeof assetEvents.assetReady>;
export type AssetFailed = EventOf<typeof assetEvents.assetFailed>;
export type AssetDeleted = EventOf<typeof assetEvents.assetDeleted>;
export type AssetUsageReported = EventOf<typeof assetEvents.assetUsageReported>;
export type AssetEvent = EventOfValues<typeof assetEvents>;
