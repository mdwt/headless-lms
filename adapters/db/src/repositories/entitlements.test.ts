import { describe, it, expect, vi } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { DrizzleEntitlementsRepository } from "./entitlements.js";

function capturingDb(rows: unknown[][] = []) {
  const queries: { text: string; values: unknown[] }[] = [];
  const query = vi.fn(async (q: string | { text: string }, v?: unknown[]) => {
    queries.push({ text: typeof q === "string" ? q : q.text, values: v ?? [] });
    return { rows, rowCount: rows.length, fields: [] };
  });
  return {
    repo: new DrizzleEntitlementsRepository(drizzle({ client: { query } as never })),
    queries,
  };
}

const now = new Date("2026-06-01T00:00:00Z");
const until = new Date("2026-06-08T00:00:00Z");

describe("expiry notices", () => {
  it("selects only due grants with no expiry notice for their current term", async () => {
    const { repo, queries } = capturingDb();
    await repo.listGrantsExpiredBy("org-1", now, 100, "ent_9");
    const { text, values } = queries[0]!;
    expect(text).toMatch(
      /"entitlements"\."id" > \$\d+\) order by "entitlements"\."id" asc limit \$\d+$/,
    );
    expect(values).toEqual(expect.arrayContaining(["ent_9", 100]));
    expect(text).toContain('"entitlements"."expires_at" <= $');
    expect(text).toMatch(/not exists \(\s*select 1 from "entitlement_expiry_notices"/);
    expect(text).toContain(
      '"entitlement_expiry_notices"."expires_at" = "entitlements"."expires_at"',
    );
    expect(values).toContain(now.toISOString());
  });

  it("selects ending grants per community they open, as content gives them, with no notice for that term", async () => {
    const { repo, queries } = capturingDb();
    await repo.listGrantsEndingBetween(
      "org-1",
      [
        { id: "cmy_1", bundleIds: ["bnd_1"] },
        { id: "cmy_2", bundleIds: [] },
      ],
      now,
      until,
      100,
      { entitlementId: "ent_9", communityId: "cmy_2" },
    );
    const { text, values } = queries[0]!;
    expect(text).toMatch(
      /\("entitlements"\."id", opens\.community_id\) > \(\$\d+, \$\d+\)\) order by "entitlements"\."id" asc, opens\.community_id asc limit \$\d+$/,
    );
    expect(values).toEqual(expect.arrayContaining(["ent_9", "cmy_2", 100]));
    expect(text).toMatch(
      /inner join unnest\(\$\d+::text\[\], \$\d+::text\[\]\) as opens\(target_id, community_id\) on opens\.target_id in \("entitlements"\."content_id", "entitlements"\."bundle_id"\)/,
    );
    expect(values).toContainEqual(["cmy_1", "bnd_1", "cmy_2"]);
    expect(values).toContainEqual(["cmy_1", "cmy_1", "cmy_2"]);
    expect(text).toContain('"entitlement_ending_soon_notices"."community_id" = opens.community_id');
    expect(text).toContain(
      '"entitlement_ending_soon_notices"."expires_at" = "entitlements"."expires_at"',
    );
    expect(text).not.toMatch(/communities|bundle_items|content_items/);
  });

  it("asks nothing for ending grants when no community is given", async () => {
    const { repo, queries } = capturingDb();
    await expect(repo.listGrantsEndingBetween("org-1", [], now, until, 100)).resolves.toEqual([]);
    expect(queries).toHaveLength(0);
  });

  it("claims a notice with a plain insert of the term it was listed with", async () => {
    const expiresAt = new Date("2026-05-01T00:00:00Z");
    const won = capturingDb([{ entitlement_id: "ent_1" }] as never);
    await expect(
      won.repo.claimNotice("org-1", { kind: "expired", entitlementId: "ent_1", expiresAt }, now),
    ).resolves.toBe(true);
    expect(won.queries).toHaveLength(1);
    const expired = won.queries[0]!;
    expect(expired.text).toMatch(
      /^insert into "entitlement_expiry_notices" \("org_id", "entitlement_id", "expires_at", "notified_at"\)\s+values \(\$1, \$2, \$3::timestamptz, \$4::timestamptz\)\s+on conflict do nothing\s+returning "entitlement_id"$/,
    );
    expect(expired.text).not.toContain("select");
    expect(expired.text).not.toContain("for share");
    expect(expired.values).toEqual(["org-1", "ent_1", expiresAt.toISOString(), now.toISOString()]);

    const lost = capturingDb([]);
    await expect(
      lost.repo.claimNotice(
        "org-1",
        { kind: "ending_soon", entitlementId: "ent_1", communityId: "cmy_1", expiresAt },
        now,
      ),
    ).resolves.toBe(false);
    expect(lost.queries).toHaveLength(1);
    const ending = lost.queries[0]!;
    expect(ending.text).toMatch(
      /^insert into "entitlement_ending_soon_notices" \("org_id", "entitlement_id", "community_id", "expires_at", "notified_at"\)\s+values \(\$1, \$2, \$3, \$4::timestamptz, \$5::timestamptz\)\s+on conflict do nothing\s+returning "entitlement_id"$/,
    );
    expect(ending.text).not.toContain("join");
    expect(ending.text).not.toContain("for share");
    expect(ending.values).toEqual([
      "org-1",
      "ent_1",
      "cmy_1",
      expiresAt.toISOString(),
      now.toISOString(),
    ]);
  });

  it("lists the orgs with a due notice across every org in one query, per community content gives", async () => {
    const { repo, queries } = capturingDb([["org-2"], ["org-1"]]);
    await expect(
      repo.orgIdsWithDueNotices(now, until, [
        { orgId: "org-1", id: "cmy_1", bundleIds: ["bnd_1"] },
        { orgId: "org-2", id: "cmy_2", bundleIds: [] },
      ]),
    ).resolves.toEqual(["org-1", "org-2"]);
    expect(queries).toHaveLength(1);
    const { text, values } = queries[0]!;
    expect(text).toMatch(/^\(select distinct "org_id" from "entitlements"/);
    expect(text).toContain(") union (select distinct");
    expect(text).toContain("entitlement_expiry_notices");
    expect(text).toContain("entitlement_ending_soon_notices");
    expect(text).toContain("as opens(org_id, target_id, community_id) on opens.org_id = ");
    expect(text).not.toMatch(/"entitlements"\."org_id" = \$/);
    expect(text).not.toMatch(/communities|bundle_items|content_items/);
    expect(values).toContainEqual(["org-1", "org-1", "org-2"]);
    expect(values).toContainEqual(["cmy_1", "bnd_1", "cmy_2"]);
    expect(values).toEqual(expect.arrayContaining([now.toISOString(), until.toISOString()]));
  });

  it("lists only the orgs with an expiry due when no community is given", async () => {
    const { repo, queries } = capturingDb([["org-1"]]);
    await repo.orgIdsWithDueNotices(now, until, []);
    expect(queries[0]!.text).not.toContain("union");
    expect(queries[0]!.text).not.toContain("entitlement_ending_soon_notices");
  });

  it("lists the orgs with a grant active now that ends in the window", async () => {
    const { repo, queries } = capturingDb([["org-1"]]);
    await expect(repo.orgIdsWithGrantsEndingBetween(now, until)).resolves.toEqual(["org-1"]);
    const { text, values } = queries[0]!;
    expect(text).toMatch(/^select distinct "org_id" from "entitlements"/);
    expect(values).toEqual([now.toISOString(), until.toISOString()]);
  });
});

