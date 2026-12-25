import { createRequire } from "node:module";
import { describe, it } from "vitest";
import { RuleTester } from "eslint";

const require = createRequire(import.meta.url);
const plugin = require("./index.cjs");

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  parser: require.resolve("@typescript-eslint/parser"),
  parserOptions: { ecmaVersion: 2022, sourceType: "module" },
});

const tables = {
  entitlements: "entitlements",
  courses: "content",
  org_users: "organizations",
  ba_session: "better-auth",
  credentials: "credentials",
};

tester.run("translate-db-errors", plugin.rules["translate-db-errors"], {
  valid: [
    "export class DrizzleAssetsQueries { list() { return this.db.select(); } }\ntranslateDbErrors(DrizzleAssetsQueries);",
    "export class DrizzleOutboxAppender { append() {} }\nexport class DrizzleOutboxStore { claim() {} }\ntranslateDbErrors(DrizzleOutboxAppender);\ntranslateDbErrors(DrizzleOutboxStore);",
  ],
  invalid: [
    {
      code: "export class DrizzleAssetsQueries { list() { return this.db.select(); } }",
      errors: [{ messageId: "missing", data: { name: "DrizzleAssetsQueries" } }],
    },
    {
      code: "export class DrizzleAssetsQueries { list() { return this.db.select(); } }\nexport class DrizzleOutboxStore { claim() {} }\ntranslateDbErrors(DrizzleAssetsQueries);",
      errors: [{ messageId: "missing", data: { name: "DrizzleOutboxStore" } }],
    },
  ],
});

tester.run("sql-tables in a repository", plugin.rules["sql-tables"], {
  valid: [
    {
      code: "const q = sql`select e.id from entitlements e where e.org_id = ${orgId}`;",
      options: [{ tables, allow: ["entitlements"] }],
    },
    {
      code: "const q = sql`select 1 from unnest(${ids}) with ordinality as named(id, position)`;",
      options: [{ tables, allow: ["entitlements"] }],
    },
    {
      code: "const message = `courses from entitlements`;",
      options: [{ tables, allow: [] }],
    },
  ],
  invalid: [
    {
      code: "const q = sql`select e.id from entitlements e join courses c on c.id = e.content_id`;",
      options: [{ tables, allow: ["entitlements"] }],
      errors: [{ messageId: "foreign", data: { table: "courses", module: "content", reason: "" } }],
    },
    {
      code: "const q = sql<string>`update org_users set status = 'active' where id = ${id}`;",
      options: [{ tables, allow: ["entitlements"] }],
      errors: [{ messageId: "foreign" }],
    },
    {
      code: 'const q = sql.raw("insert into courses (id) values (1)");',
      options: [{ tables, allow: ["entitlements"] }],
      errors: [{ messageId: "foreign" }],
    },
  ],
});

tester.run("sql-tables in a query", plugin.rules["sql-tables"], {
  valid: [
    {
      code: "const q = sql`select e.id, c.title from entitlements e join courses c on c.id = e.content_id join org_users u on u.id = e.org_user_id`;",
      options: [{ tables, allow: ["entitlements", "content", "organizations"] }],
    },
  ],
  invalid: [
    {
      code: "const q = sql`select s.ip_address from org_users u join ba_session s on s.user_id = u.id`;",
      options: [{ tables, allow: ["entitlements", "content", "organizations"] }],
      errors: [
        { messageId: "foreign", data: { table: "ba_session", module: "better-auth", reason: "" } },
      ],
    },
    {
      code: 'const q = sql`select value from "credentials" where org_id = ${orgId}`;',
      options: [{ tables, allow: ["entitlements", "content", "organizations"] }],
      errors: [{ messageId: "foreign" }],
    },
  ],
});

tester.run("no-writes", plugin.rules["no-writes"], {
  valid: [
    "const rows = await db.select({ id: orgUsers.id }).from(orgUsers).where(eq(orgUsers.orgId, orgId));",
    "const rows = await db.execute(sql`select updated_at, deleted_at from notifications where org_id = ${orgId}`);",
    "const rows = await db.execute(sql`with latest as (select max(created_at) from posts) select * from latest`);",
  ],
  invalid: [
    {
      code: "await db.update(notifications).set({ readAt: now }).where(eq(notifications.orgId, orgId));",
      errors: [{ messageId: "method", data: { method: "update" } }],
    },
    {
      code: "await this.db.insert(notifications).values(row);",
      errors: [{ messageId: "method", data: { method: "insert" } }],
    },
    {
      code: "await tx.delete(notifications).where(eq(notifications.id, id));",
      errors: [{ messageId: "method", data: { method: "delete" } }],
    },
    {
      code: "await db.execute(sql`UPDATE notifications SET read_at = now() WHERE org_id = ${orgId}`);",
      errors: [{ messageId: "sql", data: { statement: "UPDATE notifications SET" } }],
    },
    {
      code: "await db.execute(sql`with gone as (delete from notifications where org_id = ${orgId} returning id) select count(*) from gone`);",
      errors: [{ messageId: "sql" }],
    },
    {
      code: "await db.execute(sql`insert into notifications (id) values (${id})`);",
      errors: [{ messageId: "sql" }],
    },
    {
      code: "await db.execute(sql`update ${schema.orgUsers} set status = 'active' where id = ${id}`);",
      errors: [{ messageId: "sql", data: { statement: "update ${…} set" } }],
    },
    {
      code: "await db.execute(sql`select id from notifications where id = ${id} for update`);",
      errors: [{ messageId: "sql", data: { statement: "for update" } }],
    },
    {
      code: "await db.execute(sql`select nextval('notifications_seq')`);",
      errors: [{ messageId: "sql" }],
    },
    {
      code: "await db.execute(sql`select set_config('app.org', ${orgId}, true)`);",
      errors: [{ messageId: "sql" }],
    },
  ],
});

