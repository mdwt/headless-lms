import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleOrganizationsRepository } from "./organizations.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("the caller read on Postgres", () => {
  let pool: pg.Pool;
  let counted: pg.Pool;
  let roles: DrizzleOrganizationsRepository;
  const org = genId("organization");
  const orgExternal = `ba_${org}`;
  const sarah = { user: genId("user"), external: `ba_${genId("user")}`, orgUser: genId("orgUser") };
  const ivy = { user: genId("user"), external: `ba_${genId("user")}`, orgUser: genId("orgUser") };
  const stranger = { user: genId("user"), external: `ba_${genId("user")}` };
  const queries: string[] = [];

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    counted = new pg.Pool({ connectionString: url });
    const query = counted.query.bind(counted);
    counted.query = ((...args: Parameters<typeof query>) => {
      const first = args[0] as string | { text: string };
      queries.push(typeof first === "string" ? first : first.text);
      return query(...args);
    }) as typeof counted.query;
    roles = new DrizzleOrganizationsRepository(drizzle(counted));
    for (const person of [sarah, ivy, stranger]) {
      await pool.query("insert into users (id, external_id, email) values ($1, $2, $3)", [
        person.user,
        person.external,
        `${person.user}@test`,
      ]);
    }
    await pool.query(
      "insert into organizations (id, external_id, name, slug, created_by) values ($1, $2, 'Makers Club', $1, $3)",
      [org, orgExternal, sarah.user],
    );
    await pool.query(
      "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, 'active'), ($1, $4, $5, 'invited')",
      [org, sarah.orgUser, sarah.user, ivy.orgUser, ivy.user],
    );
    await pool.query(
      "insert into role_assignments (org_id, id, org_user_id, role_key, assigned_by) values ($1, $2, $3, 'owner', 'system')",
      [org, genId("roleAssignment"), sarah.orgUser],
    );
    await pool.query(
      "insert into org_roles (org_id, id, key, name, base, permissions) values ($1, $2, 'host', 'Event host', 'moderator', $3)",
      [org, genId("orgRole"), JSON.stringify({ "events:write": true })],
    );
  });

  afterAll(async () => {
    await Promise.all([pool?.end(), counted?.end()]);
  });

  it("reads the org, the org user, the assignments and the org roles in one query", async () => {
    queries.length = 0;
    const { caller } = await roles.callerFacts(orgExternal, sarah.external, null);
    expect(queries).toHaveLength(1);
    expect(caller).toMatchObject({
      orgId: org,
      userId: sarah.user,
      orgUser: {
        orgUserId: sarah.orgUser,
        status: "active",
        assignments: [{ roleKey: "owner", contentId: null, contentType: null }],
        storedRoles: [
          expect.objectContaining({ key: "host", permissions: { "events:write": true } }),
        ],
      },
    });
  });

  it("answers an invited org user, a person with no org user, no person and an unknown org", async () => {
    await expect(roles.callerFacts(orgExternal, ivy.external, null)).resolves.toMatchObject({
      caller: {
        userId: ivy.user,
        orgUser: { orgUserId: ivy.orgUser, status: "invited", assignments: [] },
      },
    });
    await expect(roles.callerFacts(orgExternal, stranger.external, null)).resolves.toEqual({
      caller: { orgId: org, userId: stranger.user, orgUser: null },
      at: null,
    });
    await expect(roles.callerFacts(orgExternal, "ba_no_person", null)).resolves.toEqual({
      caller: { orgId: org, userId: null, orgUser: null },
      at: null,
    });
    await expect(roles.callerFacts("ba_no_org", sarah.external, null)).resolves.toEqual({
      caller: null,
      at: null,
    });
  });

  it("finds the person by the account, never by their own id", async () => {
    await expect(roles.callerFacts(orgExternal, sarah.user, null)).resolves.toMatchObject({
      caller: { userId: null, orgUser: null },
    });
  });

  it("answers the app of the domain with its organization in the same query", async () => {
    const app = {
      orgId: org,
      id: genId("app"),
      name: "Makers",
      slug: "makers",
      domain: `https://${org}.test`,
      courses: true,
      community: false,
    };
    await roles.createApp(app);
    const at = {
      app,
      organization: { id: org, externalId: orgExternal, name: "Makers Club", slug: org },
    };
    queries.length = 0;
    const own = await roles.callerFacts(orgExternal, sarah.external, app.domain);
    expect(queries).toHaveLength(1);
    expect(own).toMatchObject({ caller: { orgUser: { orgUserId: sarah.orgUser } }, at });
    await expect(roles.callerFacts("ba_no_org", sarah.external, app.domain)).resolves.toEqual({
      caller: null,
      at,
    });
    await expect(
      roles.callerFacts(orgExternal, sarah.external, "https://nobody.test"),
    ).resolves.toMatchObject({ caller: { orgId: org }, at: null });
  });

  it("reads only the person's id from identity, and no content table", async () => {
    queries.length = 0;
    await roles.callerFacts(orgExternal, sarah.external, null);
    const read = queries.join("\n");
    expect(read).not.toMatch(/\b(user_profiles|ba_[a-z]+|content_items)\b/);
    expect([...read.matchAll(/\bu\.([a-z_]+)/g)].map((match) => match[1]).sort()).toEqual([
      "external_id",
      "id",
      "id",
    ]);
  });
});