describe("community access", () => {
  it("lists the targets of a person's active grants from entitlements only", async () => {
    const { repo, queries } = capturingDb([
      ["crs_1", null],
      [null, "bnd_1"],
    ]);
    await expect(repo.listGrantTargets("org-1", "ou_1")).resolves.toEqual([
      { contentId: "crs_1", bundleId: null },
      { contentId: null, bundleId: "bnd_1" },
    ]);
    const { text, values } = queries[0]!;
    expect(text).toMatch(/^select "content_id", "bundle_id" from "entitlements"/);
    expect(text).toContain('"entitlements"."status" = \'active\'');
    expect(values).toEqual(["org-1", "ou_1"]);
  });

  it("counts toward capacity only active rows whose holder still holds a target that opens the community", async () => {
    const { repo, queries } = capturingDb([[0]]);
    await repo.countActiveSpaceMembers("org-1", "spc_1", ["cmy_1", "bnd_1"], ["ou_mod"]);
    const { text, values } = queries[0]!;
    expect(text).toContain('e.org_user_id = "space_members"."org_user_id"');
    expect(text).toMatch(
      /e\.content_id = any\(\$\d+::text\[\]\) or e\.bundle_id = any\(\$\d+::text\[\]\)/,
    );
    expect(text).toMatch(/not "space_members"\."org_user_id" in \(\$\d+\)/);
    expect(values).toContain("ou_mod");
    expect(values).toContainEqual(["cmy_1", "bnd_1"]);
  });

  it("answers the grant and space row for many people in one query, in the order asked", async () => {
    const { repo, queries } = capturingDb([
      { org_user_id: "ou_1", granted: true, active_in_space: false },
    ] as never);
    await expect(
      repo.accessAmong("org-1", ["cmy_1", "bnd_1"], "spc_1", ["ou_1", "ou_1"]),
    ).resolves.toEqual([{ orgUserId: "ou_1", granted: true, activeInSpace: false }]);
    expect(queries).toHaveLength(1);
    const { text, values } = queries[0]!;
    expect(text).not.toContain("org_users");
    expect(text).toContain("unnest($");
    expect(text).toContain("with ordinality as asked(org_user_id, position)");
    expect(text).toContain("sm.org_user_id = asked.org_user_id");
    expect(text).toMatch(/order by asked\.position$/);
    expect(values).toContainEqual(["ou_1"]);
    expect(values).toContainEqual(["cmy_1", "bnd_1"]);
  });

  it("asks nothing for an empty list of people", async () => {
    const { repo, queries } = capturingDb([]);
    await expect(repo.accessAmong("org-1", ["cmy_1"], null, [])).resolves.toEqual([]);
    expect(queries).toHaveLength(0);
  });

  it("takes the holders of communities:read as members beside the grant holders, in id order", async () => {
    const { repo, queries } = capturingDb([
      { org_user_id: "ou_a" },
      { org_user_id: "ou_reader" },
    ] as never);
    await expect(repo.communityMemberIds("org-1", ["cmy_1"], ["ou_reader"])).resolves.toEqual([
      "ou_a",
      "ou_reader",
    ]);
    const { text, values } = queries[0]!;
    expect(text).toMatch(/select unnest\(\$\d+::text\[\]\) as org_user_id\s+union/);
    expect(text).toMatch(/order by org_user_id$/);
    expect(text).not.toContain("org_users");
    expect(values).toContainEqual(["ou_reader"]);
    expect(values).toContainEqual(["cmy_1"]);
  });

  it("answers whether a person holds an active grant", async () => {
    const { repo, queries } = capturingDb([[true]]);
    await repo.holdsAnyGrant("org-1", "ou_1");
    expect(queries[0]!.text).toContain('"entitlements"."status" = \'active\'');
    expect(queries[0]!.values).toEqual(expect.arrayContaining(["org-1", "ou_1"]));
  });
});