tester.run("no-paged-repository", plugin.rules["no-paged-repository"], {
  valid: [
    "interface OrganizationsRepository { findById(orgId: string, id: string): Promise<OrgUser | null>; save(user: OrgUser): Promise<void>; }",
    "interface OrganizationsQueries { listMembers(orgId: string, query: MemberQuery): Promise<Page<MemberListItem>>; }",
  ],
  invalid: [
    {
      code: "interface OrganizationsRepository { listMembers(orgId: string, query: MemberQuery): Promise<Page<Member>>; }",
      errors: [{ messageId: "paged", data: { name: "OrganizationsRepository.listMembers" } }],
    },
    {
      code: "interface DiscussionRepository { listComments: (orgId: string) => Promise<CommentsPage>; }",
      errors: [{ messageId: "paged", data: { name: "DiscussionRepository.listComments" } }],
    },
  ],
});

tester.run("sql-tables with qualified names and table lists", plugin.rules["sql-tables"], {
  valid: [
    {
      code: "const q = sql`select x.id from unnest(${ids}) as x(id), entitlements e where e.id = x.id`;",
      options: [{ tables, allow: ["entitlements"] }],
    },
    {
      code: "const q = sql`select extract(epoch from e.granted_at) from entitlements e`;",
      options: [{ tables, allow: ["entitlements"] }],
    },
    {
      code: "const q = sql`select e.id from public.entitlements e where e.org_id = ${orgId}`;",
      options: [{ tables, allow: ["entitlements"] }],
    },
  ],
  invalid: [
    {
      code: "const q = sql`select u.id from public.ba_session u`;",
      options: [{ tables, allow: ["entitlements", "organizations"] }],
      errors: [
        { messageId: "foreign", data: { table: "ba_session", module: "better-auth", reason: "" } },
      ],
    },
    {
      code: 'const q = sql`select u.id from "public"."ba_session" u`;',
      options: [{ tables, allow: ["entitlements", "organizations"] }],
      errors: [{ messageId: "foreign" }],
    },
    {
      code: "const q = sql`select u.id from org_users u, ba_session s where s.user_id = u.id`;",
      options: [{ tables, allow: ["organizations"] }],
      errors: [
        { messageId: "foreign", data: { table: "ba_session", module: "better-auth", reason: "" } },
      ],
    },
    {
      code: "const q = sql`select e.id from entitlements as e, courses where courses.id = e.content_id`;",
      options: [{ tables, allow: ["entitlements"] }],
      errors: [{ messageId: "foreign", data: { table: "courses", module: "content", reason: "" } }],
    },
    {
      code: "const q = sql`select 1 from entitlements e, org_users u, public.credentials c`;",
      options: [{ tables, allow: ["entitlements"] }],
      errors: [{ messageId: "foreign" }, { messageId: "foreign" }],
    },
  ],
});

tester.run("no-writes on database receivers only", plugin.rules["no-writes"], {
  valid: [
    "const seen = new Set(ids); seen.delete(id);",
    "const byId = new Map(); byId.delete(key); cache.update(row);",
    "this.pending.delete(id);",
    {
      code: "await db.delete(rows);",
      options: [{ receivers: ["queryDb"] }],
    },
  ],
  invalid: [
    {
      code: "await this.db.delete(notifications).where(eq(notifications.id, id));",
      errors: [{ messageId: "method", data: { method: "delete" } }],
    },
    {
      code: "await db.transaction(async (t) => t).insert(notifications);",
      errors: [{ messageId: "method", data: { method: "insert" } }],
    },
    {
      code: "await queryDb.update(notifications).set({ readAt: now });",
      options: [{ receivers: ["queryDb"] }],
      errors: [{ messageId: "method", data: { method: "update" } }],
    },
  ],
});

const route = (method: string, url: string, handler: string, response = "{ 200: Thing }") =>
  `export async function routes(app, container) {
  const r = app.withTypeProvider();
  const queries = container.queries.things;
  const things = container.things;
  r.route({ method: '${method}', url: '${url}', schema: { response: ${response} }, handler: ${handler} });
}`;

