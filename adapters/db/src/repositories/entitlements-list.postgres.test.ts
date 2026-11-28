import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { IdentityServiceImpl } from "@headless-lms/core/identity";
import { OrgApps, OrganizationServiceImpl, actorWith } from "@headless-lms/core/organizations";
import { EntitlementsServiceImpl } from "@headless-lms/core/entitlements";
import { createFileUrls } from "@headless-lms/core/assets";
import type { Mailer } from "@headless-lms/core/shared/mailer";
import type { EntitlementsQuery } from "@headless-lms/core/types";
import { runMigrations } from "../migrate.js";
import { DrizzleUnitOfWork } from "../unit-of-work.js";
import { DrizzleIdentityRepository } from "./identity.js";
import { DrizzleOrganizationsRepository } from "./organizations.js";
import { DrizzleOutboxAppender } from "./outbox.js";
import { DrizzleContentRepository } from "./content.js";
import { DrizzleEntitlementsRepository } from "./entitlements.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("grant list on Postgres", () => {
  let pool: pg.Pool;
  let identity: IdentityServiceImpl;
  let identityRepo: DrizzleIdentityRepository;
  let organizations: OrganizationServiceImpl;
  let entitlements: EntitlementsServiceImpl;
  let grants: DrizzleEntitlementsRepository;
  const run = genId("user").slice(-8).toLowerCase();
  const emailOf = (name: string) => `${name}.${run}@example.com`;
  const orgs = { a: "", b: "" };
  const people: Record<string, { userId: string; orgUserId: string }> = {};
  const items = {
    course: genId("course"),
    download: genId("download"),
    event: genId("contentEvent"),
    bundle: genId("bundle"),
  };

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
      }),
      images: { syncPublicImages: async () => {} },
      fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
      uow: new DrizzleUnitOfWork(db, (tx) => ({
        organizations: new DrizzleOrganizationsRepository(tx),
        outbox: new DrizzleOutboxAppender(tx),
      })),
      orgAdmin: unused,
      sessions: unused,
      grants: () => ({ holdsAnyGrant: async () => false, isCommunityMember: async () => true }),
    });
    grants = new DrizzleEntitlementsRepository(db);
    entitlements = new EntitlementsServiceImpl({
      repo: grants,
      content: {
        contentTypeOf: (orgId, contentId) => content.contentTypeOf(orgId, contentId),
        listContentTitles: (orgId, query) => content.listContentTitles(orgId, query),
        findBundleItems: (orgId, query) => content.findBundleItems(orgId, query),
        listCommunitiesWithBundles: (orgIds, query) =>
          content.listCommunitiesWithBundles(orgIds, query),
        getSpace: unused,
        listSpaces: unused,
        getEvent: unused,
      },
      permissions: organizations,
      fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
      uow: new DrizzleUnitOfWork(db, (tx) => ({
        entitlements: new DrizzleEntitlementsRepository(tx),
        outbox: new DrizzleOutboxAppender(tx),
      })),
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

  async function member(name: string, first: string, last: string): Promise<void> {
    const userId = await user(name, first, last);
    const orgUserId = genId("orgUser");
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      orgs.a,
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

  async function grant(name: string, target: keyof typeof items, grantedAt: string) {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, bundle_id, status, source, granted_at)
       values ($1, $2, $3, $4, $5, 'active', 'manual', $6)`,
      [
        orgs.a,
        genId("entitlement"),
        people[name]!.orgUserId,
        target === "bundle" ? null : items[target],
        target === "bundle" ? items.bundle : null,
        grantedAt,
      ],
    );
  }

  const owner = () => organizations.systemActor(orgs.a);
  const list = (query: Partial<EntitlementsQuery>, actor = owner()) =>
    entitlements.list({ page: 1, pageSize: 50, ...query }, actor);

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
        slug: `grants-${key}-${run}`,
      });
      orgs[key] = org.id;
      const found = await organizations.getOrgUser(org.id, ownerId);
      people[ownerName] = { userId: ownerId, orgUserId: found!.id };
    }
    const content: [string, string, string][] = [
      [
        items.course,
        "course",
        "insert into courses (org_id, id, title, slug) values ($1, $2, 'Wheel Throwing', $2)",
      ],
      [
        items.download,
        "download",
        "insert into downloads (org_id, id, title, slug) values ($1, $2, 'Glaze Recipes', $2)",
      ],
      [
        items.event,
        "event",
        `insert into events (org_id, id, title, starts_at, ends_at, time_zone, status)
         values ($1, $2, 'Open Studio Night', now(), now() + interval '2 hours', 'UTC', 'published')`,
      ],
    ];
    for (const [id, type, insert] of content) {
      await pool.query("insert into content_items (org_id, id, type) values ($1, $2, $3)", [
        orgs.a,
        id,
        type,
      ]);
      await pool.query(insert, [orgs.a, id]);
    }
    await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Studio Pass')", [
      orgs.a,
      items.bundle,
    ]);

    const inB = await organizations.createInvite(
      { email: emailOf("isla"), roleKey: "member", sendEmail: false },
      organizations.systemActor(orgs.b),
      people.owner_b!.userId,
    );
    const isla = await identity.linkOrCreateUser({
      email: emailOf("isla"),
      firstName: "Isla",
      lastName: "Moore",
    });
    await accept(orgs.b, inB.orgUserId, emailOf("isla"));
    await identityRepo.upsertProfile(isla.id, { displayName: "Isla M", headline: "Potter" });
    const inA = await organizations.createInvite(
      { email: emailOf("isla").toUpperCase(), roleKey: "member", sendEmail: false },
      organizations.systemActor(orgs.a),
      people.owner_a!.userId,
    );
    people.isla = { userId: isla.id, orgUserId: inA.orgUserId };

    await member("adam", "Adam", "Zeta");
    await member("zoe", "Zoe", "Apple");
    await grant("adam", "course", "2026-03-01T09:00:00Z");
    await grant("adam", "bundle", "2026-03-01T09:00:00Z");
    await grant("zoe", "download", "2026-03-01T09:00:00Z");
    await grant("zoe", "course", "2026-03-02T09:00:00Z");
    await grant("isla", "course", "2026-03-03T09:00:00Z");
    await grant("isla", "event", "2026-03-01T09:00:00Z");
  });

  afterAll(async () => {
    await pool?.end();
  });

  const shown = (rows: { orgUserId: string; target: { title: string | null } }[]) =>
    rows.map((row) => [
      Object.keys(people).find((name) => people[name]!.orgUserId === row.orgUserId),
      row.target.title,
    ]);

  it("carry each holder and what the grant opens, bundles included", async () => {
    const page = await list({ orgUserId: people.adam!.orgUserId, sort: "title" });
    expect(
      page.rows.map((row) => [
        row.person.id,
        row.person.firstName,
        row.person.lastName,
        row.person.email,
        row.target,
      ]),
    ).toEqual([
      [
        people.adam!.orgUserId,
        "Adam",
        "Zeta",
        emailOf("adam"),
        { type: "bundle", id: page.rows[0]!.bundleId, title: "Studio Pass" },
      ],
      [
        people.adam!.orgUserId,
        "Adam",
        "Zeta",
        emailOf("adam"),
        { type: "course", id: page.rows[1]!.contentId, title: "Wheel Throwing" },
      ],
    ]);
    expect(page.rows[0]).not.toHaveProperty("firstName");
  });

  it("show an invited holder by the invite email only, even with a profile in another org, and live once they accept", async () => {
    const invited = await list({ orgUserId: people.isla!.orgUserId, sort: "title" });
    expect(
      invited.rows.map((row) => [row.person.firstName, row.person.lastName, row.person.email]),
    ).toEqual([
      [null, null, emailOf("isla").toUpperCase()],
      [null, null, emailOf("isla").toUpperCase()],
    ]);
    await accept(orgs.a, people.isla!.orgUserId, emailOf("isla"));
    try {
      const accepted = await list({ orgUserId: people.isla!.orgUserId });
      expect(accepted.rows[0]?.person).toMatchObject({
        firstName: "Isla",
        lastName: "Moore",
        email: emailOf("isla"),
      });
      await identity.updateUser(people.isla!.userId, { firstName: "Isabel" });
      const changed = await list({ orgUserId: people.isla!.orgUserId });
      expect(changed.rows[0]?.person.firstName).toBe("Isabel");
    } finally {
      await identity.updateUser(people.isla!.userId, { firstName: "Isla" });
      await pool.query("update org_users set status = 'invited' where org_id = $1 and id = $2", [
        orgs.a,
        people.isla!.orgUserId,
      ]);
      await pool.query(
        "update invites set status = 'pending' where org_id = $1 and lower(email) = lower($2)",
        [orgs.a, emailOf("isla")],
      );
    }
  });

  it("search holders by name and email, an invited holder only by the invite email", async () => {
    expect((await list({ search: "moore" })).total).toBe(0);
    expect((await list({ search: "Isla M" })).total).toBe(0);
    expect(shown((await list({ search: `isla.${run}`, sort: "title" })).rows)).toEqual([
      ["isla", "Open Studio Night"],
      ["isla", "Wheel Throwing"],
    ]);
    expect(shown((await list({ search: "zeta", sort: "title" })).rows)).toEqual([
      ["adam", "Studio Pass"],
      ["adam", "Wheel Throwing"],
    ]);
  });

  it("search and sort by what the grant opens", async () => {
    const wheel = await list({ search: "wheel", sort: "name" });
    expect(shown(wheel.rows)).toEqual([
      ["adam", "Wheel Throwing"],
      ["zoe", "Wheel Throwing"],
      ["isla", "Wheel Throwing"],
    ]);
    expect(wheel.total).toBe(3);
    const titles = (await list({ sort: "title" })).rows.map((row) => row.target.title);
    expect(titles).toEqual([
      "Glaze Recipes",
      "Open Studio Night",
      "Studio Pass",
      "Wheel Throwing",
      "Wheel Throwing",
      "Wheel Throwing",
    ]);
    const reversed = (await list({ sort: "-title" })).rows.map((row) => row.target.title);
    expect(reversed).toEqual([...titles].reverse());
    expect(shown((await list({ type: "download" })).rows)).toEqual([["zoe", "Glaze Recipes"]]);
  });

  it("sort by holder name with invited holders last both ways", async () => {
    const byName = await list({ sort: "name" });
    expect(byName.rows.map((row) => row.person.firstName)).toEqual([
      "Adam",
      "Adam",
      "Zoe",
      "Zoe",
      null,
      null,
    ]);
    const reversed = await list({ sort: "-name" });
    expect(reversed.rows.map((row) => row.person.firstName)).toEqual([
      "Zoe",
      "Zoe",
      "Adam",
      "Adam",
      null,
      null,
    ]);
  });

  it("leave people out, and out of search and sort, for a reader who may not see them", async () => {
    const reader = actorWith({ orgId: orgs.a, org: ["access:read"] });
    const page = await list({ sort: "-email" }, reader);
    expect(page.total).toBe(6);
    expect(
      page.rows.every((row) => !row.person.firstName && !row.person.lastName && !row.person.email),
    ).toBe(true);
    expect(page.rows.every((row) => row.target.title === null && row.target.id)).toBe(true);
    expect((await list({ search: "zeta" }, reader)).total).toBe(0);
    expect((await list({ search: "wheel" }, reader)).total).toBe(0);
  });

  it("show a target's title only to a caller who can read it, and sort the unreadable last", async () => {
    const course = actorWith({ orgId: orgs.a, org: ["access:read", "courses:read"] });
    const page = await list({ sort: "title" }, course);
    expect(page.rows.map((row) => [row.target.type, row.target.title])).toEqual([
      ["course", "Wheel Throwing"],
      ["course", "Wheel Throwing"],
      ["course", "Wheel Throwing"],
      ...page.rows.slice(3).map((row) => [row.target.type, null]),
    ]);
    expect(page.rows.slice(3).every((row) => row.target.type !== "course")).toBe(true);
    const reversed = await list({ sort: "-title" }, course);
    expect(reversed.rows.slice(0, 3).map((row) => row.target.title)).toEqual([
      "Wheel Throwing",
      "Wheel Throwing",
      "Wheel Throwing",
    ]);
    expect((await list({ search: "glaze" }, course)).total).toBe(0);
  });

  it("page the same rows in the same order one at a time as all at once, whatever the sort", async () => {
    for (const sort of [
      "grantedAt",
      "-grantedAt",
      "name",
      "-name",
      "-email",
      "title",
      "-title",
      "status",
      "-status",
    ] as const) {
      const all = await list({ sort });
      const single = [];
      for (let page = 1; page <= all.total; page++) {
        single.push(...(await list({ sort, page, pageSize: 1 })).rows);
      }
      expect(
        single.map((row) => row.id),
        sort,
      ).toEqual(all.rows.map((row) => row.id));
      expect(new Set(single.map((row) => row.id)).size, sort).toBe(6);
    }
  });
});
