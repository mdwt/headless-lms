import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Container } from '../../app/container.js';
import type { ServerConfig } from '../config.js';
import { registerRoutes } from '../routes.js';
import { registerAuth } from './auth.js';
import { registerOpenApi } from './openapi.js';
import { errorHandler } from './error-handler.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';

type Operation = {
  method: string;
  operationId?: string;
  parameters?: unknown[];
  tags?: string[];
  summary?: string;
  description?: string;
  requestBody?: { content: Record<string, { schema: unknown }> };
  responses: Record<
    string,
    { description?: string; content?: Record<string, { schema: JsonSchema }> }
  >;
};
type JsonSchema = {
  type?: string;
  format?: string;
  enum?: unknown[];
  nullable?: boolean;
  description?: string;
  $ref?: string;
  allOf?: JsonSchema[];
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
};
type Document = {
  tags: { name: string }[];
  components?: { schemas?: Record<string, unknown> };
  paths: Record<string, Record<string, Operation>>;
};

const STAFFLESS = new Set([
  'createOrganization',
  'getApp',
  'getInstallation',
  'getInvite',
  'acceptInvite',
  'getMemberProfile',
  'createPlatformOrganization',
  'createPlatformApiKey',
  'getPlatformOrganization',
  'updatePlatformOrganization',
]);

const PUBLIC = new Set(['getInvite', 'getApp', 'getInstallation']);

const anything: unknown = new Proxy(() => anything, { get: () => anything });

let app: FastifyInstance;
let operations: Operation[];
let document: Document;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerOpenApi(app, { publicUrl: 'http://localhost' } as ServerConfig);
  registerAuth(
    app,
    new Proxy(
      {
        mcp: mcpEndpoints({
          authBaseURL: 'https://lms.example.com',
          adminAppUrl: 'https://admin.example.com',
        }),
      },
      { get: (target, key) => (key === 'mcp' ? target.mcp : anything) },
    ) as unknown as Container,
  );
  registerRoutes(app, anything as Container);
  await app.ready();
  document = app.swagger() as unknown as Document;
  operations = Object.entries(document.paths)
    .filter(([path]) => path.startsWith('/api/') && !path.startsWith('/api/auth/'))
    .flatMap(([, methods]) =>
      Object.entries(methods).map(([method, op]) => ({ ...op, method: method.toUpperCase() })),
    );
  declaredTags = new Set(document.tags.map((tag) => tag.name));
});

afterAll(async () => {
  await app.close();
});

let declaredTags: Set<string>;

