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
  ],
});

tester.run("no-paged-repository", plugin.rules["no-paged-repository"], {
  valid: [
    "interface OrganizationsRepository { findById(orgId: string, id: string): Promise<OrgUser | null>; save(user: OrgUser): Promise<void>; }",
    "interface OrganizationsQueries { listMembers(orgId: string, query: MemberQuery): Promise<Page<MemberListItem>>; }",
    {
      code: "interface ContentRepository { listCourses(orgId: string): Promise<Page<Course>>; }",
      options: [{ known: ["ContentRepository.listCourses"] }],
    },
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
    {
      code: "export interface ContentRepository { findCourse(orgId: string, id: string): Promise<Course | null>; }",
      options: [{ known: ["ContentRepository.listCourses"] }],
      errors: [{ messageId: "stale", data: { name: "ContentRepository.listCourses" } }],
    },
  ],
});
