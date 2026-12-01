import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls } from "@headless-lms/core/assets";
import { orgRoleSet, type Invitee } from "@headless-lms/core/organizations";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleOrganizationsQueries } from "../queries/organizations.js";
import { categoryLists } from "../queries/testing.js";
import { DrizzleOrganizationsRepository } from "./organizations.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("the holders of a role, on Postgres", () => {
  let pool: pg.Pool;
  let repo: DrizzleOrganizationsRepository;
  let queries: DrizzleOrganizationsQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const run = genId("user").slice(-8).toLowerCase();
  const emailOf = (name: string) => `${name}.${run}@example.com`;
  const coach = `role_${run}`;
  const course = genId("course");
  const people: Record<string, { orgUserId: string; userId: string }> = {};
  let invitees: Invitee[] = [];

  async function person(orgId: string, name: string, status: "active" | "invited") {
    const userId = genId("user");
    const orgUserId = genId("orgUser");
    await pool.query("insert into users (id, email) values ($1, $2)", [userId, emailOf(name)]);
    await pool.query(
      "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, $4)",
      [orgId, orgUserId, userId, status],
    );
    people[name] = { orgUserId, userId };
  }

  async function invite(orgId: string, email: string, status: "pending" | "canceled") {
    await pool.query(
      "insert into invites (org_id, id, email, role, status, invited_by) values ($1, $2, $3, $4, $5, $6)",
      [orgId, genId("invite"), email, coach, status, people.sarah!.userId],
    );
  }

  async function assign(name: string, contentId: string | null) {
    await pool.query(
      `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
       values ($1, $2, $3, $4, $5, $6, 'system')`,
      [
        org,
        genId("roleAssignment"),
        people[name]!.orgUserId,
        coach,
        contentId,
        contentId ? "course" : null,
      ],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url, max: 2 });
    const db = drizzle(pool);
    repo = new DrizzleOrganizationsRepository(db);
    queries = new DrizzleOrganizationsQueries(db, {
      roles: orgRoleSet(),
      fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
      categoryLists,
    });
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const id of [org, elsewhere]) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, 'Spanish in 90 Days', $1, $2)",
        [id, owner],
      );
      await pool.query(
        "insert into org_roles (org_id, id, key, name, base, levels) values ($1, $2, $3, 'Coach', 'instructor', '{org,course}')",
        [id, genId("orgRole"), coach],
      );
    }
    await person(org, "sarah", "active");
    await person(org, "james", "active");
    await person(org, "emma", "active");
    await person(org, "ivy", "invited");
    await person(org, "noah", "active");
    await person(elsewhere, "piper", "invited");
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      org,
      course,
    ]);
    await pool.query(
      "insert into courses (org_id, id, title, slug) values ($1, $2, 'Grammar', $2)",
      [org, course],
    );

    await assign("james", course);
    await invite(org, emailOf("james").toUpperCase(), "pending");
    await assign("emma", null);
    await invite(org, emailOf("ivy"), "pending");
    await invite(org, emailOf("noah"), "canceled");
    await invite(elsewhere, emailOf("piper"), "pending");

    const emails = await repo.pendingInviteEmails(org, coach);
    invitees = emails.map((email) => ({
      email,
      userId: Object.entries(people).find(([name]) => emailOf(name) === email)![1].userId,
    }));
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("lists the pending invites' emails in lower case, of one organization", async () => {
    expect(new Set(await repo.pendingInviteEmails(org, coach))).toEqual(
      new Set([emailOf("james"), emailOf("ivy")]),
    );
  });

  it("counts each person once, by their assignments and their pending invite", async () => {
    expect(await repo.countHolders(org, coach, undefined, invitees)).toBe(3);
    expect(await repo.countHolders(org, coach, "org", invitees)).toBe(3);
    expect(await repo.countHolders(org, coach, "course", invitees)).toBe(1);
  });

  it("counts a pending invite whose person is not named on its own", async () => {
    expect(await repo.countHolders(org, coach, undefined, [])).toBe(4);
  });

  it("gives the role's holders in the roles query the same count", async () => {
    const role = await queries.getRole(coach, { orgId: org, viewerId: people.sarah!.orgUserId });

    expect(role.holders).toBe(await repo.countHolders(org, coach, undefined, invitees));
  });
});