describe('the OpenAPI contract', () => {
  it('declares every tag a route uses', () => {
    expect(operations.length).toBeGreaterThan(200);
    const used = new Set(operations.flatMap((op) => op.tags ?? []));
    expect([...used].filter((tag) => !declaredTags.has(tag))).toEqual([]);
  });

  it('gives every route a summary and a description', () => {
    const bare = operations.filter((op) => !op.summary || !op.description);
    expect(bare.map((op) => op.operationId)).toEqual([]);
  });

  it('gives every route its own summary', () => {
    const seen = new Map<string, string[]>();
    for (const op of operations) {
      seen.set(op.summary!, [...(seen.get(op.summary!) ?? []), op.operationId!]);
    }
    expect([...seen.values()].filter((ids) => ids.length > 1)).toEqual([]);
  });

  it('keeps the validation issues on every 400', () => {
    const stripped = operations.filter((op) => {
      const schema = op.responses['400']?.content?.['application/json']?.schema;
      return schema && !schema.properties?.issues;
    });
    expect(stripped.map((op) => op.operationId)).toEqual([]);
  });

  it('declares 403 on every route that needs staff or org membership', () => {
    const missing = operations.filter(
      (op) => !STAFFLESS.has(op.operationId!) && !op.responses['403'],
    );
    expect(missing.map((op) => op.operationId)).toEqual([]);
  });

  it('declares every status its description names', () => {
    const undeclared = operations.flatMap((op) =>
      [...(op.description ?? '').matchAll(/(?<![\w.\-/])([45]\d\d)(?![\w.\-/])/g)]
        .map((match) => match[1]!)
        .filter((status) => !op.responses[status])
        .map((status) => `${op.operationId} ${status}`),
    );
    expect([...new Set(undeclared)]).toEqual([]);
  });

  it('describes date inputs as date-times', () => {
    const createPost = operations.find((op) => op.operationId === 'createPost')!;
    const body = createPost.requestBody!.content['application/json']!.schema as JsonSchema;
    expect(body.properties!.scheduledAt).toMatchObject({ format: 'date-time' });
  });

  it('changes the settings of a community through its one update', () => {
    const ids = operations.map((op) => op.operationId);
    expect(ids).not.toContain('patchCommunitySettings');
    expect(ids).not.toContain('publishCommunity');
    expect(ids).not.toContain('unpublishCommunity');
    const update = operations.find((op) => op.operationId === 'updateCommunity')!;
    const body = update.requestBody!.content['application/json']!.schema as JsonSchema;
    expect(Object.keys(body.properties!)).toContain('settings');
  });

  it('serves events, communities and spaces at one URL each', () => {
    const ids = operations.map((op) => op.operationId);
    for (const gone of [
      'listMemberEvents',
      'getMemberEvent',
      'listEventAssets',
      'getMemberCommunityHome',
      'getMemberSpace',
      'listCommunitySpaces',
    ]) {
      expect(ids).not.toContain(gone);
    }
    for (const kept of [
      'listEvents',
      'getEvent',
      'getEventCalendar',
      'listCommunities',
      'getCommunity',
      'listSpaces',
      'getSpace',
    ]) {
      expect(ids).toContain(kept);
    }
  });

  it('names in the community reads only the fields they return', () => {
    for (const id of ['getCommunity', 'listCommunities']) {
      const op = operations.find((one) => one.operationId === id)!;
      const fields = new Set<string>();
      const collect = (schema: JsonSchema | undefined): void => {
        if (!schema) {
          return;
        }
        for (const [name, field] of Object.entries(schema.properties ?? {})) {
          fields.add(name);
          collect(field);
        }
        collect(schema.items);
      };
      collect(op.responses['200']!.content!['application/json']!.schema);
      const named = [...(op.description ?? '').matchAll(/`([a-z][a-zA-Z]+)`/g)].map((m) => m[1]!);
      const params = ['search', 'status', 'permitted', 'sort'];
      expect(named.filter((name) => !fields.has(name) && !params.includes(name))).toEqual([]);
    }
  });

  it('bounds every progress percentage of a course to 0 to 100', () => {
    const response = (id: string) =>
      operations.find((op) => op.operationId === id)!.responses['200']!.content![
        'application/json'
      ]!.schema;
    for (const progress of [
      response('listCourseLearners').properties!.rows!.items!.properties!.progress!,
      response('getCourseProgress').properties!.progress!,
    ]) {
      expect(progress).toMatchObject({ minimum: 0, maximum: 100 });
    }
  });

  it('declares the event calendar file as text/calendar', () => {
    const op = operations.find((one) => one.operationId === 'getEventCalendar')!;
    expect(Object.keys(op.responses['200']!.content!)).toEqual(['text/calendar']);
  });

  it('lists null among the values of a nullable enum', () => {
    const nullableEnums: JsonSchema[] = [];
    const visit = (value: unknown) => {
      if (Array.isArray(value)) {
        value.forEach(visit);
        return;
      }
      if (value === null || typeof value !== 'object') {
        return;
      }
      const schema = value as JsonSchema;
      if (schema.nullable === true && Array.isArray(schema.enum)) {
        nullableEnums.push(schema);
      }
      Object.values(value).forEach(visit);
    };
    visit(document);
    expect(nullableEnums.length).toBeGreaterThan(0);
    expect(nullableEnums.filter((schema) => !schema.enum!.includes(null))).toEqual([]);
    const response = (id: string) =>
      operations.find((op) => op.operationId === id)!.responses['200']!.content![
        'application/json'
      ]!.schema;
    expect(response('getSpace').properties!.standing!.enum).toContain(null);
    expect(response('listMemberDevices').items!.properties!.environment!.enum).toContain(null);
  });

  it('keeps the description of a field that refers to a shared schema', () => {
    const withSiblings: unknown[] = [];
    const visit = (value: unknown) => {
      if (Array.isArray(value)) {
        value.forEach(visit);
        return;
      }
      if (value === null || typeof value !== 'object') {
        return;
      }
      if ('$ref' in value && Object.keys(value).length > 1) {
        withSiblings.push(value);
      }
      Object.values(value).forEach(visit);
    };
    visit(document);
    expect(withSiblings).toEqual([]);
    const getPost = operations.find((op) => op.operationId === 'getPost')!;
    const post = getPost.responses['200']!.content!['application/json']!.schema;
    expect(post.properties!.extra).toEqual({
      description: 'Free-form JSON the author stored with the post.',
      allOf: [{ $ref: '#/components/schemas/JsonValue' }],
    });
  });

  it('declares every status the server can send', async () => {
    const probe = Fastify();
    probe.setErrorHandler(errorHandler);
    const methods = [...new Set(operations.map((op) => op.method))];
    for (const method of methods) {
      probe.route({ method: method as 'GET', url: '/probe', handler: async () => ({}) });
    }
    await probe.ready();
    const framework = new Map<string, Set<string>>();
    for (const method of methods) {
      const sent = new Set<string>();
      for (const request of [
        { headers: { 'content-type': 'application/xml' }, payload: '<a/>' },
        {
          headers: { 'content-type': 'application/json' },
          payload: JSON.stringify({ text: 'x'.repeat(1_048_576) }),
        },
      ]) {
        const reply = await probe.inject({ method: method as 'GET', url: '/probe', ...request });
        if (reply.statusCode >= 400) {
          sent.add(String(reply.statusCode));
        }
      }
      framework.set(method, sent);
    }
    await probe.close();
    expect(framework.get('POST')).toEqual(new Set(['413', '415']));
    const undeclared = operations.flatMap((op) => {
      const expected = new Set([
        '500',
        ...framework.get(op.method)!,
        ...(PUBLIC.has(op.operationId!) ? [] : ['401']),
        ...(op.requestBody || op.parameters?.length ? ['400'] : []),
      ]);
      return [...expected]
        .filter((status) => !op.responses[status])
        .map((status) => `${op.method} ${op.operationId} ${status}`);
    });
    expect(undeclared).toEqual([]);
  });

  it('describes the 413 and 415 refusals', () => {
    const createPost = operations.find((op) => op.operationId === 'createPost')!;
    expect(createPost.responses['413']).toMatchObject({
      description: expect.stringContaining('larger than 1 MiB'),
    });
    expect(createPost.responses['415']).toMatchObject({
      description: expect.stringContaining('application/json'),
    });
  });
});