describe("tables read", () => {
  const notEntitlements =
    /\b(communities|content_items|bundle_items|bundles|courses|downloads|events|spaces|org_users|users|user_profiles|ba_user|content_access)\b/;

  it("reads only entitlements, space members and the notice ledgers in every statement", async () => {
    const { repo, queries } = capturingDb([]);
    const targets = ["cmy_1", "bnd_1"];
    const communities = [{ orgId: "org-1", id: "cmy_1", bundleIds: ["bnd_1"] }];
    await repo
      .insert("org-1", { orgUserId: "ou_1", contentId: "cmy_1", expiresAt: null, source: "manual" })
      .catch(() => undefined);
    await repo.lockGrant("org-1", { orgUserId: "ou_1", bundleId: "bnd_1" });
    await repo.revoke("org-1", "ent_1");
    await repo.listGrantTargets("org-1", "ou_1");
    await repo.holdsAnyGrant("org-1", "ou_1");
    await repo.accessAmong("org-1", targets, "spc_1", ["ou_1"]);
    await repo.accessAmong("org-1", targets, null, ["ou_1"]);
    await repo.findSpaceMember("org-1", "spc_1", "ou_1");
    await repo.listSpaceMembersFor("org-1", "ou_1", "cmy_1");
    await repo.lockSpaceMember("org-1", "spc_1", "ou_1");
    await repo
      .insertSpaceMember("org-1", {
        communityId: "cmy_1",
        spaceId: "spc_1",
        orgUserId: "ou_1",
        status: "requested",
        source: "request",
      })
      .catch(() => undefined);
    await repo.updateSpaceMemberStatus("org-1", "spm_1", "active");
    await repo.deleteSpaceMember("org-1", "spm_1");
    await repo.countActiveSpaceMembers("org-1", "spc_1", targets, ["ou_2"]);
    await repo.activeSpaceIds("org-1", "ou_1", "cmy_1");
    await repo.listGrantsExpiredBy("org-1", now, 100);
    await repo.listGrantsEndingBetween("org-1", communities, now, until, 100);
    await repo.orgIdsWithGrantsEndingBetween(now, until);
    await repo.orgIdsWithDueNotices(now, until, communities);
    await repo.claimNotice(
      "org-1",
      { kind: "ending_soon", entitlementId: "ent_1", communityId: "cmy_1", expiresAt: until },
      now,
    );
    await repo.communityMemberIds("org-1", targets, ["ou_2"]);
    await repo.grantedOrgUserIds("org-1", targets);
    await repo.lockCapacity("org-1", "spc_1");
    expect(queries.length).toBeGreaterThanOrEqual(23);
    for (const { text } of queries) {
      expect(text).not.toMatch(notEntitlements);
    }
  });
});

