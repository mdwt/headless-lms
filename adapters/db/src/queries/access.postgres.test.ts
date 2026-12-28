import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { sql, type SQL } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { communityMailReads } from "@headless-lms/core/automations";
import { EntitlementsServiceImpl, type ContentReader } from "@headless-lms/core/entitlements";
import {
  ALL_PERMISSIONS,
  DEFAULT_ROLES,
  type OrganizationServiceImpl,
  type RoleDefinition,
} from "@headless-lms/core/organizations";
import { genId } from "@headless-lms/core/shared/id";
import type { GrantStatus } from "@headless-lms/core/types";
import type { Tx } from "../client.js";
import { runMigrations } from "../migrate.js";
import { DrizzleContentRepository } from "../repositories/content.js";
import { DrizzleEntitlementsRepository } from "../repositories/entitlements.js";
import { DrizzleOutboxAppender } from "../repositories/outbox.js";
import { organizationsOn } from "../repositories/testing.js";
import { DrizzleUnitOfWork } from "../unit-of-work.js";
import {
  activeGrantHolders,
  amongCommunityGrantHolders,
  communityMember,
  grantIsActive,
  grantOpens,
  grantOpensItem,
  grantStatus,
  holdsActiveGrant,
  holdsCommunityGrant,
  openItems,
  openItemsOf,
  opensEverySpace,
  opensSpace,
  peopleStanding,
  personStanding,
} from "./access.js";
import { holdsPermission, personBadge, personBadges, type PersonBadgeRecord } from "./organizations/sql.js";

const url = process.env.TEST_DATABASE_URL;

const HOST: RoleDefinition = {
  key: "host",
  name: "Host",
  description: "Runs live sessions.",
  levels: ["org", "event"],
  team: true,
  permissions: ["events:write"],
};
const ROLES: readonly RoleDefinition[] = [...DEFAULT_ROLES, HOST];

