import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Container } from '../../../app/container.js';
import { resolveActor, resolveCaller } from '../../scope.js';
import { ProfileDetail, UpdateProfile, refusals } from '../../schemas/index.js';

export async function memberProfileRoutes(
  app: FastifyInstance,
  container: Container,
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['Profile'];

  async function memberOf(req: FastifyRequest) {
    const caller = await resolveCaller(container, req);
    return { ...caller.actor, userId: caller.userId };
  }

  r.route({
    method: 'GET',
    url: '/api/member/profile',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberProfile',
      tags,
      summary: 'Read your profile',
      description:
        "For any active member of the organization; no permission is needed. Returns the caller's own profile: display name, headline, bio, photo and the free-form `extra`. The profile is the same in every organization the person is in, except the photo: `imageAssetId` and `imageUrl` are set only when the photo was uploaded in this organization. Before the first save every field is empty and both dates are null. 403 for a caller who is not an active member of the organization.",
      response: { 200: ProfileDetail, ...refusals(403) },
    },
    handler: async (req) =>
      container.queries.identity.getMemberProfile(await resolveActor(container, req)),
  });

  r.route({
    method: 'PATCH',
    url: '/api/member/profile',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'updateMemberProfile',
      tags,
      summary: 'Update your profile',
      description:
        'For any active member of the organization; no permission is needed. Changes only the fields sent; null clears one. Emits `identity.profile.updated`. Setting `imageAssetId` publishes that image as the profile photo in this organization, and clearing it withdraws the published copy. Returns the profile as `getMemberProfile` reads it afterwards. 400 when the body is invalid. 403 for a caller who is not an active member of the organization. 404 when `imageAssetId` is not a ready image the caller uploaded here as a member upload.',
      body: UpdateProfile,
      response: { 200: ProfileDetail, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const member = await memberOf(req);
      await container.identity.updateProfile(req.body, member);
      return container.queries.identity.getMemberProfile(member);
    },
  });
}
