import type { FastifyInstance } from 'fastify';
import type { Container } from '../app/container.js';
import { communitiesRoutes } from './routes/communities.js';
import { communityModerationRoutes } from './routes/community-moderation.js';
import { coursesRoutes } from './routes/courses.js';
import { downloadsRoutes } from './routes/downloads.js';
import { eventsRoutes } from './routes/events.js';
import { bundlesRoutes } from './routes/bundles.js';
import { memberRoutes } from './routes/member/index.js';
import { discussionRoutes } from './routes/discussion.js';
import { activitiesRoutes } from './routes/activities.js';
import { entitlementsRoutes } from './routes/entitlements.js';
import { automationsRoutes } from './routes/automations.js';
import { webhooksRoutes } from './routes/webhooks.js';
import { organizationsRoutes } from './routes/organizations.js';
import { appsRoutes } from './routes/apps.js';
import { installationRoutes } from './routes/installation.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { courseAnalyticsRoutes } from './routes/course-analytics.js';
import { assetsRoutes } from './routes/assets.js';
import { integrationsRoutes } from './routes/integrations.js';
import { accessRoutes } from './routes/access.js';
import { platformRoutes } from './routes/platform.js';
import { postsRoutes } from './routes/posts.js';
import { chatRoutes } from './routes/chats.js';
import { videoHostRoutes } from './routes/video-hosts.js';
import { automationEngineRoutes } from './routes/automation-engine.js';
import { registerPlatformAuth } from './plugins/platform.js';

export function registerRoutes(app: FastifyInstance, container: Container): void {
  app.get('/health', async () => ({ status: 'ok' }));

  app.register(async (instance) => {
    // instance.addHook('onRequest', instance.requireSession);
    await organizationsRoutes(instance, container);
    await appsRoutes(instance, container);
    await installationRoutes(instance, container);
  });

  app.register(async (instance) => {
    instance.addHook('onRequest', instance.requireOrgSession);
    await coursesRoutes(instance, container);
    await communitiesRoutes(instance, container);
    await communityModerationRoutes(instance, container);
    await downloadsRoutes(instance, container);
    await eventsRoutes(instance, container);
    await bundlesRoutes(instance, container);
    await memberRoutes(instance, container);
    await discussionRoutes(instance, container);
    await activitiesRoutes(instance, container);
    await entitlementsRoutes(instance, container);
    await automationsRoutes(instance, container);
    await webhooksRoutes(instance, container);
    await dashboardRoutes(instance, container);
    await courseAnalyticsRoutes(instance, container);
    await assetsRoutes(instance, container);
    await integrationsRoutes(instance, container);
    await accessRoutes(instance, container);
    await postsRoutes(instance, container);
    await chatRoutes(instance, container);
  });

  app.register(async (instance) => {
    await videoHostRoutes(instance, container);
  });

  const engine = container.automationEngine;
  if (engine.handleCallback) {
    const handleCallback = engine.handleCallback.bind(engine);
    app.register(async (instance) => {
      await automationEngineRoutes(instance, handleCallback);
    });
  }

  const platform = container.platform;
  if (platform) {
    app.register(async (instance) => {
      registerPlatformAuth(instance, platform);
      await platformRoutes(instance, container);
    });
  }
}
