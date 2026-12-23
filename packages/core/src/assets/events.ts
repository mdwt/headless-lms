import { assetSchema } from '../types/schemas/index.js';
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

export const assetEvents = {
  assetCreated: defineEvent({
    type: 'asset.created',
    version: 1,
    data: assetSchema,
    publicData: publicAsset,
  }),
  assetReady: defineEvent({
    type: 'asset.ready',
    version: 1,
    data: assetSchema,
    publicData: publicAsset,
  }),
  assetDeleted: defineEvent({
    type: 'asset.deleted',
    version: 1,
    data: assetSchema,
    publicData: publicAsset,
  }),
};

export type AssetCreated = EventOf<typeof assetEvents.assetCreated>;
export type AssetReady = EventOf<typeof assetEvents.assetReady>;
export type AssetDeleted = EventOf<typeof assetEvents.assetDeleted>;
export type AssetEvent = EventOfValues<typeof assetEvents>;