const tool = (kind: string, call: string, output = "Thing") =>
  `export const tools = [defineTool({ name: 'a_tool', kind: '${kind}', output: ${output}, call: ${call} })];`;

tester.run("get-calls-one-query", plugin.rules["get-calls-one-query"], {
  valid: [
    route(
      "GET",
      "/api/things",
      "async (req) => queries.listThings(req.query, await resolveActor(container, req))",
    ),
    route(
      "GET",
      "/api/things/:id",
      "async (req) => container.queries.things.getThing(req.params.id, await resolveActor(container, req))",
    ),
    {
      code: route("GET", "/api/catalog", "async () => things.catalog()"),
      options: [{ exceptions: [{ method: "GET", url: "/api/catalog", reason: "a code catalog" }] }],
    },
    route("POST", "/api/things", "async (req) => things.create(req.body)"),
    tool(
      "read",
      "(input, { container, caller }) => container.queries.things.listThings(input, caller.actor)",
    ),
    tool(
      "read",
      "async (_input, { container, caller }) => ({ rows: await container.queries.things.listThings({}, caller.actor) })",
    ),
    {
      code: tool("read", "(_input, { container }) => container.things.catalog()"),
      options: [{ exceptions: [{ tool: "a_tool", reason: "a code catalog" }] }],
    },
  ],
  invalid: [
    {
      code: route("GET", "/api/things", "async () => things.list()"),
      errors: [
        { messageId: "none", data: { endpoint: "GET /api/things" } },
        { messageId: "service", data: { endpoint: "GET /api/things", name: "things.list" } },
      ],
    },
    {
      code: route(
        "GET",
        "/api/things/:id",
        "async (req) => { const actor = await resolveActor(container, req); const [a, b] = await Promise.all([queries.getThing(req.params.id, actor), queries.listParts(req.params.id, actor)]); return { ...a, parts: b }; }",
      ),
      errors: [{ messageId: "many", data: { endpoint: "GET /api/things/:id", count: "2" } }],
    },
    {
      code: route(
        "GET",
        "/api/things/:id",
        "async (req) => { const actor = await resolveActor(container, req); const owner = await container.organizations.getById(actor.orgId); return queries.getThing(req.params.id, actor, owner); }",
      ),
      errors: [
        {
          messageId: "service",
          data: { endpoint: "GET /api/things/:id", name: "organizations.getById" },
        },
      ],
    },
    {
      code: route("GET", "/api/catalog", "async () => things.catalog()"),
      options: [{ exceptions: [{ method: "GET", url: "/api/other", reason: "a code catalog" }] }],
      errors: [{ messageId: "none" }, { messageId: "service" }],
    },
    {
      code: tool("read", "(_input, { container, caller }) => container.things.list(caller.actor)"),
      errors: [
        { messageId: "none", data: { endpoint: "tool a_tool" } },
        { messageId: "service", data: { endpoint: "tool a_tool", name: "things.list" } },
      ],
    },
    {
      code:
        "async function enrich(container, actor) { return container.things.owner(actor); }\n" +
        route(
          "GET",
          "/api/things",
          "async (req) => { const actor = await resolveActor(container, req); return { ...(await queries.listThings(req.query, actor)), owner: await enrich(container, actor) }; }",
        ),
      errors: [
        { messageId: "service", data: { endpoint: "GET /api/things", name: "things.owner" } },
      ],
    },
    {
      code: route(
        "GET",
        "/api/things/:id",
        "async (req) => container.queries[req.params.context].getThing(req.params.id, await resolveActor(container, req))",
      ),
      errors: [{ messageId: "none" }, { messageId: "opaque" }],
    },
    {
      code: route(
        "GET",
        "/api/things/:id",
        "async (req) => queries.getThing(req.params.id, await resolveActor(container, req)).then(container.things.touch)",
      ),
      errors: [
        { messageId: "service", data: { endpoint: "GET /api/things/:id", name: "things.touch" } },
      ],
    },
  ],
});

