import type { DevicesService } from '../../identity/index.js';
import { noopLogger } from '../../shared/logger.js';
import type { ChannelRegistry, Logger } from '../../shared/ports.js';
import type { ChannelRecipient, DeliveryDispatch, DeliveryResult } from '../../types/index.js';
import { automationEvents } from '../events.js';
import type { AutomationsRepository, AutomationsUnitOfWork, DeliveryExecutor } from '../ports.js';

export const CHANNEL_NOT_CONFIGURED = 'channel not configured';
export const NO_ADDRESS = 'no address';
export const NOT_ACCEPTED = 'not accepted';

export type NotificationDeliveryParams = {
  repo: Pick<AutomationsRepository, 'findDelivery' | 'claimDelivery'>;
  uow: AutomationsUnitOfWork;
  channels: Pick<ChannelRegistry, 'get'>;
  devices: Pick<DevicesService, 'removeDead'>;
  logger?: Logger;
};

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export class NotificationDelivery implements DeliveryExecutor {
  private readonly repo: NotificationDeliveryParams['repo'];
  private readonly uow: AutomationsUnitOfWork;
  private readonly channels: Pick<ChannelRegistry, 'get'>;
  private readonly devices: Pick<DevicesService, 'removeDead'>;
  private readonly logger: Logger;

  constructor(params: NotificationDeliveryParams) {
    this.repo = params.repo;
    this.uow = params.uow;
    this.channels = params.channels;
    this.devices = params.devices;
    this.logger = params.logger ?? noopLogger;
  }

  async runDelivery(d: DeliveryDispatch, lastAttempt: boolean): Promise<void> {
    const found = await this.repo.findDelivery(d.orgId, d.deliveryId);
    if (!found || found.delivery.status === 'sent' || found.delivery.status === 'failed') {
      this.logger.debug('notification delivery skipped', {
        orgId: d.orgId,
        deliveryId: d.deliveryId,
        status: found?.delivery.status ?? null,
      });
      return;
    }
    const { delivery, notification } = found;
    const log = {
      orgId: d.orgId,
      deliveryId: d.deliveryId,
      notificationId: notification.id,
      channel: delivery.channel,
      type: notification.type,
    };
    if (delivery.status === 'sending') {
      await this.sent(d.orgId, d.deliveryId);
      this.logger.info('notification delivered', log);
      return;
    }
    const channel = this.channels.get(delivery.channel);
    if (!channel) {
      await this.failed(d.orgId, d.deliveryId, CHANNEL_NOT_CONFIGURED);
      this.logger.warn('notification delivery failed: channel not configured', log);
      return;
    }
    let to: ChannelRecipient | null;
    let result: DeliveryResult;
    try {
      to = await channel.recipient(d.orgId, notification.userId);
      if (!to) {
        await this.failed(d.orgId, d.deliveryId, NO_ADDRESS);
        this.logger.info('notification delivery failed: no address', log);
        return;
      }
      const claimed = await this.repo.claimDelivery(d.orgId, d.deliveryId);
      if (!claimed) {
        this.logger.debug('notification delivery skipped', { ...log, status: 'pending' });
        return;
      }
      result = await channel.deliver(notification, to, { idempotencyKey: d.deliveryId });
    } catch (err) {
      const error = messageOf(err);
      if (lastAttempt) {
        await this.failed(d.orgId, d.deliveryId, error);
        this.logger.warn('notification delivery failed on its last attempt', { ...log, err });
        return;
      }
      await this.attemptFailed(d.orgId, d.deliveryId, error);
      this.logger.warn('notification delivery attempt failed', { ...log, err });
      throw err;
    }
    if (result.deadDeviceIds.length > 0) {
      await this.devices.removeDead(d.orgId, result.deadDeviceIds);
    }
    if (!result.accepted) {
      const error = result.error ?? NOT_ACCEPTED;
      await this.failed(d.orgId, d.deliveryId, error);
      this.logger.info('notification delivery failed: not accepted', { ...log, error });
      return;
    }
    await this.sent(d.orgId, d.deliveryId);
    this.logger.info('notification delivered', log);
  }

  private async sent(orgId: string, deliveryId: string): Promise<void> {
    await this.uow.run(async ({ automations, outbox }) => {
      await automations.markDeliverySent(orgId, deliveryId, new Date());
      await outbox.append([
        automationEvents.deliveryUpdated.make({
          orgId,
          data: { id: deliveryId, status: 'sent', lastError: null },
        }),
      ]);
    });
  }

  private async failed(orgId: string, deliveryId: string, error: string): Promise<void> {
    await this.uow.run(async ({ automations, outbox }) => {
      await automations.markDeliveryFailed(orgId, deliveryId, error);
      await outbox.append([
        automationEvents.deliveryUpdated.make({
          orgId,
          data: { id: deliveryId, status: 'failed', lastError: error },
        }),
      ]);
    });
  }

  private async attemptFailed(orgId: string, deliveryId: string, error: string): Promise<void> {
    await this.uow.run(async ({ automations, outbox }) => {
      await automations.recordDeliveryError(orgId, deliveryId, error);
      await outbox.append([
        automationEvents.deliveryUpdated.make({
          orgId,
          data: { id: deliveryId, status: 'pending', lastError: error },
        }),
      ]);
    });
  }
}
