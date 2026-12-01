import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Container } from '../../../app/container.js';
import { resolveActor } from '../../scope.js';
import {
  CommentView,
  PageQuery,
  PostCommentsPage,
  PostComment,
  PostIdParam,
  refusals,
} from '../../schemas/index.js';

export async function memberPostRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['Posts'];

  r.route({
    method: 'GET',
    url: '/api/member/posts/:postId/comments',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listPostComments',
      tags,
      summary: "Read a post's comments",
      description:
        'For anyone who can read the post. Pages by top-level comment, oldest first. Each page carries its top-level comments and all of their replies; `total` counts top-level comments.',
      params: PostIdParam,
      querystring: PageQuery,
      response: { 200: PostCommentsPage, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.discussion.postComments(req.params.postId, req.query, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/posts/:postId/comments',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'createPostComment',
      tags,
      summary: 'Comment on a post',
      description:
        'For anyone who can read the post, while its comments are open (403 otherwise). Replies nest one level. 409 when the post is not published.',
      params: PostIdParam,
      body: PostComment,
      response: { 201: CommentView, ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const comment = await container.discussion.postComment(
        { postId: req.params.postId, parentId: req.body.parentId, body: req.body.body },
        actor,
      );
      return reply.code(201).send(comment);
    },
  });
}
