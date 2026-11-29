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

  async function grant(
    name: string,
    target: keyof typeof items,
    grantedAt: string,
    options: { status?: "active" | "revoked"; source?: string; expiresAt?: string } = {},
  ) {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, bundle_id, status, source, granted_at, expires_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        orgs.a,
        genId("entitlement"),
        people[name]!.orgUserId,
        target === "bundle" ? null : items[target],
        target === "bundle" ? items.bundle : null,
        options.status ?? "active",
        options.source ?? "manual",
        grantedAt,
        options.expiresAt ?? null,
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
    await grant("zoe", "download", "2026-03-01T09:00:00Z", { expiresAt: "2026-04-01T09:00:00Z" });
    await grant("zoe", "course", "2026-03-02T09:00:00Z");
    await grant("isla", "course", "2026-03-03T09:00:00Z", { source: "import" });
    await grant("isla", "event", "2026-03-01T09:00:00Z", { status: "revoked" });
  });

  afterAll(async () => {
    await pool?.end();
  });

  const holder = (orgUserId: string) =>
    Object.keys(people).find((name) => people[name]!.orgUserId === orgUserId);
  const held = (rows: { orgUserId: string; contentId: string | null; bundleId: string | null }[]) =>
    rows.map((row) => [
      holder(row.orgUserId),
      Object.keys(items).find(
        (key) => items[key as keyof typeof items] === (row.contentId ?? row.bundleId),
      ),
    ]);

  it("return each grant as the record it is, with no holder or product joined", async () => {
    const page = await list({ orgUserId: people.adam!.orgUserId });
    expect(page.total).toBe(2);
    for (const row of page.rows) {
      expect(Object.keys(row).sort()).toEqual(
        [
          "orgId",
          "id",
          "orgUserId",
          "bundleId",
          "contentId",
          "status",
          "source",
          "grantedAt",
          "expiresAt",
          "revokedAt",
          "createdAt",
          "updatedAt",
        ].sort(),
      );
    }
    expect(held(page.rows).sort()).toEqual([
      ["adam", "bundle"],
      ["adam", "course"],
    ]);
  });

  it("filter on the grant's own columns: holder, product, bundle, status and source", async () => {
    expect(held((await list({ contentId: items.course, sort: "grantedAt" })).rows)).toEqual([
      ["adam", "course"],
      ["zoe", "course"],
      ["isla", "course"],
    ]);
    expect(held((await list({ bundleId: items.bundle })).rows)).toEqual([["adam", "bundle"]]);
    expect(held((await list({ status: ["expired"] })).rows)).toEqual([["zoe", "download"]]);
    expect(held((await list({ status: ["revoked"] })).rows)).toEqual([["isla", "event"]]);
    expect((await list({ status: ["active"] })).total).toBe(4);
    expect((await list({ status: ["expired", "revoked"] })).total).toBe(2);
    expect(held((await list({ source: ["import"] })).rows)).toEqual([["isla", "course"]]);
    expect((await list({ orgUserId: people.zoe!.orgUserId, status: ["active"] })).total).toBe(1);
  });

  it("sort by grant date, expiry, status and source", async () => {
    const byGranted = (await list({ sort: "-grantedAt" })).rows;
    expect(held(byGranted).slice(0, 2)).toEqual([
      ["isla", "course"],
      ["zoe", "course"],
    ]);
    const byStatus = (await list({ sort: "status" })).rows.map((row) =>
      row.status === "revoked" ? "revoked" : row.expiresAt ? "expired" : "active",
    );
    expect(byStatus).toEqual(["active", "active", "active", "active", "expired", "revoked"]);
    expect(held((await list({ sort: "-source" })).rows).at(-1)).toEqual(["isla", "course"]);
    expect(held((await list({ sort: "source" })).rows)[0]).toEqual(["isla", "course"]);
  });

  it("refuse a caller without access:read, whatever else they may read", async () => {
    for (const actor of [
      actorWith({ orgId: orgs.a, content: { [items.course]: ["progress:read", "courses:read"] } }),
      actorWith({ orgId: orgs.a, org: ["people:read"] }),
    ]) {
      await expect(list({ contentId: items.course }, actor)).rejects.toThrow(
        "You need access:read",
      );
    }
  });

  it("page the same rows in the same order one at a time as all at once, whatever the sort", async () => {
    for (const sort of [
      "grantedAt",
      "-grantedAt",
      "expiresAt",
      "-expiresAt",
      "status",
      "-status",
      "source",
      "-source",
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