describe.skipIf(!url)("shared access fragments on Postgres", () => {
  let pool: pg.Pool;
  let db: NodePgDatabase;
  let organizations: OrganizationServiceImpl;
  let entitlements: EntitlementsServiceImpl;
  let grants: DrizzleEntitlementsRepository;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const run = genId("user").slice(-8).toLowerCase();
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    oliver: genId("orgUser"),
    liam: genId("orgUser"),
    isla: genId("orgUser"),
    noah: genId("orgUser"),
    ruby: genId("orgUser"),
    grace: genId("orgUser"),
    tom: genId("orgUser"),
    zoe: genId("orgUser"),
    mia: genId("orgUser"),
    ava: genId("orgUser"),
    ben: genId("orgUser"),
    kai: genId("orgUser"),
    lucy: genId("orgUser"),
    owen: genId("orgUser"),
    nina: genId("orgUser"),
  };
  const removed = genId("orgUser");
  const outsider = genId("orgUser");
  const items = {
    course: genId("course"),
    download: genId("download"),
    cohort: genId("community"),
    draft: genId("community"),
    alumni: genId("community"),
    event: genId("event"),
  };
  const bundles = { membership: genId("bundle"), empty: genId("bundle") };
  const spaces = {
    open: genId("space"),
    clinic: genId("space"),
    lounge: genId("space"),
    draftOpen: genId("space"),
  };
  const guide = "role_guide";
  const helper = "role_helper";
  const gone = "role_gone";
  const photo = genId("asset");
  const foreignPhoto = genId("asset");
  const ids = Object.values(people);
  let owner: string;

  async function person(
    orgId: string,
    orgUserId: string,
    name: string,
    names: [string | null, string | null],
    status: "active" | "invited" = "active",
  ): Promise<string> {
    const userId = genId("user");
    await pool.query(
      "insert into users (id, email, first_name, last_name) values ($1, $2, $3, $4)",
      [userId, `${name}.${run}@example.com`, names[0], names[1]],
    );
    await pool.query(
      "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, $4)",
      [orgId, orgUserId, userId, status],
    );
    return userId;
  }

  async function item(
    orgId: string,
    id: string,
    type: "course" | "download" | "community" | "event",
    title: string,
    status = "published",
  ): Promise<void> {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, $3)", [
      orgId,
      id,
      type,
    ]);
    if (type === "event") {
      await pool.query(
        `insert into events (org_id, id, title, status, starts_at, ends_at, time_zone)
         values ($1, $2, $3, $4, now() + interval '1 day', now() + interval '2 days', 'UTC')`,
        [orgId, id, title, status],
      );
      return;
    }
    const table = { course: "courses", download: "downloads", community: "communities" }[type];
    await pool.query(
      `insert into ${table} (org_id, id, title, slug, status) values ($1, $2, $3, $2, $4)`,
      [orgId, id, title, status],
    );
  }

  async function role(orgUserId: string, roleKey: string, on?: [string, string]): Promise<void> {
    await pool.query(
      `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
       values ($1, $2, $3, $4, $5, $6, 'system')`,
      [org, genId("roleAssignment"), orgUserId, roleKey, on?.[0] ?? null, on?.[1] ?? null],
    );
  }

  async function storedRole(
    key: string,
    base: string,
    fields: {
      name?: string;
      levels?: string[];
      permissions?: Record<string, boolean>;
      team?: boolean;
    } = {},
  ): Promise<void> {
    await pool.query(
      `insert into org_roles (org_id, id, key, name, base, levels, permissions, team)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        org,
        genId("orgRole"),
        key,
        fields.name ?? null,
        base,
        fields.levels ?? null,
        JSON.stringify(fields.permissions ?? {}),
        fields.team ?? null,
      ],
    );
  }

  async function grant(
    orgUserId: string,
    target: { contentId?: string; bundleId?: string },
    state: "active" | "expired" | "revoked" | "ends" = "active",
    orgId = org,
  ): Promise<string> {
    const id = genId("entitlement");
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, bundle_id, status, source, expires_at, revoked_at)
       values ($1, $2, $3, $4, $5, $6, 'manual', $7, $8)`,
      [
        orgId,
        id,
        orgUserId,
        target.contentId ?? null,
        target.bundleId ?? null,
        state === "revoked" ? "revoked" : "active",
        state === "expired"
          ? new Date(Date.now() - 60_000)
          : state === "ends"
            ? new Date(Date.now() + 86_400_000)
            : null,
        state === "revoked" ? new Date() : null,
      ],
    );
    return id;
  }

  async function space(
    id: string,
    communityId: string,
    name: string,
    accessRule: "all_members" | "by_request" | "by_invite",
    seq: number,
  ): Promise<void> {
    await pool.query(
      "insert into spaces (org_id, id, community_id, name, seq, access_rule) values ($1, $2, $3, $4, $5, $6)",
      [org, id, communityId, name, seq, accessRule],
    );
  }

  async function place(
    spaceId: string,
    orgUserId: string,
    status: "requested" | "invited" | "active" | "revoked",
  ): Promise<void> {
    await pool.query(
      `insert into space_members (org_id, id, community_id, space_id, org_user_id, status, source)
       values ($1, $2, $3, $4, $5, $6, 'manual')`,
      [org, genId("spaceMember"), items.cohort, spaceId, orgUserId, status],
    );
  }

  async function peopleWhere(condition: (orgId: SQL, orgUserId: SQL) => SQL): Promise<string[]> {
    const result = await db.execute<{ id: string }>(sql`
      select ou.id from org_users ou
      where ou.org_id = ${org} and ${condition(sql`ou.org_id`, sql`ou.id`)}
    `);
    return result.rows.map((row) => row.id).sort();
  }

  const named = (found: string[]) =>
    Object.entries(people)
      .filter(([, id]) => found.includes(id))
      .map(([name]) => name)
      .sort();

  function contentReader(content: DrizzleContentRepository): ContentReader {
    return {
      contentTypeOf: (orgId, contentId) => content.contentTypeOf(orgId, contentId),
      findBundleItems: (orgId, query) => content.findBundleItems(orgId, query),
      listCommunitiesWithBundles: (orgIds, query) =>
        content.listCommunitiesWithBundles(orgIds, query),
      lookupSpace: (orgId, spaceId) => content.findSpace(orgId, spaceId),
      lookupSpaces: (orgId, communityId) => content.listSpaces(orgId, communityId),
      lookupEvent: async () => {
        throw new Error("not used");
      },
    };
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    db = drizzle(pool);
    organizations = organizationsOn(db, ROLES);
    grants = new DrizzleEntitlementsRepository(db);
    entitlements = new EntitlementsServiceImpl({
      repo: grants,
      content: contentReader(new DrizzleContentRepository(db)),
      permissions: organizations,
      uow: new DrizzleUnitOfWork(db, (tx: Tx) => ({
        entitlements: new DrizzleEntitlementsRepository(tx),
        outbox: new DrizzleOutboxAppender(tx),
      })),
    });

    owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const [id, name] of [
      [org, "Spanish in 90 Days"],
      [elsewhere, "Glass School"],
    ] as const) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, $2, $1, $3)",
        [id, name, owner],
      );
    }

    const sarah = await person(org, people.sarah, "sarah", ["Sarah", "Lee"]);
    const james = await person(org, people.james, "james", ["James", "Park"]);
    await person(org, people.emma, "emma", ["Emma", null]);
    await person(org, people.oliver, "oliver", [null, "Reed"]);
    const liam = await person(org, people.liam, "liam", ["Liam", "Cole"]);
    await person(org, people.isla, "isla", ["Isla", "Moore"]);
    await person(org, people.noah, "noah", [null, null]);
    const ruby = await person(org, people.ruby, "ruby", ["Ruby", "Fox"], "invited");
    await person(org, people.grace, "grace", ["Grace", "Hall"]);
    await person(org, people.tom, "tom", ["", "Baker"]);
    await person(org, people.zoe, "zoe", ["Zoe", "Lane"]);
    await person(org, people.mia, "mia", ["Mia", "Wood"]);
    await person(org, people.ava, "ava", ["Ava", "Kent"]);
    await person(org, people.ben, "ben", ["Ben", "Shaw"]);
    await person(org, people.kai, "kai", ["Kai", "Rowe"]);
    await person(org, people.lucy, "lucy", ["Lucy", "Dunn"]);
    await person(org, people.owen, "owen", ["Owen", "Pike"]);
    await person(org, people.nina, "nina", ["Nina", "Voss"]);
    await person(elsewhere, outsider, "piper", ["Piper", "Glass"]);

    for (const [orgId, id] of [
      [org, photo],
      [elsewhere, foreignPhoto],
    ] as const) {
      await pool.query(
        `insert into assets (org_id, id, key, kind, filename, content_type, status, uploaded_by)
         values ($1, $2, $2, 'image', 'me.png', 'image/png', 'ready', $3)`,
        [orgId, id, people.sarah],
      );
    }
    await pool.query(
      "insert into user_profiles (user_id, display_name, headline, image_asset_org_id, image_asset_id) values ($1, '  Profe Sarah  ', 'Founder', $2, $3)",
      [sarah, org, photo],
    );
    await pool.query(
      "insert into user_profiles (user_id, display_name, headline, image_asset_org_id, image_asset_id) values ($1, '   ', null, $2, $3)",
      [james, elsewhere, foreignPhoto],
    );
    await pool.query(
      "insert into user_profiles (user_id, display_name, headline) values ($1, 'Liam C.', 'Moderator')",
      [liam],
    );
    await pool.query(
      "insert into user_profiles (user_id, display_name, headline, image_asset_org_id, image_asset_id) values ($1, 'Ruby F.', 'Invited', $2, $3)",
      [ruby, org, photo],
    );

    await item(org, items.course, "course", "Spanish Basics");
    await item(org, items.download, "download", "Verb tables");
    await item(org, items.cohort, "community", "Spring cohort");
    await item(org, items.draft, "community", "Autumn cohort", "draft");
    await item(org, items.alumni, "community", "Alumni");
    await item(org, items.event, "event", "Live Q&A");
    await item(elsewhere, items.cohort, "community", "Glass cohort");
    for (const [id, name] of [
      [bundles.membership, "Membership"],
      [bundles.empty, "Empty"],
    ] as const) {
      await pool.query("insert into bundles (org_id, id, name) values ($1, $2, $3)", [
        org,
        id,
        name,
      ]);
    }
    for (const contentId of [items.cohort, items.course, items.draft]) {
      await pool.query(
        "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)",
        [org, bundles.membership, contentId],
      );
    }

    await space(spaces.open, items.cohort, "Welcome", "all_members", 1);
    await space(spaces.clinic, items.cohort, "Clinic", "by_request", 2);
    await space(spaces.lounge, items.cohort, "Lounge", "by_invite", 3);
    await space(spaces.draftOpen, items.draft, "Planning", "all_members", 1);

    await storedRole("moderator", "moderator", { name: "Community host" });
    await storedRole("member", "member", { name: "Learner" });
    await storedRole(guide, "moderator", {
      name: "Guide",
      levels: ["community"],
      permissions: { "communities:read": true, "communities:moderate": false },
      team: false,
    });
    await storedRole(helper, "instructor", {
      name: "Helper",
      levels: ["course"],
      permissions: { "courses:write": false, "progress:read": false },
    });
    await storedRole(gone, "retired", { name: "Retired" });
    await pool.query(
      "insert into org_roles (org_id, id, key, name, base, permissions) values ($1, $2, 'moderator', 'Glass host', 'moderator', $3)",
      [elsewhere, genId("orgRole"), JSON.stringify({ "communities:read": true })],
    );

    await role(people.sarah, "owner");
    await role(people.james, "admin");
    await role(people.liam, "moderator", [items.cohort, "community"]);
    await role(people.isla, "moderator", [items.cohort, "community"]);
    await role(people.noah, guide, [items.cohort, "community"]);
    await role(people.ruby, "admin");
    await role(people.grace, "moderator");
    await role(people.tom, "instructor", [items.course, "course"]);
    await role(people.tom, helper);
    await role(people.zoe, gone);
    await role(people.zoe, gone, [items.cohort, "community"]);
    await role(people.mia, "instructor", [items.cohort, "community"]);
    await role(people.mia, helper, [items.course, "course"]);
    await role(people.owen, HOST.key, [items.event, "event"]);
    await role(people.nina, HOST.key);
    await role(people.lucy, guide, [items.draft, "community"]);

    await grant(people.emma, { contentId: items.cohort });
    await grant(people.oliver, { bundleId: bundles.membership });
    await grant(people.oliver, { bundleId: bundles.empty });
    await grant(people.liam, { contentId: items.cohort }, "ends");
    await grant(people.ruby, { contentId: items.cohort });
    await grant(people.ava, { contentId: items.cohort }, "expired");
    await grant(people.ava, { contentId: items.course });
    await grant(people.ben, { contentId: items.cohort }, "revoked");
    await grant(people.ben, { bundleId: bundles.membership }, "expired");
    await grant(people.kai, { contentId: items.cohort });
    await grant(people.kai, { bundleId: bundles.membership });
    await grant(people.lucy, { contentId: items.draft });
    await grant(people.mia, { contentId: items.cohort });
    await grant(people.tom, { contentId: items.alumni });
    await grant(people.owen, { contentId: items.cohort });
    await grant(people.nina, { contentId: items.cohort });
    await grant(outsider, { contentId: items.cohort }, "active", elsewhere);

    await place(spaces.clinic, people.emma, "active");
    await place(spaces.clinic, people.oliver, "requested");
    await place(spaces.clinic, people.ava, "active");
    await place(spaces.clinic, people.tom, "active");
    await place(spaces.lounge, people.emma, "invited");
    await place(spaces.lounge, people.kai, "active");
    await place(spaces.lounge, people.mia, "revoked");
    await place(spaces.lounge, people.ben, "active");
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("who can open what", () => {
    async function opened(orgUserId: string): Promise<string[]> {
      const result = await db.execute<{ content_id: string }>(sql`
        select distinct oi.content_id from ${openItems(sql`${org}`)} oi
        where oi.org_user_id = ${orgUserId}
      `);
      return result.rows.map((row) => row.content_id).sort();
    }

    it("opens an item through an active grant to it or to a bundle that holds it now", async () => {
      expect(await opened(people.emma)).toEqual([items.cohort]);
      expect(await opened(people.oliver)).toEqual([items.cohort, items.course, items.draft].sort());
      expect(await opened(people.liam)).toEqual([items.cohort]);
      expect(await opened(people.ava)).toEqual([items.course]);
      expect(await opened(people.ben)).toEqual([]);
      expect(await opened(people.sarah)).toEqual([]);
      expect(await opened(outsider)).toEqual([]);
    });

    it("says for each opened item which grant opens it and whether the grant is to the item", async () => {
      const result = await db.execute<{ content_id: string; direct: boolean; source: string }>(sql`
        select oi.content_id, oi.direct, oi.source from ${openItems(sql`${org}`)} oi
        where oi.org_user_id = ${people.kai}
      `);

      const byItem = (a: { content_id: string; direct: boolean }, b: typeof a) =>
        (a.content_id < b.content_id ? -1 : a.content_id > b.content_id ? 1 : 0) ||
        Number(a.direct) - Number(b.direct);

      expect([...result.rows].sort(byItem)).toEqual(
        [
          { content_id: items.cohort, direct: false, source: "manual" },
          { content_id: items.cohort, direct: true, source: "manual" },
          { content_id: items.course, direct: false, source: "manual" },
          { content_id: items.draft, direct: false, source: "manual" },
        ].sort(byItem),
      );
    });

    it("agrees with the entitlements service on every person and item", async () => {
      for (const orgUserId of [...ids, removed]) {
        expect(await opened(orgUserId)).toEqual(
          (await entitlements.listAccessibleContent(org, orgUserId)).sort(),
        );
      }
      for (const contentId of Object.values(items)) {
        const holders = await peopleWhere((orgId, orgUserId) =>
          holdsActiveGrant(orgId, orgUserId, sql`${contentId}`),
        );
        expect(holders).toEqual((await entitlements.grantedOrgUserIds(org, contentId)).sort());
        for (const orgUserId of ids) {
          expect(holders.includes(orgUserId)).toBe(
            await entitlements.hasAccess(org, orgUserId, contentId),
          );
        }
      }
    });

    it("follows the bundle's items as they change", async () => {
      const holders = () =>
        peopleWhere((orgId, orgUserId) =>
          holdsActiveGrant(orgId, orgUserId, sql`${items.download}`),
        );

      expect(await holders()).toEqual([]);
      await pool.query(
        "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)",
        [org, bundles.membership, items.download],
      );
      expect(named(await holders())).toEqual(["kai", "oliver"]);
      expect(await holders()).toEqual(
        (await entitlements.grantedOrgUserIds(org, items.download)).sort(),
      );
      await pool.query(
        "delete from bundle_items where org_id = $1 and bundle_id = $2 and content_id = $3",
        [org, bundles.membership, items.download],
      );
      expect(await holders()).toEqual([]);
      await expect(entitlements.hasAccess(org, people.oliver, items.download)).resolves.toBe(false);
    });

    it("reads a grant's status and whether it is active from the same rule", async () => {
      const result = await db.execute<{
        org_user_id: string;
        status: GrantStatus;
        active: boolean;
        opens: boolean;
      }>(sql`
        select e.org_user_id, ${grantStatus(sql`e`)} as status, ${grantIsActive(sql`e`)} as active,
          ${grantOpens(sql`e`, sql`${items.cohort}`)} as opens
        from entitlements e
        where e.org_id = ${org} and e.org_user_id = any(${sql.param([people.ava, people.ben, people.liam, people.oliver])}::text[])
        order by e.org_user_id, e.content_id nulls last, e.bundle_id
      `);
      const seen = result.rows.map((row) => [
        named([row.org_user_id])[0],
        row.status,
        row.active,
        row.opens,
      ]);

      expect(seen).toEqual(
        expect.arrayContaining([
          ["ava", "expired", false, true],
          ["ava", "active", true, false],
          ["ben", "revoked", false, true],
          ["ben", "expired", false, true],
          ["liam", "active", true, true],
          ["oliver", "active", true, true],
          ["oliver", "active", true, false],
        ]),
      );
      expect(seen).toHaveLength(7);
    });
    it("lists an item's openers as the organization's opened items list them for that item", async () => {
      const rowsOf = async (from: SQL) => {
        const result = await db.execute<Record<string, unknown>>(sql`
          select oi.org_id, oi.org_user_id, oi.content_id, oi.entitlement_id, oi.direct,
            oi.source, oi.granted_at, oi.expires_at
          from ${from} oi
          order by oi.entitlement_id
        `);
        return result.rows;
      };

      for (const contentId of [...Object.values(items), genId("event")]) {
        expect(await rowsOf(openItemsOf(sql`${org}`, sql`${contentId}`))).toEqual(
          await rowsOf(sql`(select * from ${openItems(sql`${org}`)} every where every.content_id = ${contentId})`),
        );
      }
      expect(await rowsOf(openItemsOf(sql`${org}`, sql`${items.cohort}`))).not.toHaveLength(0);
    });

    it("finds by an item's id the same grants that open it", async () => {
      const grantsOf = async (opens: (grant: SQL, contentId: SQL) => SQL, contentId: string) => {
        const result = await db.execute<{ id: string }>(sql`
          select e.id from entitlements e
          where e.org_id = ${org} and ${opens(sql`e`, sql`${contentId}`)}
          order by e.id
        `);
        return result.rows.map((row) => row.id);
      };

      for (const contentId of [...Object.values(items), genId("course")]) {
        const expected = await grantsOf(grantOpens, contentId);
        expect(
          await grantsOf((grant, item) => grantOpensItem(sql`${org}`, grant, item), contentId),
        ).toEqual(expected);
      }
      expect(await grantsOf(grantOpens, items.cohort)).not.toHaveLength(0);
      expect(await grantsOf(grantOpens, items.course)).not.toHaveLength(0);
    });

    it("agrees with the active check the entitlements commands use, grant by grant", async () => {
      const result = await db.execute<{
        org_user_id: string;
        content_id: string | null;
        bundle_id: string | null;
        active: boolean;
      }>(sql`
        select e.org_user_id, e.content_id, e.bundle_id, ${grantIsActive(sql`e`)} as active
        from entitlements e
        where e.org_id = ${org}
      `);

      expect(result.rows.filter((row) => row.active).length).toBeGreaterThan(0);
      expect(result.rows.filter((row) => !row.active).length).toBe(3);
      for (const row of result.rows) {
        const held = await grants.lockActiveGrant(org, {
          orgUserId: row.org_user_id,
          contentId: row.content_id,
          bundleId: row.bundle_id,
        });
        expect(held !== null).toBe(row.active);
      }
      for (const orgUserId of ids) {
        const active = result.rows.filter((row) => row.org_user_id === orgUserId && row.active);
        const targets = await grants.listGrantTargets(org, orgUserId);
        expect(targets.map((target) => target.contentId ?? target.bundleId).sort()).toEqual(
          active.map((row) => row.content_id ?? row.bundle_id).sort(),
        );
        await expect(grants.holdsAnyGrant(org, orgUserId)).resolves.toBe(active.length > 0);
      }
    });
  });

  describe("holdsPermission", () => {
    it("agrees with the organizations service on who holds each permission, org-wide and on each item", async () => {
      const cases = ALL_PERMISSIONS.flatMap((permission) =>
        [undefined, ...Object.values(items)].map((on) => ({ permission, on })),
      );
      const compared = await Promise.all(
        cases.map(async ({ permission, on }) => ({
          label: `${permission} on ${on ?? "the org"}`,
          held: await peopleWhere((orgId, orgUserId) =>
            holdsPermission(
              ROLES,
              permission,
              orgId,
              orgUserId,
              on === undefined ? undefined : sql`${on}`,
            ),
          ),
          expected: (await organizations.holders(org, permission, on)).sort(),
        })),
      );
      for (const { label, held, expected } of compared) {
        expect(held, label).toEqual(expected);
      }
    });

    it("resolves a role from the organization's stored role, the deployment's role otherwise", async () => {
      const readers = await peopleWhere((orgId, orgUserId) =>
        holdsPermission(ROLES, "communities:read", orgId, orgUserId, sql`${items.cohort}`),
      );
      const moderators = await peopleWhere((orgId, orgUserId) =>
        holdsPermission(ROLES, "communities:moderate", orgId, orgUserId, sql`${items.cohort}`),
      );
      const progress = await peopleWhere((orgId, orgUserId) =>
        holdsPermission(ROLES, "progress:read", orgId, orgUserId, sql`${items.course}`),
      );
      const hosts = await peopleWhere((orgId, orgUserId) =>
        holdsPermission(ROLES, "events:read", orgId, orgUserId, sql`${items.event}`),
      );

      expect(named(readers)).toEqual(["james", "noah", "sarah"]);
      expect(named(moderators)).toEqual(["grace", "isla", "james", "liam", "sarah"]);
      expect(named(progress)).toEqual(["james", "sarah", "tom"]);
      expect(named(hosts)).toEqual(["james", "nina", "owen", "sarah"]);
    });

    it("holds nothing for an invited person, another organization's person or without the item", async () => {
      const orgWide = await peopleWhere((orgId, orgUserId) =>
        holdsPermission(ROLES, "communities:moderate", orgId, orgUserId),
      );
      const foreign = await db.execute<{ held: boolean }>(sql`
        select ${holdsPermission(ROLES, "communities:read", sql`${elsewhere}`, sql`${people.james}`, sql`${items.cohort}`)} as held
      `);

      expect(named(orgWide)).toEqual(["grace", "james", "sarah"]);
      expect(foreign.rows[0]?.held).toBe(false);
    });
  });

  describe("community membership and spaces", () => {
    const communities = [items.cohort, items.draft, items.alumni];

    it("agrees with the entitlements service on who is a member of each community", async () => {
      for (const communityId of communities) {
        const members = await peopleWhere((orgId, orgUserId) =>
          communityMember(personStanding(ROLES, orgId, orgUserId), sql`${communityId}`),
        );
        expect(members).toEqual(
          (await entitlements.communityMembersAmong(org, communityId, ids)).sort(),
        );
        expect(members).toEqual((await entitlements.communityMemberIds(org, communityId)).sort());
      }
    });

    it("makes a member of whoever holds an active grant while the community is published, or reads it", async () => {
      const cohort = await peopleWhere((orgId, orgUserId) =>
        communityMember(personStanding(ROLES, orgId, orgUserId), sql`${items.cohort}`),
      );
      const draft = await peopleWhere((orgId, orgUserId) =>
        communityMember(personStanding(ROLES, orgId, orgUserId), sql`${items.draft}`),
      );
      const granted = await peopleWhere((orgId, orgUserId) =>
        holdsCommunityGrant(orgId, orgUserId, sql`${items.draft}`),
      );

      expect(named(cohort)).toEqual([
        "emma",
        "james",
        "kai",
        "liam",
        "mia",
        "nina",
        "noah",
        "oliver",
        "owen",
        "ruby",
        "sarah",
      ]);
      expect(named(draft)).toEqual(["james", "lucy", "sarah"]);
      expect(granted).toEqual([]);
    });

    it("agrees with the entitlements service on who opens every space", async () => {
      for (const communityId of communities) {
        const openers = await peopleWhere((orgId, orgUserId) =>
          opensEverySpace(personStanding(ROLES, orgId, orgUserId), sql`${communityId}`),
        );
        expect(openers).toEqual((await entitlements.everySpaceOpeners(org, communityId)).sort());
      }
      expect(
        named(
          await peopleWhere((orgId, orgUserId) =>
            opensEverySpace(personStanding(ROLES, orgId, orgUserId), sql`${items.cohort}`),
          ),
        ),
      ).toEqual(["james", "liam", "noah", "sarah"]);
    });

    it("agrees with the entitlements service on who opens each space", async () => {
      for (const spaceId of Object.values(spaces)) {
        const openers = await peopleWhere((orgId, orgUserId) =>
          opensSpace(personStanding(ROLES, orgId, orgUserId), sql`${spaceId}`),
        );
        expect(openers).toEqual((await entitlements.spaceOpenersAmong(org, spaceId, ids)).sort());
      }
    });

    it("finds the same members, openers and grant holders when reading across people", async () => {
      for (const communityId of [...communities, genId("community")]) {
        const community = sql`${communityId}`;
        expect(
          await peopleWhere((orgId, orgUserId) =>
            communityMember(peopleStanding(ROLES, orgId, orgUserId), community),
          ),
        ).toEqual(
          await peopleWhere((orgId, orgUserId) =>
            communityMember(personStanding(ROLES, orgId, orgUserId), community),
          ),
        );
        expect(
          await peopleWhere((orgId, orgUserId) =>
            opensEverySpace(peopleStanding(ROLES, orgId, orgUserId), community),
          ),
        ).toEqual(
          await peopleWhere((orgId, orgUserId) =>
            opensEverySpace(personStanding(ROLES, orgId, orgUserId), community),
          ),
        );
        expect(
          await peopleWhere((orgId, orgUserId) =>
            amongCommunityGrantHolders(orgId, orgUserId, community),
          ),
        ).toEqual(
          await peopleWhere((orgId, orgUserId) => holdsCommunityGrant(orgId, orgUserId, community)),
        );
      }
      for (const contentId of Object.values(items)) {
        expect(
          await peopleWhere(
            (orgId, orgUserId) => sql`${orgUserId} in ${activeGrantHolders(orgId, sql`${contentId}`)}`,
          ),
        ).toEqual(
          await peopleWhere((orgId, orgUserId) =>
            holdsActiveGrant(orgId, orgUserId, sql`${contentId}`),
          ),
        );
      }
      for (const spaceId of [...Object.values(spaces), genId("space")]) {
        expect(
          await peopleWhere((orgId, orgUserId) =>
            opensSpace(peopleStanding(ROLES, orgId, orgUserId), sql`${spaceId}`),
          ),
        ).toEqual(
          await peopleWhere((orgId, orgUserId) =>
            opensSpace(personStanding(ROLES, orgId, orgUserId), sql`${spaceId}`),
          ),
        );
      }
      expect(
        named(
          await peopleWhere((orgId, orgUserId) =>
            amongCommunityGrantHolders(orgId, orgUserId, sql`${items.cohort}`),
          ),
        ),
      ).toEqual(["emma", "kai", "liam", "mia", "nina", "oliver", "owen", "ruby"]);
    });

    it("opens an all-members space to members, and a restricted one to an active placement", async () => {
      const openers = async (spaceId: string) =>
        named(
          await peopleWhere((orgId, orgUserId) =>
            opensSpace(personStanding(ROLES, orgId, orgUserId), sql`${spaceId}`),
          ),
        );

      expect(await openers(spaces.open)).toEqual([
        "emma",
        "james",
        "kai",
        "liam",
        "mia",
        "nina",
        "noah",
        "oliver",
        "owen",
        "ruby",
        "sarah",
      ]);
      expect(await openers(spaces.clinic)).toEqual(["emma", "james", "liam", "noah", "sarah"]);
      expect(await openers(spaces.lounge)).toEqual(["james", "kai", "liam", "noah", "sarah"]);
      expect(await openers(spaces.draftOpen)).toEqual(["james", "lucy", "sarah"]);
      expect(await openers(genId("space"))).toEqual([]);
    });

    it("names in the community welcome the spaces a grant opens, before and after the invitation is accepted", async () => {
      const content = contentReader(new DrizzleContentRepository(db));
      const { mail } = communityMailReads({
        content: content as never,
        entitlements,
        organizations,
      } as never);
      const emma = await organizations.actorFor(org, people.emma);

      expect(await mail.openSpaceNames(org, people.ruby, items.cohort)).toEqual(["Welcome"]);
      expect(await mail.openSpaceNames(org, people.emma, items.cohort)).toEqual([
        "Welcome",
        "Clinic",
      ]);
      expect(await mail.openSpaceNames(org, people.emma, items.cohort)).toEqual(
        (await entitlements.openSpacesFor(items.cohort, emma!)).map((space) => space.name),
      );
      expect(await mail.openSpaceNames(org, people.james, items.cohort)).toEqual([
        "Welcome",
        "Clinic",
        "Lounge",
      ]);
      expect(await mail.openSpaceNames(org, people.tom, items.cohort)).toEqual([]);
    });
  });

  describe("personBadge", () => {
    async function badges(contentId: string | null): Promise<Map<string, PersonBadgeRecord>> {
      const result = await db.execute<
        { asked: string } & Record<keyof PersonBadgeRecord, unknown>
      >(sql`
        select asked.id as asked, badge.*
        from unnest(${sql.param([...ids, removed, outsider])}::text[]) as asked(id)
        left join lateral ${personBadge(ROLES, sql`${org}`, sql`asked.id`, sql`${contentId}`)} badge on true
      `);
      return new Map(result.rows.map(({ asked, ...row }) => [asked, row as PersonBadgeRecord]));
    }

    it("reads the same badge as a one-row lookup and as a join across people", async () => {
      for (const contentId of [...Object.values(items), null]) {
        const across = await db.execute<Record<string, unknown>>(sql`
          select badge.* from org_users ou
          join lateral ${personBadges(ROLES, sql`${org}`, sql`ou.id`, sql`${contentId}`)} badge on true
          where ou.org_id = ${org}
          order by badge.id
        `);
        const one = await db.execute<Record<string, unknown>>(sql`
          select badge.* from org_users ou
          join lateral ${personBadge(ROLES, sql`${org}`, sql`ou.id`, sql`${contentId}`)} badge on true
          where ou.org_id = ${org}
          order by badge.id
        `);
        expect(one.rows).toEqual(across.rows);
        expect(one.rows).toHaveLength(ids.length);
      }
    });

    it("gives every person of the organization a row, and none to a removed person or an outsider", async () => {
      for (const contentId of [...Object.values(items), null]) {
        const rows = await badges(contentId);
        for (const id of ids) {
          expect(rows.get(id)?.id, `${named([id])[0]} on ${contentId}`).toBe(id);
        }
        expect(rows.get(removed)?.id ?? null).toBeNull();
        expect(rows.get(outsider)?.id ?? null).toBeNull();
      }
    });

    it("shows the role held on the item before the org role, and no badge without a team role", async () => {
      const cohort = await badges(items.cohort);
      const course = await badges(items.course);
      const badge = (rows: Map<string, PersonBadgeRecord>, id: string) => [
        rows.get(id)?.team,
        rows.get(id)?.role_name,
      ];

      expect(badge(cohort, people.sarah)).toEqual([true, "Owner"]);
      expect(badge(cohort, people.liam)).toEqual([true, "Community host"]);
      expect(badge(cohort, people.grace)).toEqual([true, "Community host"]);
      expect(badge(cohort, people.noah)).toEqual([false, null]);
      expect(badge(cohort, people.emma)).toEqual([false, null]);
      expect(badge(cohort, people.mia)).toEqual([false, null]);
      expect(badge(cohort, people.zoe)).toEqual([false, null]);
      expect(badge(cohort, people.ruby)).toEqual([true, "Admin"]);
      expect(badge(course, people.tom)).toEqual([true, "Instructor"]);
      expect(badge(cohort, people.tom)).toEqual([false, null]);
      expect(badge(course, people.mia)).toEqual([true, "Helper"]);
      expect(badge(await badges(null), people.sarah)).toEqual([false, null]);
    });

    it("shows an active person's names, headline and own-organization photo, and nothing of an invited person", async () => {
      const rows = await badges(items.cohort);

      expect(rows.get(people.sarah)).toMatchObject({
        status: "active",
        first_name: "Sarah",
        last_name: "Lee",
        display_name: "Profe Sarah",
        headline: "Founder",
        image_asset_id: photo,
      });
      expect(rows.get(people.james)).toMatchObject({
        display_name: "James Park",
        image_asset_id: null,
      });
      expect(rows.get(people.emma)).toMatchObject({ display_name: "Emma" });
      expect(rows.get(people.tom)).toMatchObject({ display_name: "Baker" });
      expect(rows.get(people.noah)).toMatchObject({ display_name: null });
      expect(rows.get(people.ruby)).toMatchObject({
        status: "invited",
        first_name: null,
        last_name: null,
        display_name: null,
        headline: null,
        image_asset_id: null,
      });
    });
  });
});
