import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Container } from '../../app/container.js';
import { Installation } from '../schemas/index.js';

export async function installationRoutes(
  app: FastifyInstance,
  container: Container,
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.route({
    method: 'GET',
    url: '/api/installation',
    schema: {
      operationId: 'getInstallation',
      tags: ['Installation'],
      summary: 'Read how the installation is set up',
      description:
        'Public: no session and no key. Tells a frontend whether to offer sign-up and creating an organization.',
      response: { 200: Installation },
    },
    handler: async () => container.installation,
  });
}
