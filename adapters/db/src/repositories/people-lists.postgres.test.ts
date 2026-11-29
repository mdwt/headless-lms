import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import type { OrgUserProfile } from "@headless-lms/core/types";
import type { OrganizationServiceImpl } from "@headless-lms/core/organizations";
import type { Actor } from "@headless-lms/core/shared/actor";
import { runMigrations } from "../migrate.js";
import { DrizzleAdminRepository } from "./admin.js";
import { DrizzleEntitlementsRepository } from "./entitlements.js";
import { DrizzleOrganizationsRepository } from "./organizations.js";
import { organizationsOn } from "./testing.js";

const url = process.env.TEST_DATABASE_URL;
const none = { org: [], item: [] };
const everything = { org: true, content: [] };

describe.skipIf(!url)("people lists search, sort and page in one statement on Postgres", () => {
  let pool: pg.Pool;
  let reports: DrizzleAdminRepository;
  let grants: DrizzleEntitlementsRepository;
  let orgs: DrizzleOrganizationsRepository;
  let organizations: OrganizationServiceImpl;
  let system: Actor;
  const statements: string[] = [];
  const run = genId("user").slice(-8).toLowerCase();
  const org = genId("organization");
  const course = genId("course");
  const event = genId("event");
  const community = genId("community");
  const space = genId("space");
  const id = (n: number) => `ou_${run}_${n}`;
  const people = {
    ada: id(1),
    adaToo: id(2),
    bob: id(3),
    carl: id(4),
    nameless: id(5),
    ivy: id(6),
  };
  const emailOf = (name: string) => `${name}.${run}@example.com`;
  const named = [people.ada, people.adaToo, people.bob, people.carl];
  const ascending = [...named, people.nameless, people.ivy];
  const descending = [
    people.carl,
    people.bob,
    people.adaToo,
    people.ada,
    people.nameless,
    people.ivy,
  ];

  async function person(
    orgUserId: string,
    name: string,
    first: string | null,
    last: string | null,
    status: "active" | "invited" = "active",
  ): Promise<void> {
    const userId = genId("user");
    await pool.query(
      "insert into users (id, external_id, email, first_name, last_name) values ($1, $2, $3, $4, $5)",
      [userId, `ba_${userId}`, emailOf(name), first, last],
    );
    await pool.query(
      "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, $4)",
      [org, orgUserId, userId, status],
    );
  }

  async function grant(orgUserId: string, contentId: string, grantedAt: string): Promise<void> {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, status, source, granted_at)
       values ($1, $2, $3, $4, 'active', 'manual', $5)`,
      [org, `ent_${orgUserId}_${contentId}`, orgUserId, contentId, grantedAt],
    );
  }

  const ids = (page: { rows: { id: string }[] }) => page.rows.map((row) => row.id);
  const profiles = <T extends { profile: OrgUserProfile }>(page: { rows: T[] }) =>
    page.rows.map((row) => row.profile.id);

  async function once<T>(read: () => Promise<T>): Promise<{ result: T; count: number }> {
    statements.length = 0;
    const result = await read();
    return { result, count: statements.length };
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    const counted = Object.assign(Object.create(pool) as pg.Pool, {
      query: (...args: unknown[]) => {
        const [first] = args as [string | { text: string }];
        statements.push(typeof first === "string" ? first : first.text);
        return (pool.query as (...a: unknown[]) => unknown)(...args);
      },
    });
    const db = drizzle(counted);
    reports = new DrizzleAdminRepository(db);
    grants = new DrizzleEntitlementsRepository(db);
    orgs = new DrizzleOrganizationsRepository(db);
    organizations = organizationsOn(db);
    system = organizations.systemActor(org);
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Clay Club', $1, $2)",
      [org, owner],
    );
    await person(people.ada, "ada", "Ada", "Lovelace");
    await person(people.adaToo, "ada.too", "Ada", "Lovelace");
    await person(people.bob, "bob", "Bob", "O_Neil");
    await person(people.carl, "carl", "Carl", "Oxneil");
    await person(people.nameless, "nameless", null, null);
    await person(people.ivy, "ivy", "Ivy", "Moore", "invited");
    await pool.query(
      "insert into invites (org_id, id, email, role, status, invited_by) values ($1, $2, $3, 'member', 'pending', $4)",
      [org, genId("invite"), emailOf("ivy").toUpperCase(), owner],
    );
    await pool.query(
      "insert into content_items (org_id, id, type) values ($1, $2, 'course'), ($1, $3, 'event'), ($1, $4, 'community')",
      [org, course, event, community],
    );
    await pool.query(
      "insert into courses (org_id, id, title, slug) values ($1, $2, 'Wheel Throwing', $2)",
      [org, course],
    );
    await pool.query(
      `insert into events (org_id, id, title, starts_at, ends_at, time_zone, status)
       values ($1, $2, 'Open Studio', now() + interval '1 day', now() + interval '2 days', 'UTC', 'published')`,
      [org, event],
    );
    await pool.query(
      "insert into communities (org_id, id, title, slug, status) values ($1, $2, 'Potters', $2, 'published')",
      [org, community],
    );
    await pool.query(
      "insert into spaces (org_id, id, community_id, name, seq, access_rule) values ($1, $2, $3, 'Kiln room', 1, 'by_request')",
      [org, space, community],
    );
    const everyone = Object.values(people);
    for (const [index, orgUserId] of everyone.entries()) {
      const at = `2026-05-0${index + 1}T09:00:00Z`;
      await grant(orgUserId, course, at);
      await grant(orgUserId, event, at);
      await grant(orgUserId, community, at);
      await pool.query(
        `insert into space_members (org_id, id, community_id, space_id, org_user_id, status, source, created_at)
         values ($1, $2, $3, $4, $5, 'active', 'request', $6)`,
        [org, `sm_${run}_${index}`, community, space, orgUserId, at],
      );
      await pool.query(
        `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
         values ($1, $2, $3, 'instructor', $4, 'course', 'system')`,
        [org, genId("roleAssignment"), orgUserId, course],
      );
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  const PAGE = { page: 1, pageSize: 20 };

  const lists = {
    learners: async (search?: string, direction: "asc" | "desc" = "asc", page = PAGE) =>
      ids(
        (await reports.courseLearners(org, course, {
          ...page,
          search,
          sort: direction === "desc" ? "-name" : "name",
        }))!,
      ),
    attendees: async (search?: string, direction: "asc" | "desc" = "asc", page = PAGE) =>
      (await grants.eventAttendees(org, event, {
        ...page,
        search,
        searchBy: "admin",
        sort: { field: "name", direction },
      }))!.rows.map((row) => row.orgUserId),
    grants: async (search?: string, direction: "asc" | "desc" = "asc", page = PAGE) =>
      profiles(
        await grants.list(org, {
          ...page,
          search,
          contentId: course,
          sort: direction === "desc" ? "-name" : "name",
          people: true,
          readable: {
            course: everything,
            download: everything,
            community: everything,
            event: everything,
            bundle: true,
          },
        }),
      ),
    spaceMembers: async (search?: string, direction: "asc" | "desc" = "asc", page = PAGE) =>
      profiles(
        await grants.listSpaceMembers(org, space, {
          ...page,
          communityId: community,
          openers: { readers: none, moderators: none },
          search,
          searchBy: "admin",
          sort: { field: "name", direction },
        }),
      ),
    students: async (search?: string, direction: "asc" | "desc" = "asc", page = PAGE) =>
      ids(
        (await orgs.studentPage(org, {
          ...page,
          search,
          sort: direction === "desc" ? "-name" : "name",
          students: true,
          memberRoleKey: "member",
        }))!,
      ),
    team: async (search?: string, direction: "asc" | "desc" = "asc", page = PAGE) =>
      profiles(
        await orgs.teamPage(org, {
          ...page,
          search,
          sort: { field: "name", direction },
          memberRoleKey: "member",
          roleNames: [],
        }),
      ),
    holders: async (search?: string, direction: "asc" | "desc" = "asc", page = PAGE) =>
      profiles(
        await orgs.holderPage(org, course, {
          ...page,
          search,
          sort: { field: "name", direction },
          roleNames: [],
          readers: none,
        }),
      ),
    communityMembers: async (search?: string, direction: "asc" | "desc" = "asc", page = PAGE) =>
      profiles(
        (await orgs.communityMemberPage(org, community, {
          ...page,
          search,
          sort: direction === "desc" ? "-name" : "name",
          openers: { readers: none, moderators: none },
        })) as { rows: { profile: OrgUserProfile }[] },
      ),
  };

  for (const [name, list] of Object.entries(lists)) {
    describe(name, () => {
      it("searches first name, last name, full name and email, case-insensitive", async () => {
        await expect(list("ada")).resolves.toEqual([people.ada, people.adaToo]);
        await expect(list("LOVELACE")).resolves.toEqual([people.ada, people.adaToo]);
        await expect(list("ada lovelace")).resolves.toEqual([people.ada, people.adaToo]);
        await expect(list(emailOf("carl").toUpperCase())).resolves.toEqual([people.carl]);
        await expect(list(`nameless.${run}`)).resolves.toEqual([people.nameless]);
      });

      it("matches % and _ literally", async () => {
        await expect(list("o_n")).resolves.toEqual([people.bob]);
        await expect(list("%")).resolves.toEqual([]);
      });

      it("finds an invited person by the invite email only, never by their name", async () => {
        await expect(list("ivy")).resolves.toEqual([people.ivy]);
        await expect(list("moore")).resolves.toEqual([]);
      });

      it("sorts by name both ways, ties on id in the sort direction, no name and invited last", async () => {
        await expect(list(undefined, "asc")).resolves.toEqual(ascending);
        await expect(list(undefined, "desc")).resolves.toEqual(descending);
      });

      it("pages the same order one row at a time, with the total past the end", async () => {
        const single: string[] = [];
        for (let page = 1; page <= ascending.length; page++) {
          single.push(...(await list(undefined, "asc", { page, pageSize: 1 })));
        }
        expect(single).toEqual(ascending);
        await expect(list(undefined, "asc", { page: 99, pageSize: 2 })).resolves.toEqual([]);
      });

      it("reads a page in one statement", async () => {
        const { count } = await once(() => list("a", "desc", { page: 2, pageSize: 2 }));
        expect(count).toBe(1);
      });
    });
  }

  it("gives the total of every list, also on a page past the end", async () => {
    const past = { page: 99, pageSize: 2 };
    const totals = await Promise.all([
      reports.courseLearners(org, course, { ...past, search: "ada" }),
      grants.eventAttendees(org, event, {
        ...past,
        search: "ada",
        searchBy: "admin",
        sort: { field: "name", direction: "asc" },
      }),
      grants.listSpaceMembers(org, space, {
        ...past,
        communityId: community,
        openers: { readers: none, moderators: none },
        search: "ada",
        searchBy: "admin",
        sort: { field: "name", direction: "asc" },
      }),
      orgs.studentPage(org, { ...past, search: "ada", students: true, memberRoleKey: "member" }),
      orgs.teamPage(org, {
        ...past,
        search: "ada",
        sort: { field: "name", direction: "asc" },
        memberRoleKey: "member",
        roleNames: [],
      }),
    ]);
    expect(totals.map((page) => [page!.rows.length, page!.total])).toEqual([
      [0, 2],
      [0, 2],
      [0, 2],
      [0, 2],
      [0, 2],
    ]);
  });

  it("shows an invited person with no profile and the email the organization entered", async () => {
    const page = (await grants.eventAttendees(org, event, {
      ...PAGE,
      search: "ivy",
      searchBy: "admin",
      sort: { field: "grantedAt", direction: "asc" },
    }))!;
    expect(page.rows[0]?.profile).toEqual({
      id: people.ivy,
      status: "invited",
      firstName: null,
      lastName: null,
      email: emailOf("ivy").toUpperCase(),
      image: null,
      displayName: null,
      headline: null,
      bio: null,
      imageAssetOrgId: null,
      imageAssetId: null,
    });
  });

  it("searches a member's lists on names only, never on an email", async () => {
    const spaceNames = await grants.listSpaceMembers(org, space, {
      ...PAGE,
      communityId: community,
      openers: { readers: none, moderators: none },
      search: "lovelace",
      searchBy: "names",
      sort: { field: "createdAt", direction: "asc" },
    });
    expect(profiles(spaceNames)).toEqual([people.ada, people.adaToo]);
    for (const search of ["ada lovelace", emailOf("carl"), "ivy"]) {
      const page = await grants.listSpaceMembers(org, space, {
        ...PAGE,
        communityId: community,
        openers: { readers: none, moderators: none },
        search,
        searchBy: "names",
        sort: { field: "createdAt", direction: "asc" },
      });
      expect(page.total, search).toBe(0);
    }
    const shown = await grants.eventAttendees(org, event, {
      ...PAGE,
      search: "ada lovelace",
      searchBy: "shownName",
      sort: { field: "shownName", direction: "desc" },
    });
    expect(shown!.rows.map((row) => row.orgUserId)).toEqual([people.adaToo, people.ada]);
    for (const search of [emailOf("carl"), "ivy"]) {
      const page = await grants.eventAttendees(org, event, {
        ...PAGE,
        search,
        searchBy: "shownName",
        sort: { field: "shownName", direction: "asc" },
      });
      expect(page!.total, search).toBe(0);
    }
  });

  it("lists the community directory by the name shown, with the role keys that read the community", async () => {
    await pool.query(
      `insert into role_assignments (org_id, id, org_user_id, role_key, assigned_by)
       values ($1, $2, $3, 'admin', 'system')`,
      [org, genId("roleAssignment"), people.carl],
    );
    await pool.query(
      "delete from entitlements where org_id = $1 and org_user_id = $2 and content_id = $3",
      [org, people.carl, community],
    );
    try {
      const without = await orgs.directoryPage(org, community, { ...PAGE, readers: none });
      expect(profiles(without!)).toEqual([
        people.ada,
        people.adaToo,
        people.bob,
        people.nameless,
        people.ivy,
      ]);
      const page = await orgs.directoryPage(org, community, {
        ...PAGE,
        search: "neil",
        sort: "-name",
        readers: { org: ["admin"], item: [] },
      });
      expect(profiles(page!)).toEqual([people.carl, people.bob]);
      const { result, count } = await once(() =>
        organizations.listCommunityDirectory(community, { ...PAGE, search: "neil" }, system),
      );
      expect(result.rows.map((row) => [row.orgUserId, row.displayName, row.team])).toEqual([
        [people.bob, "Bob O_Neil", false],
        [people.carl, "Carl Oxneil", true],
      ]);
      expect(count).toBe(2);
    } finally {
      await pool.query(
        "delete from role_assignments where org_id = $1 and org_user_id = $2 and content_id is null",
        [org, people.carl],
      );
      await grant(people.carl, community, "2026-05-04T09:00:00Z");
    }
  });

  it("reads each organization list with one list statement and, where roles decide, one read of the organization's roles", async () => {
    const reads: [() => Promise<unknown>, number][] = [
      [() => organizations.listStudents({ ...PAGE, search: "ada" }, system), 1],
      [() => organizations.getStudent(people.ada, system), 1],
      [() => organizations.listTeam({ ...PAGE, search: "ada", sort: "role" }, system), 2],
      [() => organizations.listAssignmentsOn(course, { ...PAGE, search: "ada" }, system), 2],
      [() => organizations.listCommunityMembers(community, { ...PAGE, search: "ada" }, system), 2],
    ];
    for (const [read, expected] of reads) {
      const { count } = await once(read);
      expect(count).toBe(expected);
    }
  });
});