describe.skipIf(!url)("the people who hold a role on Postgres", () => {
  let pool: pg.Pool;
  let repository: DrizzleOrganizationsRepository;
  const org = genId("organization");
  const other = genId("organization");
  const sarah = { user: genId("user"), orgUser: genId("orgUser") };
  const james = { user: genId("user"), orgUser: genId("orgUser") };
  const courses = [genId("course"), genId("course")];

  const invite = (orgId: string, email: string, role: string, status: string) =>
    pool.query(
      "insert into invites (org_id, id, email, role, status, invited_by) values ($1, $2, $3, $4, $5, $6)",
      [orgId, genId("invite"), email, role, status, sarah.user],
    );

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    repository = new DrizzleOrganizationsRepository(drizzle(pool));
    for (const person of [sarah, james]) {
      await pool.query("insert into users (id, external_id, email) values ($1, $2, $3)", [
        person.user,
        `ba_${person.user}`,
        `${person.user}@test`,
      ]);
    }
    for (const id of [org, other]) {
      await pool.query(
        "insert into organizations (id, external_id, name, slug, created_by) values ($1, $2, 'Makers Club', $1, $3)",
        [id, `ba_${id}`, sarah.user],
      );
    }
    await pool.query(
      "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, 'active'), ($1, $4, $5, 'active')",
      [org, sarah.orgUser, sarah.user, james.orgUser, james.user],
    );
    for (const course of courses) {
      await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
        org,
        course,
      ]);
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("counts nobody for a role that no assignment and no pending invite carries", async () => {
    await invite(org, "gone@test", "coach", "canceled");
    await invite(org, "joined@test", "coach", "accepted");
    await invite(other, "elsewhere@test", "coach", "pending");
    await expect(repository.countHolders(org, "coach", undefined, [])).resolves.toBe(0);
  });

  it("counts a pending invite that carries the role", async () => {
    await invite(org, "ivy@test", "coach", "pending");
    await expect(repository.countHolders(org, "coach", undefined, [])).resolves.toBe(1);
    await expect(repository.countHolders(org, "coach", "org", [])).resolves.toBe(1);
    await expect(repository.countHolders(org, "coach", "course", [])).resolves.toBe(0);
  });

  it("counts a person once, however many items they hold the role on", async () => {
    for (const course of courses) {
      await pool.query(
        "insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by) values ($1, $2, $3, 'coach', $4, 'course', 'system')",
        [org, genId("roleAssignment"), james.orgUser, course],
      );
    }
    await expect(repository.countHolders(org, "coach", undefined, [])).resolves.toBe(2);
    await expect(repository.countHolders(org, "coach", "course", [])).resolves.toBe(1);
    await pool.query("delete from invites where org_id = $1 and email = 'ivy@test'", [org]);
    await expect(repository.countHolders(org, "coach", undefined, [])).resolves.toBe(1);
  });
});