tester.run("command-not-query", plugin.rules["command-not-query"], {
  valid: [
    route(
      "POST",
      "/api/things",
      "async (req, reply) => { const actor = await resolveActor(container, req); const id = await things.create(req.body, actor); return reply.code(201).send(await queries.getThing(id, actor)); }",
      "{ 201: Thing }",
    ),
    route(
      "DELETE",
      "/api/things/:id",
      "async (req, reply) => { await things.remove(req.params.id, await resolveActor(container, req)); return reply.code(204).send(); }",
      "{ 204: z.void(), ...refusals(403, 404) }",
    ),
    {
      code: route("POST", "/api/keys", "async (req) => things.createKey(req.body)"),
      options: [
        { exceptions: [{ method: "POST", url: "/api/keys", reason: "returns a secret once" }] },
      ],
    },
    route("GET", "/api/things", "async () => things.list()"),
    tool(
      "write",
      "async (input, { container, caller }) => { await container.things.update(input, caller.actor); return container.queries.things.getThing(input.id, caller.actor); }",
    ),
    tool(
      "destructive",
      "({ id }, { container, caller }) => container.things.remove(id, caller.actor)",
      "undefined",
    ),
  ],
  invalid: [
    {
      code: route(
        "PATCH",
        "/api/things/:id",
        "async (req) => { const actor = await resolveActor(container, req); const before = await queries.getThing(req.params.id, actor); await things.update(before, actor); return queries.getThing(req.params.id, actor); }",
      ),
      errors: [
        {
          messageId: "queryFirst",
          data: { endpoint: "PATCH /api/things/:id", name: "queries.things.getThing" },
        },
        { messageId: "manyQueries", data: { endpoint: "PATCH /api/things/:id", count: "2" } },
      ],
    },
    {
      code: route(
        "POST",
        "/api/things",
        "async (req) => { const actor = await resolveActor(container, req); const id = await things.create(req.body, actor); await container.entitlements.grant({ id }, actor); return queries.getThing(id, actor); }",
      ),
      errors: [
        {
          messageId: "manyCommands",
          data: { endpoint: "POST /api/things", name: "entitlements.grant" },
        },
      ],
    },
    {
      code: route("POST", "/api/things", "async (req) => queries.getThing(req.body.id, req.actor)"),
      errors: [{ messageId: "none", data: { endpoint: "POST /api/things" } }],
    },
    {
      code: route(
        "PATCH",
        "/api/things/:id",
        "async (req) => things.update(req.params.id, req.body)",
      ),
      errors: [{ messageId: "noReadBack", data: { endpoint: "PATCH /api/things/:id" } }],
    },
    {
      code: tool(
        "write",
        "(input, { container, caller }) => container.things.create(input, caller.actor)",
      ),
      errors: [{ messageId: "noReadBack", data: { endpoint: "tool a_tool" } }],
    },
  ],
});

tester.run("rethrow-redirect", plugin.rules["rethrow-redirect"], {
  valid: [
    `try {
      await save();
    } catch (e) {
      unstable_rethrow(e);
      toast.error("Couldn't create course", { description: UNREACHABLE });
    }`,
    `try { JSON.parse(text); } catch { setRaw(text); }`,
    `try { await save(); } catch (e) { log(e); }`,
    `void listAction(id)
      .then((res) => setResult(res))
      .catch((e) => {
        unstable_rethrow(e);
        if (cancelled) return;
        setResult({ error: UNREACHABLE });
      });`,
    `upload(file).catch((err) => {
      unstable_rethrow(err);
      throw new Error(UNREACHABLE);
    });`,
    `getCommunity(id).catch((err) => {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    });`,
    `signOut().catch(onFailure);`,
    `Promise.all(pending).catch(() => {});`,
    `poll().catch(() => {
      setTimeout(retry, 1000);
    });`,
    `poll().catch(() => setInterval(tick, 1000));`,
    `poll().catch(() => setImmediate(retry));`,
  ],
  invalid: [
    {
      code: `try {
        await save();
      } catch {
        toast.error("Couldn't create course", { description: UNREACHABLE });
      }`,
      errors: [{ messageId: "swallowed", data: { binding: "error" } }],
    },
    {
      code: `try {
        await save();
      } catch (e) {
        toast.error("Couldn't save", { description: UNREACHABLE });
        unstable_rethrow(e);
      }`,
      errors: [{ messageId: "swallowed" }],
    },
    {
      code: `save().catch(() => {
        toast.error("Couldn't save", { description: UNREACHABLE });
      });`,
      errors: [{ messageId: "swallowedPromise", data: { binding: "error" } }],
    },
    {
      code: `void listAction(id).catch((e) => {
        if (cancelled) return;
        setResult({ error: UNREACHABLE });
      });`,
      errors: [{ messageId: "swallowedPromise", data: { binding: "e" } }],
    },
    {
      code: `save().catch((e) => setFailed(true));`,
      errors: [{ messageId: "swallowedPromise", data: { binding: "e" } }],
    },
    {
      code: `upload(file).catch((err) => {
        throw new Error(UNREACHABLE);
      });`,
      errors: [{ messageId: "swallowedPromise", data: { binding: "err" } }],
    },
    {
      code: `save().catch((e) => {
        setError(UNREACHABLE);
        unstable_rethrow(e);
      });`,
      errors: [{ messageId: "swallowedPromise", data: { binding: "e" } }],
    },
    {
      code: `save().catch(({ message }) => toast.error(message));`,
      errors: [{ messageId: "destructuredPromise" }],
    },
    {
      code: `try {
        await save();
      } catch ({ message }) {
        toast.error(message);
      }`,
      errors: [{ messageId: "destructured" }],
    },
  ],
});

