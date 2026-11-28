import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  DownloadIdParam,
  MemberDownload,
  MemberDownloadsPage,
  MemberDownloadsQuery,
  refusals,
} from '../../schemas/index.js';
import type { Container } from '../../../app/container.js';
import { resolveActor } from '../../scope.js';

export async function memberDownloadsRoutes(
  app: FastifyInstance,
  container: Container,
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const member = container.reporting.member;

  r.route({
    method: 'GET',
    url: '/api/member/downloads',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listMemberDownloads',
      tags: ['Content'],
      summary: 'List the downloads you can open',
      description:
        'For a member of the organization. A page of the published downloads you hold, directly or through a bundle, each with the number of files you can download from it.',
      querystring: MemberDownloadsQuery,
      response: { 200: MemberDownloadsPage, ...refusals(400, 403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return member.listDownloads(req.query, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/downloads/:downloadId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberDownload',
      tags: ['Content'],
      summary: 'One download you can open, with its files in order',
      description:
        'For a member of the organization who holds the download, or holds `downloads:read` on it (which also opens it unpublished). 404 otherwise.',
      params: DownloadIdParam,
      response: { 200: MemberDownload, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return member.getDownload(req.params.downloadId, actor);
    },
  });
}
