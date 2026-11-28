import type { NotificationCategory } from '../types/index.js';
import type {
  ChannelRegistry,
  Logger,
  NotificationCategoryService,
  NotificationTypeRegistry,
} from '../shared/ports.js';
import type { Actor } from '../shared/actor.js';
import { NotFoundError } from '../shared/errors.js';
import { noopLogger } from '../shared/logger.js';
import {
  assertValidCategoryList,
  offeringConfigured,
  storedCategoryList,
} from '../shared/notification-categories.js';
import type { OrganizationsRepository } from './ports.js';

export type OrgNotificationCategoriesParams = {
  repo: Pick<OrganizationsRepository, 'findSettings' | 'patchSettings'>;
  types: NotificationTypeRegistry;
  channels: ChannelRegistry;
  logger?: Logger;
};

export class OrgNotificationCategories implements NotificationCategoryService {
  private readonly repo: Pick<OrganizationsRepository, 'findSettings' | 'patchSettings'>;
  private readonly types: NotificationTypeRegistry;
  private readonly channels: ChannelRegistry;
  private readonly logger: Logger;

  constructor(params: OrgNotificationCategoriesParams) {
    this.repo = params.repo;
    this.types = params.types;
    this.channels = params.channels;
    this.logger = params.logger ?? noopLogger;
  }

  async get(
    scopeId: string,
    actor: Actor,
  ): Promise<{ categories: NotificationCategory[]; source: 'default' | 'stored' }> {
    actor.permissions.require('notification_categories:read');
    this.assertOrg(scopeId, actor);
    const value = await this.repo.findSettings(actor.orgId, scopeId);
    const stored = storedCategoryList(value?.notificationCategories);
    return stored
      ? { categories: offeringConfigured(stored, this.channels.list()), source: 'stored' }
      : { categories: this.types.defaults('org'), source: 'default' };
  }

  async replace(
    scopeId: string,
    categories: NotificationCategory[],
    actor: Actor,
  ): Promise<{ categories: NotificationCategory[]; source: 'stored' }> {
    actor.permissions.require('notification_categories:write');
    this.assertOrg(scopeId, actor);
    const configured = this.channels.list();
    assertValidCategoryList(categories, 'org', this.types, configured);
    const ordered = offeringConfigured(categories, configured);
    await this.repo.patchSettings(actor.orgId, scopeId, {
      notificationCategories: ordered,
    });
    this.logger.info('org notification categories replaced', {
      orgId: actor.orgId,
      orgUserId: actor.id,
      keys: categories.map((category) => category.key),
    });
    return { categories: ordered, source: 'stored' };
  }

  async reset(scopeId: string, actor: Actor): Promise<void> {
    actor.permissions.require('notification_categories:write');
    this.assertOrg(scopeId, actor);
    await this.repo.patchSettings(actor.orgId, scopeId, {
      notificationCategories: null,
    });
    this.logger.info('org notification categories reset', {
      orgId: actor.orgId,
      orgUserId: actor.id,
    });
  }

  defaults(actor: Actor): NotificationCategory[] {
    actor.permissions.require('notification_categories:read');
    return this.types.defaults('org');
  }

  private assertOrg(scopeId: string, actor: Actor): void {
    if (scopeId !== actor.orgId) {
      throw new NotFoundError('Organization', scopeId);
    }
  }
}