tester.run("describe-logged-error", plugin.rules["describe-logged-error"], {
  valid: [
    "logger.error('outbox poll failed', { error: describeError(err) });",
    "this.logger.warn('pubsub connect failed', { error: describeError(error) });",
    "request.log.error({ err: error }, 'unhandled error');",
    "return { accepted: false, deadDeviceIds: [], error: err.message };",
    "console.error((error as Error).message);",
    "logger.warn('upstream rejected the request', { error: String(status) });",
  ],
  invalid: [
    {
      code: "logger.error('outbox poll failed', { error: String(err) });",
      errors: [{ messageId: "cause" }],
    },
    {
      code: "logger.warn('pubsub connect failed', { error: (error as Error).message });",
      errors: [{ messageId: "cause" }],
    },
    {
      code: "this.logger.error('pubsub handler failed', { channel, error: (error as Error).message });",
      errors: [{ messageId: "cause" }],
    },
    {
      code: "logger.warn('database connection lost', { error: error.message });",
      errors: [{ messageId: "cause" }],
    },
    {
      code: "log.error('delivery failed', { error: err instanceof Error ? err.message : String(err) });",
      errors: [{ messageId: "cause" }],
    },
    {
      code: "logger.error('outbox poll failed', { error: err?.message });",
      errors: [{ messageId: "cause" }],
    },
  ],
});

tester.defineRule("react-hooks/exhaustive-deps", { create: () => ({}) });
tester.defineRule("react-hooks/exhaustive-deps-extra", { create: () => ({}) });
tester.defineRule("no-console", { create: () => ({}) });

tester.run("exhaustive-deps-disable", plugin.rules["exhaustive-deps-disable"], {
  valid: [
    "useEffect(() => report(id), [id]); // eslint-disable-next-line react-hooks/exhaustive-deps -- report on change only",
    "useEffect(() => report(id), [id]); // eslint-disable-next-line react-hooks/exhaustive-deps, no-console -- report on change only",
    "useEffect(() => report(id), [id]); // eslint-disable-next-line no-console -- react-hooks/exhaustive-deps",
    "useEffect(() => report(id), [id]); // eslint-disable-next-line react-hooks/exhaustive-deps-extra",
  ],
  invalid: [
    {
      code: "useEffect(() => reset(form), [open]); // eslint-disable-next-line react-hooks/exhaustive-deps",
      errors: [{ messageId: "suppressed", line: 1 }],
    },
    {
      code: "useEffect(() => reset(form), [open]); // eslint-disable-next-line no-console,react-hooks/exhaustive-deps",
      errors: [{ messageId: "suppressed", line: 1 }],
    },
    {
      code: "useEffect(() => reset(form), [open]); // eslint-disable-next-line react-hooks/exhaustive-deps, no-console",
      errors: [{ messageId: "suppressed", line: 1 }],
    },
    {
      code: "useEffect(() => reset(form), [open]); // eslint-disable-next-line react-hooks/exhaustive-deps -- ",
      errors: [{ messageId: "suppressed", line: 1 }],
    },
    {
      code: "useEffect(() => reset(form), [open]); // eslint-disable-next-line react-hooks/exhaustive-deps",
      options: [{ resetHelpers: true }],
      errors: [{ messageId: "resetHelpers", line: 1 }],
    },
  ],
});

tester.run("display-name", plugin.rules["display-name"], {
  valid: [
    {
      code: "import { displayName } from '@headless-lms/core/shared/person-name'; export const name = displayName(person, person.email);",
    },
    {
      code: "export const classes = inputs.filter(Boolean).join(' ');",
    },
    {
      code: "export const label = `${person.firstName}'s course`;",
    },
    {
      code: "export const order = sql`${members.firstName} asc, ${members.lastName} asc`;",
    },
    {
      code: "export const total = person.firstName + ' (owner)';",
    },
    {
      code: "export const line = [person.firstName, person.email].join(', ');",
    },
    {
      code: "export const greeting = 'Hi ' + displayName({ firstName, lastName });",
    },
    {
      code: "export const greeting = `Hi ${displayName({ firstName: a.firstName, lastName: a.lastName })}`;",
    },
    {
      code: "export const size = a.firstName.length + a.lastName.length;",
    },
    {
      code: "rows.sort((a, b) => a.firstName.localeCompare(b.firstName) + a.lastName.localeCompare(b.lastName));",
    },
    {
      code: "export const row = [p.firstName, p.lastName, p.email].join(',');",
    },
    {
      code: "export const row = [p.firstName, p.lastName].join(',');",
    },
    {
      code: "export const order = sql<string>`${members.firstName} || ' ' || ${members.lastName}`;",
    },
  ],
  invalid: [
    {
      code: "const name = html`<b>${a.firstName} ${a.lastName}</b>`;",
      errors: [{ messageId: "handRolled" }],
    },
    {
      code: "const name = 'Hi ' + a.firstName + ' ' + a.lastName;",
      errors: [{ messageId: "handRolled" }],
    },
    {
      code: "const name = `${a.firstName + ' ' + a.lastName}`;",
      errors: [{ messageId: "handRolled" }],
    },
    {
      code: "const name = [a.firstName?.trim(), a.lastName?.trim()].filter(Boolean).join('');",
      errors: [{ messageId: "handRolled" }],
    },
    {
      code: "const name = [a.firstName, a.lastName].join();",
      errors: [{ messageId: "handRolled" }],
    },
    {
      code: "function studentName(e) { return `${e.firstName} ${e.lastName}`; }",
      errors: [{ messageId: "handRolled" }],
    },
    {
      code: "const name = [e.firstName, e.lastName].filter(Boolean).join(' ');",
      errors: [{ messageId: "handRolled" }],
    },
    {
      code: "const name = a.firstName + ' ' + a.lastName;",
      errors: [{ messageId: "handRolled" }],
    },
    {
      code: "const name = (a.firstName ?? '') + ' ' + (a.lastName ?? '');",
      errors: [{ messageId: "handRolled" }],
    },
    {
      code: "const name = [a.firstName, a.lastName].join(' ');",
      errors: [{ messageId: "handRolled" }],
    },
    {
      code: "const name = [a.firstName, a.lastName].map((part) => part?.trim()).filter(Boolean).join(' ');",
      errors: [{ messageId: "handRolled" }],
    },
  ],
});