describe("transitions", () => {
  it("locks a space member row for update", async () => {
    const { repo, queries } = capturingDb([]);
    await repo.lockSpaceMember("org-1", "spc_1", "ou_1");
    expect(queries[0]!.text).toMatch(/for update/);
  });

  it("upserts a grant and locks an existing one for update", async () => {
    const { repo, queries } = capturingDb([]);
    await repo
      .insert("org-1", { orgUserId: "ou_1", contentId: "cmy_1", expiresAt: null, source: "manual" })
      .catch(() => undefined);
    expect(queries[0]!.text).toMatch(
      /on conflict \("org_id","org_user_id","content_id"\) do update/,
    );
    await repo.lockGrant("org-1", { orgUserId: "ou_1", contentId: "cmy_1" });
    expect(queries[1]!.text).toMatch(/for update/);
  });
});

describe("grants to an event", () => {
  const grant = { orgUserId: "ou_1", contentId: "evn_1", expiresAt: null };
  const row = {
    orgId: "org-1",
    id: "ent_1",
    orgUserId: "ou_1",
    bundleId: null,
    contentId: "evn_1",
    status: "active",
    source: "self",
    grantedAt: new Date(),
    expiresAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it("writes the source it is given", async () => {
    const { repo, queries } = capturingDb([Object.values(row)]);
    await repo.insert("org-1", { ...grant, source: "self" });
    await repo.insert("org-1", { ...grant, source: "automation" });
    expect(queries[0]!.values).toContain("self");
    expect(queries[0]!.values).not.toContain("manual");
    expect(queries[1]!.values).toContain("automation");
  });

  it("takes a transaction lock keyed on the content id", async () => {
    const { repo, queries } = capturingDb();
    await repo.lockCapacity("org-1", "evn_1");
    expect(queries[0]!.text).toMatch(/pg_advisory_xact_lock\(hashtext\(\$1\)\)/);
    expect(queries[0]!.values).toEqual(["entitlements:org-1:evn_1"]);
  });

  it("lists grants in one statement that joins the holder and the product and counts the matches", async () => {
    const { repo, queries } = capturingDb();
    const scope = { org: false, content: ["evn_1"] };
    await repo.list("org-1", {
      page: 2,
      pageSize: 20,
      search: "ada",
      type: "event",
      sort: "title",
      people: true,
      readable: { course: scope, download: scope, community: scope, event: scope, bundle: false },
    });
    expect(queries).toHaveLength(1);
    const [{ text, values }] = queries as [{ text: string; values: unknown[] }];
    expect(text).toMatch(/count\(\*\)::int as total from listed/);
    expect(text).toMatch(/join "users" person_user/);
    expect(text).toMatch(/left join content_items ci/);
    expect(text).toMatch(/left join bundles b/);
    expect(text).toMatch(/limit \$\d+ offset \$\d+/);
    expect(values).toContain("%ada%");
    expect(values).toContainEqual(["evn_1"]);
  });
});

describe("people lists", () => {
  const none = { org: [], item: [] };

  it("reads each list in one statement", async () => {
    const { repo, queries } = capturingDb();
    await repo.courseLearners("org-1", "crs_1", { page: 1, pageSize: 20, search: "ada" });
    await repo.eventAttendees("org-1", "evn_1", {
      page: 1,
      pageSize: 20,
      search: "ada",
      searchBy: "shownName",
      sort: { field: "shownName", direction: "asc" },
    });
    await repo.listSpaceMembers("org-1", "spc_1", {
      page: 1,
      pageSize: 20,
      communityId: "cmy_1",
      openers: { readers: none, moderators: none },
      search: "ada",
      searchBy: "names",
      sort: { field: "name", direction: "desc" },
    });
    expect(queries).toHaveLength(3);
    for (const { text } of queries) {
      expect(text).toMatch(/^\s*with /);
      expect(text).toMatch(/from \(select count\(\*\)::int as total from listed\) counted/);
    }
  });
});

describe("holders", () => {
  it("lists the people whose active grants are to one of the targets", async () => {
    const { repo, queries } = capturingDb([["ou_1"], ["ou_2"]]);
    await expect(repo.grantedOrgUserIds("org-1", ["crs_1", "bnd_1"])).resolves.toEqual([
      "ou_1",
      "ou_2",
    ]);
    const { text, values } = queries[0]!;
    expect(text).toMatch(/^select distinct "org_user_id" from "entitlements"/);
    expect(text).toMatch(/order by "entitlements"\."org_user_id" asc$/);
    expect(values).toEqual(["org-1", ["crs_1", "bnd_1"], ["crs_1", "bnd_1"]]);
  });
});
