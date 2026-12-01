import type { FastifyInstance } from 'fastify';
import type { Container } from '../../../app/container.js';
import { memberCommunityRoutes } from './community.js';
import { memberNotificationRoutes } from './notifications.js';
import { memberNotificationSettingsRoutes } from './notification-settings.js';
import { memberDeviceRoutes } from './devices.js';
import { memberProfileRoutes } from './profile.js';
import { memberProgressRoutes } from './progress.js';

export async function memberRoutes(app: FastifyInstance, container: Container): Promise<void> {
  await memberProfileRoutes(app, container);
  await memberCommunityRoutes(app, container);
  await memberProgressRoutes(app, container);
  await memberNotificationRoutes(app, container);
  await memberNotificationSettingsRoutes(app, container);
  await memberDeviceRoutes(app, container);
}