tester.run("write-in-unit-of-work", plugin.rules["write-in-unit-of-work"], {
  valid: [
    {
      code: "class S { save() { return this.uow.run(({ discussion }) => discussion.updateComment(id, patch)); } }",
      options: [{ allow: ["patchSettings"] }],
    },
    {
      code: "class S { save() { return this.repo.patchSettings(id, patch); } }",
      options: [{ allow: ["patchSettings"] }],
    },
    {
      code: "class S { read() { return this.repo.findComment(id); } }",
      options: [{ allow: [] }],
    },
    {
      code: "class S { must(repo, id) { return repo.findComment(id); } read() { return this.must(this.repo, id); } }",
      options: [{ allow: [] }],
    },
    {
      code: "class S { write(repo) { return repo.updateComment(id, patch); } save() { return this.uow.run(({ discussion }) => this.write(discussion)); } }",
      options: [{ allow: [] }],
    },
    {
      code: "class S { mark(repo) { return repo.patchSettings(id, patch); } save() { return this.mark(this.repo); } }",
      options: [{ allow: ["patchSettings"] }],
    },
    {
      code: "class S { log(id, repo) { return repo.updateComment(id, patch); } save() { return this.log(this.repo, id); } }",
      options: [{ allow: [] }],
    },
    {
      code: "class S { write(repo) { return this.uow.run(({ discussion: repo }) => repo.upsertSubscription(id)); } save() { return this.write(this.repo); } }",
      options: [{ allow: [] }],
    },
    {
      code: "class S { write(repo) { return items.map((repo) => repo.upsertSubscription(id)); } save() { return this.write(this.repo); } }",
      options: [{ allow: [] }],
    },
    {
      code: "class S { inner(r) { return r.upsertSubscription(id); } write(repo) { return this.uow.run(({ discussion: repo }) => this.inner(repo)); } save() { return this.write(this.repo); } }",
      options: [{ allow: [] }],
    },
  ],
  invalid: [
    {
      code: "class S { save() { return this.repo.updateComment(id, patch); } }",
      options: [{ allow: ["patchSettings"] }],
      errors: [{ messageId: "outside", data: { method: "updateComment" } }],
    },
    {
      code: "class S { save() { return this.uow.run(() => this.repo.resolveMessageFlags(id)); } }",
      options: [{ allow: [] }],
      errors: [{ messageId: "outside", data: { method: "resolveMessageFlags" } }],
    },
    {
      code: "class S { save() { return this.repo.setPostReaction(orgId, postId, userId, emoji); } }",
      options: [{ allow: ["patchSettings", "bookmarkPost", "unbookmarkPost"] }],
      errors: [{ messageId: "outside", data: { method: "setPostReaction" } }],
    },
    {
      code: "class S { save() { return this.repo.createCourse(orgId, input, slug); } }",
      options: [{ allow: ["patchSettings", "bookmarkPost", "unbookmarkPost"] }],
      errors: [{ messageId: "outside", data: { method: "createCourse" } }],
    },
    {
      code: "class S { save() { return this.repo.bookmarkPost(orgId, postId, userId); } }",
      options: [{ allow: [] }],
      errors: [{ messageId: "outside", data: { method: "bookmarkPost" } }],
    },
    {
      code: "class S { async write(repo, id) { if (id) { await repo.removeSubscription(id); return; } await repo.upsertSubscription(id); } async setPost(id) { await this.write(this.repo, id); } }",
      options: [{ allow: [] }],
      errors: [
        { messageId: "passed", data: { callee: "this.write", method: "removeSubscription" } },
      ],
    },
    {
      code: "class S { write(repo) { return this.uow.run(({ discussion }) => repo.upsertSubscription(id)); } save() { return this.write(this.repo); } }",
      options: [{ allow: [] }],
      errors: [
        { messageId: "passed", data: { callee: "this.write", method: "upsertSubscription" } },
      ],
    },
    {
      code: "class S { inner(r) { return r.upsertSubscription(id); } outer(repo) { return this.inner(repo); } save() { return this.outer(this.repo); } }",
      options: [{ allow: [] }],
      errors: [
        { messageId: "passed", data: { callee: "this.outer", method: "upsertSubscription" } },
      ],
    },
    {
      code: "function persist(repo) { return repo.updateComment(id, patch); } class S { save() { return persist(this.repo); } }",
      options: [{ allow: [] }],
      errors: [{ messageId: "passed", data: { callee: "persist", method: "updateComment" } }],
    },
    {
      code: "class S { write = (repo) => repo.updateComment(id, patch); save() { return this.uow.run(async () => this.write(this.repo)); } }",
      options: [{ allow: [] }],
      errors: [{ messageId: "passed", data: { callee: "this.write", method: "updateComment" } }],
    },
  ],
});

