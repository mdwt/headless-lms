import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { IdentityServiceImpl } from "@headless-lms/core/identity";
import { OrgApps, OrganizationServiceImpl, actorWith } from "@headless-lms/core/organizations";
import { createFileUrls } from "@headless-lms/core/assets";
import type { Mailer } from "@headless-lms/core/shared/mailer";
import { runMigrations } from "../migrate.js";
import { DrizzleUnitOfWork } from "../unit-of-work.js";
import { DrizzleIdentityRepository } from "./identity.js";
import { DrizzleOrganizationsRepository } from "./organizations.js";
import { DrizzleOutboxAppender } from "./outbox.js";
import { DrizzleContentRepository } from "./content.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("people through organizations on Postgres", () => {
  let pool: pg.Pool;
  let identity: IdentityServiceImpl;
  let identityRepo: DrizzleIdentityRepository;
  let organizations: OrganizationServiceImpl;
  const run = genId("user").slice(-8).toLowerCase();
  const emailOf = (name: string) => `${name}.${run}@example.com`;
  const course = genId("course");
  const orgs = { a: "", b: "" };
  const people: Record<string, { userId: string; orgUserId: string }> = {};

  function services(db: NodePgDatabase) {
    identityRepo = new DrizzleIdentityRepository(db);
    identity = new IdentityServiceImpl({
      repo: identityRepo,
      mailer: { send: async () => {} } as unknown as Mailer,
      uow: new DrizzleUnitOfWork(db, (tx) => ({
        identity: new DrizzleIdentityRepository(tx),
        outbox: new DrizzleOutboxAppender(tx),
      })),
      images: { ownsImage: async () => true, syncPublicImages: async () => {} },
      fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
      sessions: () => ({ confirmEmail: async () => {} }),
    });
    const repo = new DrizzleOrganizationsRepository(db);
    const content = new DrizzleContentRepository(db);
    const unused = () => {
      throw new Error("not used");
    };
    organizations = new OrganizationServiceImpl({
      repo,
      apps: new OrgApps({ repo, reservedDomains: [] }),
      people: identity,
      content: () => ({
        contentTypeOf: (orgId, contentId) => content.contentTypeOf(orgId, contentId),
        listContentTitles: (orgId, query) => content.listContentTitles(orgId, query),
      }),
      images: { syncPublicImages: async () => {} },
      uow: new DrizzleUnitOfWork(db, (tx) => ({
        organizations: new DrizzleOrganizationsRepository(tx),
        outbox: new DrizzleOutboxAppender(tx),
      })),
      orgAdmin: unused,
      sessions: unused,
      grants: () => ({ holdsAnyGrant: async () => false, communityMembersAmong: async () => [] }),
    });
  }

  async function user(name: string, first: string | null, last: string | null): Promise<string> {
    const id = genId("user");
    await pool.query(
      "insert into users (id, external_id, email, first_name, last_name) values ($1, $2, $3, $4, $5)",
      [id, `ba_${id}`, emailOf(name), first, last],
    );
    return id;
  }

  async function member(
    orgId: string,
    name: string,
    first: string | null,
    last: string | null,
  ): Promise<void> {
    const userId = await user(name, first, last);
    const orgUserId = genId("orgUser");
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      orgId,
      orgUserId,
      userId,
    ]);
    people[name] = { userId, orgUserId };
  }

  async function accept(orgId: string, orgUserId: string, email: string): Promise<void> {
    await pool.query("update org_users set status = 'active' where org_id = $1 and id = $2", [
      orgId,
      orgUserId,
    ]);
    await pool.query(
      "update invites set status = 'accepted' where org_id = $1 and lower(email) = lower($2)",
      [orgId, email],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    services(drizzle(pool));
    for (const key of ["a", "b"] as const) {
      const ownerName = `owner_${key}`;
      const ownerId = await user(ownerName, key === "a" ? "Olivia" : "Bea", "Owner");
      const org = await organizations.provisionOrganization({
        ownerId,
        name: `Org ${key}`,
        slug: `org-${key}-${run}`,
      });
      orgs[key] = org.id;
      const owner = await organizations.getOrgUser(org.id, ownerId);
      people[ownerName] = { userId: ownerId, orgUserId: owner!.id };
    }
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      orgs.a,
      course,
    ]);
    await pool.query(
      "insert into courses (org_id, id, title, slug) values ($1, $2, 'Wheel Throwing', $2)",
      [orgs.a, course],
    );

    const invited = await organizations.createInvite(
      { email: emailOf("isla"), roleKey: "member", sendEmail: false },
      organizations.systemActor(orgs.b),
      people.owner_b!.userId,
    );
    const isla = await identity.linkOrCreateUser({
      email: emailOf("isla"),
      firstName: "Isla",
      lastName: "Moore",
    });
    people.isla = { userId: isla.id, orgUserId: invited.orgUserId };
    await accept(orgs.b, invited.orgUserId, emailOf("isla"));
    await identityRepo.upsertProfile(isla.id, { displayName: "Isla M", headline: "Potter" });

    const inA = await organizations.createInvite(
      { email: emailOf("isla").toUpperCase(), roleKey: "instructor", sendEmail: false },
      organizations.systemActor(orgs.a),
      people.owner_a!.userId,
    );
    people.isla_a = { userId: isla.id, orgUserId: inA.orgUserId };

    await member(orgs.a, "adam", "Adam", "Zeta");
    await member(orgs.a, "zoe", "Zoe", "Apple");
    await pool.query(
      `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
       values ($1, $2, $3, 'instructor', $4, 'course', 'system')`,
      [orgs.a, genId("roleAssignment"), people.adam!.orgUserId, course],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("page a person's roles in the database, their org role first", async () => {
    const actor = organizations.systemActor(orgs.a);
    const adam = people.adam!.orgUserId;
    const first = await organizations.listAssignments(adam, { page: 1, pageSize: 1 }, actor);
    expect(first).toMatchObject({ total: 2, page: 1, pageSize: 1 });
    expect(first.rows).toEqual([expect.objectContaining({ orgUserId: adam, contentId: null })]);
    const second = await organizations.listAssignments(adam, { page: 2, pageSize: 1 }, actor);
    expect(second.rows).toEqual([
      expect.objectContaining({ roleKey: "instructor", contentId: course, contentType: "course" }),
    ]);
  });

  it("count the holders of the roles on the page", async () => {
    const actor = organizations.systemActor(orgs.a);
    const page = await organizations.listRoles(
      { page: 1, pageSize: 20, search: "instructor" },
      actor,
    );
    expect(page.rows).toEqual([expect.objectContaining({ key: "instructor", holders: 1 })]);
  });

  it("identity returns each person with their profile", async () => {
    const [isla] = await identity.getUsersByIds([people.isla!.userId, people.isla!.userId]);
    expect(isla).toMatchObject({
      email: emailOf("isla"),
      firstName: "Isla",
      lastName: "Moore",
      displayName: "Isla M",
      headline: "Potter",
    });
  });

  it("an org that invited someone with a profile elsewhere sees only its invite's email until they accept", async () => {
    const isla = people.isla_a!.orgUserId;
    await expect(organizations.getOrgUserProfilesByIds(orgs.a, [isla])).resolves.toEqual([
      {
        id: isla,
        status: "invited",
        email: emailOf("isla").toUpperCase(),
        firstName: null,
        lastName: null,
        image: null,
        displayName: null,
        headline: null,
        bio: null,
        imageAssetOrgId: null,
        imageAssetId: null,
      },
    ]);
    const [inB] = await organizations.getOrgUserProfilesByIds(orgs.b, [people.isla!.orgUserId]);
    expect(inB).toMatchObject({ status: "active", firstName: "Isla", displayName: "Isla M" });

    await accept(orgs.a, isla, emailOf("isla"));
    const [accepted] = await organizations.getOrgUserProfilesByIds(orgs.a, [isla]);
    expect(accepted).toMatchObject({
      status: "active",
      email: emailOf("isla"),
      firstName: "Isla",
      lastName: "Moore",
      displayName: "Isla M",
      headline: "Potter",
    });

    await identity.updateUser(people.isla!.userId, { firstName: "Isabel" });
    await identityRepo.upsertProfile(people.isla!.userId, { headline: "Ceramicist" });
    const [changed] = await organizations.getOrgUserProfilesByIds(orgs.a, [isla]);
    expect(changed).toMatchObject({ firstName: "Isabel", headline: "Ceramicist" });

    await pool.query("update org_users set status = 'invited' where org_id = $1 and id = $2", [
      orgs.a,
      isla,
    ]);
    await pool.query(
      "update invites set status = 'pending' where org_id = $1 and lower(email) = lower($2)",
      [orgs.a, emailOf("isla")],
    );
    await identity.updateUser(people.isla!.userId, { firstName: "Isla" });
  });

  it("keep the order asked and skip ids that are not the org's", async () => {
    const ids = [people.zoe!.orgUserId, people.isla!.orgUserId, people.adam!.orgUserId];
    const found = await organizations.getOrgUserProfilesByIds(orgs.a, ids);
    expect(found.map((person) => person.firstName)).toEqual(["Zoe", "Adam"]);
  });

  it("list org user ids by search and name, invited people matching their invite email only and sorting last", async () => {
    const { adam, zoe, owner_a: owner, isla_a: isla } = people;
    const list = (query: Parameters<typeof organizations.listOrgUserIds>[1]) =>
      organizations.listOrgUserIds(orgs.a, query);
    await expect(list({ sort: "firstName" })).resolves.toEqual([
      adam!.orgUserId,
      owner!.orgUserId,
      zoe!.orgUserId,
      isla!.orgUserId,
    ]);
    await expect(list({ sort: "-firstName" })).resolves.toEqual([
      zoe!.orgUserId,
      owner!.orgUserId,
      adam!.orgUserId,
      isla!.orgUserId,
    ]);
    await expect(list({ sort: "lastName" })).resolves.toEqual([
      zoe!.orgUserId,
      owner!.orgUserId,
      adam!.orgUserId,
      isla!.orgUserId,
    ]);
    await expect(list({ search: "moore" })).resolves.toEqual([]);
    await expect(list({ search: "Isla M" })).resolves.toEqual([]);
    await expect(list({ search: `isla.${run}` })).resolves.toEqual([isla!.orgUserId]);
    await expect(list({ search: "zeta" })).resolves.toEqual([adam!.orgUserId]);
    await expect(list({ search: `.${run}@`, sort: "email", status: "active" })).resolves.toEqual([
      adam!.orgUserId,
      owner!.orgUserId,
      zoe!.orgUserId,
    ]);
    await expect(
      list({ ids: [zoe!.orgUserId, adam!.orgUserId, people.isla!.orgUserId], sort: "firstName" }),
    ).resolves.toEqual([adam!.orgUserId, zoe!.orgUserId]);
    await expect(list({ ids: [] })).resolves.toEqual([]);
  });

  it("page, filter, search and sort the team, naming an invited person only by their invite", async () => {
    const actor = organizations.systemActor(orgs.a);
    const team = (query: Partial<Parameters<typeof organizations.listTeam>[0]> = {}) =>
      organizations.listTeam({ page: 1, pageSize: 20, ...query }, actor);
    const all = await team();
    expect(all.total).toBe(3);
    expect(all.rows.map((row) => [row.firstName, row.orgRole.key, row.status])).toEqual([
      ["Adam", "member", "active"],
      ["Olivia", "owner", "active"],
      [null, "instructor", "invited"],
    ]);
    expect(all.rows[0]?.items).toEqual([
      {
        contentId: course,
        contentType: "course",
        title: "Wheel Throwing",
        roleKey: "instructor",
        roleName: "Instructor",
      },
    ]);
    expect(all.rows[2]).toMatchObject({
      id: people.isla_a!.orgUserId,
      email: emailOf("isla").toUpperCase(),
      lastName: null,
      image: null,
      joinedAt: null,
    });
    expect(all.rows[2]?.invitedAt).not.toBeNull();

    const single = [];
    for (let page = 1; page <= all.total; page++) {
      const one = await team({ page, pageSize: 1 });
      expect(one.total).toBe(3);
      single.push(...one.rows);
    }
    expect(single).toEqual(all.rows);

    const ids = async (query: Partial<Parameters<typeof organizations.listTeam>[0]>) =>
      (await team(query)).rows.map((row) => row.id);
    const { adam, owner_a: owner, isla_a: isla } = people;
    await expect(ids({ roleKey: ["instructor"] })).resolves.toEqual([
      adam!.orgUserId,
      isla!.orgUserId,
    ]);
    await expect(ids({ status: ["invited"] })).resolves.toEqual([isla!.orgUserId]);
    await expect(ids({ status: ["active", "invited"] })).resolves.toHaveLength(3);
    await expect(ids({ roleKey: ["instructor", "owner"], sort: "-name" })).resolves.toEqual([
      owner!.orgUserId,
      adam!.orgUserId,
      isla!.orgUserId,
    ]);
    await expect(ids({ search: "olivia" })).resolves.toEqual([owner!.orgUserId]);
    await expect(ids({ search: "isla" })).resolves.toEqual([isla!.orgUserId]);
    await expect(ids({ search: "moore" })).resolves.toEqual([]);
    await expect(ids({ sort: "-name" })).resolves.toEqual([
      owner!.orgUserId,
      adam!.orgUserId,
      isla!.orgUserId,
    ]);
    await expect(ids({ sort: "role" })).resolves.toEqual([
      isla!.orgUserId,
      adam!.orgUserId,
      owner!.orgUserId,
    ]);
    await expect(ids({ sort: "-role" })).resolves.toEqual([
      owner!.orgUserId,
      adam!.orgUserId,
      isla!.orgUserId,
    ]);
    await expect(ids({ sort: "status" })).resolves.toEqual([
      ...(await ids({ status: ["active"] })).sort(),
      isla!.orgUserId,
    ]);
    await expect(ids({ sort: "joinedAt" })).resolves.toHaveLength(3);
    expect((await ids({ sort: "-joinedAt" })).at(-1)).toBe(isla!.orgUserId);
    expect((await ids({ sort: "invitedAt" }))[0]).toBe(isla!.orgUserId);
    expect((await ids({ sort: "-invitedAt" }))[0]).toBe(isla!.orgUserId);
    const second = await team({ page: 2, pageSize: 2, sort: "email" });
    expect(second.rows.map((row) => row.id)).toEqual([isla!.orgUserId]);
    expect(second.total).toBe(3);
  });

  it("leave an item's title out of a team row when the caller cannot read the item", async () => {
    const reader = actorWith({ orgId: orgs.a, org: ["people:read"] });
    const page = await organizations.listTeam({ page: 1, pageSize: 20 }, reader);
    expect(page.rows.find((row) => row.items.length > 0)?.items[0]).toMatchObject({
      contentId: course,
      title: null,
    });
  });

  it("name role holders through the same rule", async () => {
    const holders = await organizations.listAssignmentsOn(
      course,
      { page: 1, pageSize: 20 },
      organizations.systemActor(orgs.a),
    );
    expect(holders).toEqual({
      rows: [
        {
          person: {
            id: people.adam!.orgUserId,
            firstName: "Adam",
            lastName: "Zeta",
            email: emailOf("adam"),
            image: null,
          },
          roleKey: "instructor",
          roleName: "Instructor",
          contentId: course,
          contentType: "course",
          hasCommunityAccess: null,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    const searched = await organizations.listAssignmentsOn(
      course,
      { page: 1, pageSize: 20, search: "nobody-here" },
      organizations.systemActor(orgs.a),
    );
    expect(searched.total).toBe(0);
  });
});
