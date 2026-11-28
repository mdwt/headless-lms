import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { createFileUrls } from "@headless-lms/core/assets";
import { ContentService } from "@headless-lms/core/content";
import { EntitlementsServiceImpl, type ContentReader } from "@headless-lms/core/entitlements";
import { actorWith } from "@headless-lms/core/organizations";
import { ConflictError, NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import type { Tx } from "../client.js";
import { runMigrations } from "../migrate.js";
import { DrizzleUnitOfWork } from "../unit-of-work.js";
import { DrizzleContentRepository } from "./content.js";
import { DrizzleEntitlementsRepository } from "./entitlements.js";
import { DrizzleOutboxAppender } from "./outbox.js";

const url = process.env.TEST_DATABASE_URL;

class SlowCountRepository extends DrizzleEntitlementsRepository {
  override async countActiveSpaceMembers(
    orgId: string,
    spaceId: string,
    targetIds: string[],
    excluding: string[],
  ): Promise<number> {
    const count = await super.countActiveSpaceMembers(orgId, spaceId, targetIds, excluding);
    await new Promise((resolve) => setTimeout(resolve, 150));
    return count;
  }
}

function contentReader(content: DrizzleContentRepository): ContentReader {
  return {
    contentTypeOf: (orgId, contentId) => content.contentTypeOf(orgId, contentId),
    listContentTitles: (orgId, query) => content.listContentTitles(orgId, query),
    findBundleItems: (orgId, query) => content.findBundleItems(orgId, query),
    listCommunitiesWithBundles: (orgIds, query) =>
      content.listCommunitiesWithBundles(orgIds, query),
    getSpace: (spaceId, actor) => content.findSpace(actor.orgId, spaceId),
    listSpaces: (communityId, actor) => content.listSpaces(actor.orgId, communityId),
    getEvent: async () => {
      throw new Error("not used");
    },
  };
}

describe.skipIf(!url)("access resolution on Postgres", () => {
  let pool: pg.Pool;
  let db: NodePgDatabase;
  let content: DrizzleContentRepository;
  let grants: DrizzleEntitlementsRepository;
  let service: EntitlementsServiceImpl;
  const org = genId("organization");
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    oliver: genId("orgUser"),
    grace: genId("orgUser"),
    reader: genId("orgUser"),
    tom: genId("orgUser"),
  };
  const items = { course: "", download: "", community: "", draft: "", inBundle: "", bundle: "" };
  let space = "";
  const system = actorWith({ id: "system", orgId: org, owner: true });
  const member = (id: string) => actorWith({ id, orgId: org });

  async function addPerson(orgId: string, orgUserId: string): Promise<void> {
    const user = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@test`]);
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      orgId,
      orgUserId,
      user,
    ]);
  }

  async function addOrg(orgId: string): Promise<void> {
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Bakers Circle', $1, $2)",
      [orgId, owner],
    );
  }

  async function grant(
    orgId: string,
    orgUserId: string,
    target: { contentId?: string; bundleId?: string },
    expiresAt: Date | null = null,
  ) {
    return grants.insert(orgId, { orgUserId, ...target, expiresAt, source: "manual" });
  }

  async function publishedCommunity(orgId: string, title: string): Promise<string> {
    const community = await content.createCommunity(orgId, { title }, genId("community"));
    await content.updateCommunity(orgId, community.id, { status: "published" });
    return community.id;
  }

  function serviceOn(slowCount = false, reader?: ContentReader): EntitlementsServiceImpl {
    return new EntitlementsServiceImpl({
      repo: grants,
      content: reader ?? contentReader(content),
      fileUrls: { publicImage: () => "" },
      permissions: {
        holders: async (orgId, permission) =>
          orgId === org && permission === "communities:read" ? [people.reader] : [],
        roleKeysGranting: async () => {
          throw new Error("not used");
        },
        systemActor: () => system,
      },
      uow: new DrizzleUnitOfWork(db, (tx: Tx) => ({
        entitlements: slowCount
          ? new SlowCountRepository(tx)
          : new DrizzleEntitlementsRepository(tx),
        outbox: new DrizzleOutboxAppender(tx),
      })),
    });
  }

  async function viewContent(orgUserId: string): Promise<string[]> {
    const { rows } = await pool.query<{ content_id: string }>(
      "select distinct content_id from content_access where org_id = $1 and org_user_id = $2",
      [org, orgUserId],
    );
    return rows.map((row) => row.content_id).sort();
  }

  async function viewHolders(contentId: string): Promise<string[]> {
    const { rows } = await pool.query<{ org_user_id: string }>(
      "select distinct org_user_id from content_access where org_id = $1 and content_id = $2 order by org_user_id",
      [org, contentId],
    );
    return rows.map((row) => row.org_user_id);
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url, max: 6 });
    db = drizzle(pool);
    content = new DrizzleContentRepository(db);
    grants = new DrizzleEntitlementsRepository(db);
    service = serviceOn();
    await addOrg(org);
    for (const orgUserId of Object.values(people)) {
      await addPerson(org, orgUserId);
    }
    items.course = (await content.createCourse(org, { title: "Sourdough" }, genId("course"))).id;
    items.download = (
      await content.createDownload(org, { title: "Starter guide" }, genId("download"))
    ).id;
    items.community = await publishedCommunity(org, "Bakers Circle");
    items.inBundle = await publishedCommunity(org, "Market bakers");
    items.draft = (await content.createCommunity(org, { title: "Draft" }, genId("community"))).id;
    items.bundle = (
      await content.createBundle(org, {
        name: "Membership",
        contentIds: [items.course, items.community, items.inBundle],
      })
    ).id;
    space = (
      await content.createSpace(org, items.community, {
        name: "Starter clinic",
        accessRule: "by_request",
        capacity: 2,
      })
    ).id;
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("opens the items a bundle holds now, as the content_access view does", async () => {
    await grant(org, people.james, { bundleId: items.bundle });
    await grant(org, people.emma, { contentId: items.course });
    const emmaBundle = await grant(org, people.emma, { bundleId: items.bundle });

    await expect(service.hasAccess(org, people.james, items.course)).resolves.toBe(true);
    await expect(service.hasAccess(org, people.james, items.download)).resolves.toBe(false);
    await expect(service.hasAccess(org, people.tom, items.course)).resolves.toBe(false);
    expect((await service.listAccessibleContent(org, people.james)).sort()).toEqual(
      await viewContent(people.james),
    );
    expect((await service.listAccessibleContent(org, people.james)).sort()).toEqual(
      [items.course, items.community, items.inBundle].sort(),
    );
    await expect(service.listAccessibleContent(org, people.james, "course")).resolves.toEqual([
      items.course,
    ]);
    await expect(service.grantedOrgUserIds(org, items.course)).resolves.toEqual(
      await viewHolders(items.course),
    );
    expect(await service.grantedOrgUserIds(org, items.course)).toEqual(
      expect.arrayContaining([people.james, people.emma]),
    );

    await content.addBundleItem(org, items.bundle, items.download);
    await expect(service.hasAccess(org, people.james, items.download)).resolves.toBe(true);
    await content.removeBundleItem(org, items.bundle, items.course);
    await expect(service.hasAccess(org, people.james, items.course)).resolves.toBe(false);
    await expect(service.hasAccess(org, people.emma, items.course)).resolves.toBe(true);
    await expect(service.grantedOrgUserIds(org, items.course)).resolves.toEqual(
      await viewHolders(items.course),
    );

    await grants.revoke(org, emmaBundle.id);
    await expect(service.hasAccess(org, people.emma, items.course)).resolves.toBe(true);
    await expect(service.hasAccess(org, people.emma, items.download)).resolves.toBe(false);
    expect((await service.listAccessibleContent(org, people.emma)).sort()).toEqual(
      await viewContent(people.emma),
    );

    await content.removeBundleItem(org, items.bundle, items.download);
    await content.addBundleItem(org, items.bundle, items.course);
  });

  it("makes a member through a grant to the community or to a bundle holding it, only while it is published", async () => {
    await grant(org, people.sarah, { contentId: items.community });
    await grant(org, people.oliver, { bundleId: items.bundle });
    await grant(org, people.grace, { contentId: items.community }, new Date(Date.now() - 60_000));

    await expect(service.isCommunityMember(items.community, member(people.sarah))).resolves.toBe(
      true,
    );
    await expect(service.isCommunityMember(items.community, member(people.oliver))).resolves.toBe(
      true,
    );
    await expect(service.isCommunityMember(items.community, member(people.grace))).resolves.toBe(
      false,
    );
    await expect(service.isCommunityMember(items.draft, member(people.oliver))).resolves.toBe(
      false,
    );
    expect((await service.communityMemberIds(org, items.community)).sort()).toEqual(
      [people.reader, people.sarah, people.oliver, people.james].sort(),
    );
    expect(
      (
        await service.communityMembersAmong(org, items.community, [
          people.sarah,
          people.oliver,
          people.grace,
          people.tom,
          people.reader,
          genId("orgUser"),
        ])
      ).sort(),
    ).toEqual([people.sarah, people.oliver, people.reader].sort());
    expect((await service.communityIdsOpenedFor(org, people.oliver)).sort()).toEqual(
      [items.community, items.inBundle].sort(),
    );
    expect((await service.communityIdsOpenedFor(org, people.sarah)).sort()).toEqual([
      items.community,
    ]);
    expect((await service.openCommunityIds(member(people.oliver))).sort()).toEqual(
      [items.community, items.inBundle].sort(),
    );
    expect((await service.openCommunityIds(system)).sort()).toEqual(
      [items.community, items.inBundle, items.draft].sort(),
    );
    expect(
      (await service.communitiesOpenedBy(org, { contentId: null, bundleId: items.bundle })).sort(),
    ).toEqual([items.community, items.inBundle].sort());
    await expect(
      service.communitiesOpenedBy(org, { contentId: items.draft, bundleId: null }),
    ).resolves.toEqual([]);

    await content.updateCommunity(org, items.community, { status: "draft" });
    await expect(service.isCommunityMember(items.community, member(people.sarah))).resolves.toBe(
      false,
    );
    await expect(service.communityMemberIds(org, items.community)).resolves.toEqual([
      people.reader,
    ]);
    await expect(service.communityIdsOpenedFor(org, people.oliver)).resolves.toEqual([
      items.inBundle,
    ]);
    await content.updateCommunity(org, items.community, { status: "published" });
  });

  it("lists to a moderator only the communities they are a member of, paged and counted in the database", async () => {
    const communities = new ContentService({
      repo: content,
      uow: new DrizzleUnitOfWork(db, (tx: Tx) => ({
        content: new DrizzleContentRepository(tx),
        outbox: new DrizzleOutboxAppender(tx),
      })),
      libraryAssets: { libraryAssetsFor: async () => [] },
      files: {
        readyFiles: async () => ({}),
        fileLinks: async () => ({}),
        syncPublicImages: async () => {},
      },
      fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
      scheduler: { at: async () => {}, cancel: async () => {} },
      postTopics: () => ({ topicsInUse: async () => [] }),
      memberships: () => service,
    });
    const mia = genId("orgUser");
    const leo = genId("orgUser");
    await addPerson(org, mia);
    await addPerson(org, leo);
    await grant(org, mia, { contentId: items.community });
    await grant(org, mia, { contentId: items.draft });
    await grant(org, mia, { contentId: items.inBundle }, new Date(Date.now() - 60_000));
    await grant(org, leo, { bundleId: items.bundle });

    const page = { page: 1, pageSize: 20, sort: "title" as const };
    const listed = async (actor: ReturnType<typeof actorWith>, query = page) => {
      const result = await communities.listCommunities(query, actor);
      return { ids: result.rows.map((row) => row.id), total: result.total };
    };
    const moderates = (id: string, content: string[]) =>
      actorWith({
        id,
        orgId: org,
        content: Object.fromEntries(content.map((c) => [c, ["communities:moderate" as const]])),
      });
    const orgModerator = (id: string) =>
      actorWith({ id, orgId: org, org: ["communities:moderate"] });

    await expect(listed(moderates(mia, [items.community, items.inBundle]))).resolves.toEqual({
      ids: [items.community],
      total: 1,
    });
    const every = (await content.listCommunities(org, { page: 1, pageSize: 100 })).rows.map(
      (row) => row.id,
    );
    for (const person of [mia, leo, people.tom]) {
      const members = [];
      for (const id of every) {
        if (await service.isCommunityMember(id, member(person))) {
          members.push(id);
        }
      }
      expect((await listed(orgModerator(person), { ...page, pageSize: 100 })).ids.sort()).toEqual(
        members.sort(),
      );
    }
    await expect(listed(orgModerator(leo))).resolves.toEqual({
      ids: [items.community, items.inBundle],
      total: 2,
    });
    await expect(listed(orgModerator(leo), { ...page, page: 2, pageSize: 1 })).resolves.toEqual({
      ids: [items.inBundle],
      total: 2,
    });
    await expect(listed(moderates(leo, [items.inBundle]))).resolves.toEqual({
      ids: [items.inBundle],
      total: 1,
    });
    await expect(listed(orgModerator(people.tom))).resolves.toEqual({ ids: [], total: 0 });
    await expect(
      listed(
        actorWith({
          id: people.tom,
          orgId: org,
          content: {
            [items.draft]: ["communities:read"],
            [items.community]: ["communities:moderate"],
          },
        }),
      ),
    ).resolves.toEqual({ ids: [items.draft], total: 1 });
    const allIds = (
      await listed(actorWith({ id: people.tom, orgId: org, org: ["communities:read"] }), {
        ...page,
        pageSize: 100,
      })
    ).ids;
    expect(allIds.sort()).toEqual([...every].sort());
  });

  it("counts no grant of another organization, even to the same ids", async () => {
    const elsewhere = genId("organization");
    await addOrg(elsewhere);
    await addPerson(elsewhere, people.tom);
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'community')", [
      elsewhere,
      items.community,
    ]);
    await pool.query(
      "insert into communities (org_id, id, title, slug, status) values ($1, $2, 'Bakers Circle', $2, 'published')",
      [elsewhere, items.community],
    );
    await grant(elsewhere, people.tom, { contentId: items.community });
    const otherSpace = await content.createSpace(elsewhere, items.community, {
      name: "Starter clinic",
      accessRule: "by_request",
    });
    await pool.query(
      `insert into space_members (org_id, id, community_id, space_id, org_user_id, status, source)
       values ($1, $2, $3, $4, $5, 'active', 'manual')`,
      [elsewhere, genId("spaceMember"), items.community, otherSpace.id, people.tom],
    );

    await expect(
      grants.accessAmong(org, [items.community], otherSpace.id, [people.tom]),
    ).resolves.toEqual([{ orgUserId: people.tom, granted: false, activeInSpace: false }]);
    await expect(
      grants.accessAmong(elsewhere, [items.community], otherSpace.id, [people.tom]),
    ).resolves.toEqual([{ orgUserId: people.tom, granted: true, activeInSpace: true }]);
    await expect(
      service.communityMembersAmong(org, items.community, [people.tom]),
    ).resolves.toEqual([]);
    await expect(service.isCommunityMember(items.community, member(people.tom))).resolves.toBe(
      false,
    );
  });

  it("refuses a place in a space deleted after it was read, as a space that is not there", async () => {
    const doomed = (
      await content.createSpace(org, items.community, {
        name: "Closing soon",
        accessRule: "by_request",
      })
    ).id;
    const reader = contentReader(content);
    const deleting = serviceOn(false, {
      ...reader,
      getSpace: async (spaceId, actor) => {
        const read = await reader.getSpace(spaceId, actor);
        if (spaceId === doomed) {
          await pool.query("delete from spaces where org_id = $1 and id = $2", [org, doomed]);
        }
        return read;
      },
    });

    const refused = await deleting
      .addSpaceMember(items.community, doomed, people.sarah, system)
      .catch((err: unknown) => err);

    expect(refused).toBeInstanceOf(NotFoundError);
    expect((refused as NotFoundError).message).toBe(new NotFoundError("Space", doomed).message);
    await expect(
      deleting.addSpaceMember(items.community, doomed, people.sarah, system),
    ).rejects.toThrow(new NotFoundError("Space", doomed).message);
    const { rows } = await pool.query(
      "select 1 from space_members where org_id = $1 and space_id = $2",
      [org, doomed],
    );
    expect(rows).toEqual([]);
  });

  it("counts only the places whose holder still holds the community", async () => {
    const insert = (orgUserId: string, status: string) =>
      pool.query(
        `insert into space_members (org_id, id, community_id, space_id, org_user_id, status, source)
         values ($1, $2, $3, $4, $5, $6, 'manual')`,
        [org, genId("spaceMember"), items.community, space, orgUserId, status],
      );
    await insert(people.sarah, "active");
    await insert(people.grace, "active");
    await insert(people.james, "requested");
    await insert(people.oliver, "requested");
    await expect(service.countActiveSpaceMembers(org, space)).resolves.toBe(1);
    await expect(service.canOpenSpace(space, member(people.sarah))).resolves.toBe(true);
    await expect(service.canOpenSpace(space, member(people.grace))).resolves.toBe(false);
    await expect(service.canOpenSpace(space, member(people.oliver))).resolves.toBe(false);
  });

  it("gives the last place in a capped space to one of two concurrent approvals", async () => {
    const slow = serviceOn(true);
    const results = await Promise.allSettled(
      [people.james, people.oliver].map((orgUserId) =>
        slow.approve(items.community, space, orgUserId, system),
      ),
    );
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    const refused = results.find((result) => result.status === "rejected");
    expect(refused?.reason).toBeInstanceOf(ConflictError);
    expect((refused?.reason as ConflictError).message).toBe("This space is full");
    await expect(service.countActiveSpaceMembers(org, space)).resolves.toBe(2);
  });

  describe("expiry notices", () => {
    const other = genId("organization");
    const now = new Date("2001-01-01T00:00:00Z");
    const until = new Date("2001-01-08T00:00:00Z");
    const day = (n: number) => new Date(now.getTime() + n * 86_400_000);
    const ids = { a: "", b: "", draft: "", bundle: "" };
    const holders = {
      bundle: genId("orgUser"),
      direct: genId("orgUser"),
      draft: genId("orgUser"),
      later: genId("orgUser"),
      lifetime: genId("orgUser"),
      expired: genId("orgUser"),
    };
    const grantIds: Record<string, string> = {};

    beforeAll(async () => {
      await addOrg(other);
      for (const orgUserId of Object.values(holders)) {
        await addPerson(other, orgUserId);
      }
      ids.a = await publishedCommunity(other, "Alpha");
      ids.b = await publishedCommunity(other, "Beta");
      ids.draft = (await content.createCommunity(other, { title: "Draft" }, genId("community"))).id;
      ids.bundle = (
        await content.createBundle(other, { name: "All", contentIds: [ids.a, ids.b, ids.draft] })
      ).id;
      grantIds.bundle = (await grant(other, holders.bundle, { bundleId: ids.bundle }, day(3))).id;
      grantIds.direct = (await grant(other, holders.direct, { contentId: ids.a }, day(2))).id;
      grantIds.draft = (await grant(other, holders.draft, { contentId: ids.draft }, day(2))).id;
      grantIds.later = (await grant(other, holders.later, { contentId: ids.a }, day(30))).id;
      grantIds.lifetime = (await grant(other, holders.lifetime, { contentId: ids.a })).id;
      grantIds.expired = (await grant(other, holders.expired, { contentId: ids.b }, day(-1))).id;
    });

    it("lists the grants ending in the window once per published community they open", async () => {
      const communities = await content.listCommunitiesWithBundles([other], {
        status: "published",
      });
      expect(communities.map((community) => community.id).sort()).toEqual([ids.a, ids.b].sort());
      const all = await grants.listGrantsEndingBetween(other, communities, now, until, 100);
      const pairs = all.map((row) => `${row.grant.id}:${row.communityId}`).sort();
      expect(pairs).toEqual(
        [
          `${grantIds.bundle}:${ids.a}`,
          `${grantIds.bundle}:${ids.b}`,
          `${grantIds.direct}:${ids.a}`,
        ].sort(),
      );
      const paged: string[] = [];
      let afterKey: { entitlementId: string; communityId: string } | undefined;
      for (;;) {
        const [row] = await grants.listGrantsEndingBetween(
          other,
          communities,
          now,
          until,
          1,
          afterKey,
        );
        if (!row) {
          break;
        }
        paged.push(`${row.grant.id}:${row.communityId}`);
        afterKey = { entitlementId: row.grant.id, communityId: row.communityId };
      }
      expect(paged).toEqual(all.map((row) => `${row.grant.id}:${row.communityId}`));
    });

    it("finds the org with due notices and notices each grant once per term", async () => {
      await expect(grants.orgIdsWithGrantsEndingBetween(now, until)).resolves.toContain(other);
      const communities = await content.listCommunitiesWithBundles([other], {
        status: "published",
      });
      await expect(grants.orgIdsWithDueNotices(now, until, communities)).resolves.toContain(other);

      await service.expireDueGrants(now);
      const events = async () =>
        (
          await pool.query<{ type: string; entitlement_id: string; community_id: string | null }>(
            `select type, payload->'data'->>'id' as entitlement_id, payload->'data'->>'communityId' as community_id
             from event_outbox where org_id = $1 and type like 'entitlement.%' order by 1, 2, 3`,
            [other],
          )
        ).rows.map((row) => `${row.type}:${row.entitlement_id}:${row.community_id ?? ""}`);
      const first = await events();
      expect(first.sort()).toEqual(
        [
          `entitlement.ending_soon:${grantIds.bundle}:${ids.a}`,
          `entitlement.ending_soon:${grantIds.bundle}:${ids.b}`,
          `entitlement.ending_soon:${grantIds.direct}:${ids.a}`,
          `entitlement.expired:${grantIds.expired}:`,
        ].sort(),
      );

      await service.expireDueGrants(now);
      expect((await events()).sort()).toEqual(first.sort());
      await expect(grants.orgIdsWithDueNotices(now, until, communities)).resolves.not.toContain(
        other,
      );
    });
  });
});