tester.run("no-pool-read-in-transaction", plugin.rules["no-pool-read-in-transaction"], {
  valid: [
    {
      code: "class Chat { async owned() { await this.images.ownsImage(); } async send() { await this.owned(); await this.uow.run(async ({ chats }) => chats.insert()); } }",
    },
    {
      code: "class Chat { async mustChat(repo) { return repo.find(); } async send() { await this.uow.run(async ({ chats }) => this.mustChat(chats)); } }",
    },
    {
      code: "class Chat { async send() { await this.hatchet.run(async () => { await this.access.members(); }); } }",
    },
    {
      code: "class Chat { async send() { await this.uow.run(async () => this.now().getTime()); } }",
    },
    {
      code: "class Chat { scope(tx) { return tx; } async send() { await this.uow.run(async (tx) => { await this.scope(tx).insert(); }); } }",
    },
    {
      code: "class Chat { async send() { const kind = await this.content().contentTypeOf(id); await this.uow.run(async ({ chats }) => chats.insert(kind)); } }",
    },
    {
      code: "class Chat { stamp = () => new Date(this.clock.now()); async send() { await this.uow.run(async ({ chats }) => chats.insert(this.stamp())); } }",
    },
    {
      code: "class Chat { stamp() { return new Date(this.clock.now()); } async send() { await this.uow.run(async ({ chats }) => chats.insert(this.stamp())); } }",
    },
    {
      code: "class Chat { private readonly seen = new Map(); mark(ids) { ids.forEach((id) => this.seen.set(id, true)); } async send() { await this.uow.run(async () => { await this.mark(ids); }); } }",
    },
    {
      code: "class Chat { constructor(private readonly seen: Set<string>) {} mark(ids) { ids.forEach((id) => this.seen.add(id)); } async send() { await this.uow.run(async () => { await this.mark(ids); }); } }",
    },
    {
      code: "class Chat { private seen: ReadonlyMap<string, boolean>; known(ids) { return ids.filter((id) => this.seen.has(id)); } async send() { await this.uow.run(async () => { await this.known(ids); }); } }",
    },
    {
      code: "class Chat { async send() { await this.uow.run(async () => this.now().valueOf()); } }",
    },
    {
      code: "class Chat { async send() { await this.uow.run(async () => this.label().trim()); } }",
    },
    {
      code: "class Chat { async send() { await this.uow.run(async () => this.pending().get(id)); } }",
    },
  ],
  invalid: [
    {
      code: "class Chat { async owned() { await this.images.ownsImage(); } async send() { await this.uow.run(async () => { await this.owned(); }); } }",
      errors: [{ messageId: "pool", data: { name: "this.owned", via: "this.images.ownsImage" } }],
    },
    {
      code: "class Chat { async members() { await this.access.communityMembersAmong(); } async assertMaySend() { await this.members(); } async send() { await this.uow.run(async () => { await this.assertMaySend(); }); } }",
      errors: [
        {
          messageId: "pool",
          data: {
            name: "this.assertMaySend",
            via: "this.members, which reaches this.access.communityMembersAmong",
          },
        },
      ],
    },
    {
      code: "class Chat { async send() { await this.uow.run(async () => { await this.access.members(); }); } }",
      errors: [
        { messageId: "pool", data: { name: "this.access.members", via: "this.access.members" } },
      ],
    },
    {
      code: "class Chat { h() { return this.access.x(); } async send() { await this.uow.run(async () => { await this.h(); }); } }",
      errors: [{ messageId: "pool", data: { name: "this.h", via: "this.access.x" } }],
    },
    {
      code: "class Chat { async send() { await this.uow.run(async () => { await Promise.all([this.access.x()]); }); } }",
      errors: [{ messageId: "pool", data: { name: "this.access.x", via: "this.access.x" } }],
    },
    {
      code: "class Chat { members = async () => { await this.access.members(); }; async send() { await this.uow.run(async () => { await this.members(); }); } }",
      errors: [{ messageId: "pool", data: { name: "this.members", via: "this.access.members" } }],
    },
    {
      code: "class Chat { async send() { await this.uow.run(async () => { await this.content().contentTypeOf(id); }); } }",
      errors: [
        {
          messageId: "pool",
          data: { name: "this.content().contentTypeOf", via: "this.content().contentTypeOf" },
        },
      ],
    },
    {
      code: "class Chat { apiKeys() { if (!this.port) { throw new Error('off'); } return this.port(); } async send() { await this.uow.run(async () => { await this.apiKeys().list(); }); } }",
      errors: [
        { messageId: "pool", data: { name: "this.apiKeys().list", via: "this.apiKeys().list" } },
      ],
    },
    {
      code: "class Chat { kind(id) { return this.content().contentTypeOf(id); } async send() { await this.uow.run(async () => { await this.kind(id); }); } }",
      errors: [
        { messageId: "pool", data: { name: "this.kind", via: "this.content().contentTypeOf" } },
      ],
    },
    {
      code: "class Chat { async owned(ids) { await Promise.all(ids.map((id) => this.images.ownsImage(id))); } async send() { await this.uow.run(async () => { await this.owned(ids); }); } }",
      errors: [{ messageId: "pool", data: { name: "this.owned", via: "this.images.ownsImage" } }],
    },
    {
      code: "class Chat { async owned(ids) { const reads = ids.map(async (id) => { await this.images.ownsImage(id); }); await Promise.all(reads); } async send() { await this.uow.run(async () => { await this.owned(ids); }); } }",
      errors: [{ messageId: "pool", data: { name: "this.owned", via: "this.images.ownsImage" } }],
    },
    {
      code: "class Chat { owned = (id) => this.images.ownsImage(id); async send() { await this.uow.run(async () => { await this.owned(id); }); } }",
      errors: [{ messageId: "pool", data: { name: "this.owned", via: "this.images.ownsImage" } }],
    },
    {
      code: "class Chat { owned = (ids) => Promise.all(ids.map((id) => this.images.ownsImage(id))); async send() { await this.uow.run(async () => { await this.owned(ids); }); } }",
      errors: [{ messageId: "pool", data: { name: "this.owned", via: "this.images.ownsImage" } }],
    },
    {
      code: "class Chat { private readonly seen = new Map(); mark(ids) { ids.forEach((id) => this.access.touch(id)); } async send() { await this.uow.run(async () => { await this.mark(ids); }); } }",
      errors: [{ messageId: "pool", data: { name: "this.mark", via: "this.access.touch" } }],
    },
    {
      code: "class Outer { make() { return class Inner { async send() { await this.uow.run(async () => { await this.access.members(); }); } }; } }",
      errors: [
        { messageId: "pool", data: { name: "this.access.members", via: "this.access.members" } },
      ],
    },
  ],
});

tester.run("strict-request-body", plugin.rules["strict-request-body"], {
  valid: [
    {
      code: "export const CreateCourse = z.object({ title: z.string() }).strict();",
      options: [{ bodies: ["CreateCourse"] }],
    },
    {
      code: "export const CreateCourse = z.strictObject({ title: z.string() });",
      options: [{ bodies: ["CreateCourse"] }],
    },
    {
      code: "export const CourseDetail = z.object({ title: z.string() });",
      options: [{ bodies: ["CreateCourse"] }],
    },
    {
      code: "const Following = z.object({ state: z.literal('following') }).strict();\nexport const SetMute = z.discriminatedUnion('state', [Following]);",
      options: [{ bodies: ["SetMute"] }],
    },
    {
      code: "export const CreateCommunity = createCommunityInputSchema.strict();",
      options: [{ bodies: ["CreateCommunity"] }],
    },
    {
      code: "const Following = z.object({ state: z.literal('following') }).strict().describe('follow');\nexport const SetMute = z.discriminatedUnion('state', [Following]);",
      options: [{ bodies: ["SetMute"] }],
    },
    {
      code: "export const GrantEntitlement = z.object({ id: z.string() }).strict().refine(() => true);",
      options: [{ bodies: ["GrantEntitlement"] }],
    },
  ],
  invalid: [
    {
      code: "export const CreateCourse = z.object({ title: z.string() });",
      options: [{ bodies: ["CreateCourse"] }],
      errors: [{ messageId: "loose", data: { name: "CreateCourse" } }],
    },
    {
      code: "export const CreateCommunity = createCommunityInputSchema;",
      options: [{ bodies: ["CreateCommunity"] }],
      errors: [{ messageId: "loose", data: { name: "CreateCommunity" } }],
    },
    {
      code: "const Following = z.object({ state: z.literal('following') });\nexport const SetMute = z.discriminatedUnion('state', [Following]);",
      options: [{ bodies: ["SetMute"] }],
      errors: [{ messageId: "loose", data: { name: "SetMute" } }],
    },
    {
      code: "export const CreateCourse = z.object({ title: z.object({ name: z.string() }).strict() });",
      options: [{ bodies: ["CreateCourse"] }],
      errors: [{ messageId: "loose", data: { name: "CreateCourse" } }],
    },
    {
      code: "export const UpdateCourse = z.object({ title: z.string() }).strict().partial();",
      options: [{ bodies: ["UpdateCourse"] }],
      errors: [{ messageId: "loose", data: { name: "UpdateCourse" } }],
    },
  ],
});
