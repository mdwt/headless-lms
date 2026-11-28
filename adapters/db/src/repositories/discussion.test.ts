import { describe, it, expect } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { DrizzleDiscussionRepository } from "./discussion.js";

function capture(rows: unknown[][] = []) {
  const statements: { text: string; params: unknown[] }[] = [];
  const client = {
    async query(config: string | { text: string }, params: unknown[] = []) {
      statements.push({ text: typeof config === "string" ? config : config.text, params });
      return { rows, rowCount: rows.length };
    },
  };
  return {
    statements,
    repo: new DrizzleDiscussionRepository(drizzle({ client: client as never })),
  };
}

describe("DrizzleDiscussionRepository.publishedCommentCounts", () => {
  it("counts published comments per post for the whole page in one query", async () => {
    const { repo, statements } = capture([
      ["pst_1", 3],
      ["pst_3", 1],
    ]);
    await expect(repo.publishedCommentCounts("org1", ["pst_1", "pst_2", "pst_3"])).resolves.toEqual(
      { pst_1: 3, pst_3: 1 },
    );
    expect(statements).toHaveLength(1);
    expect(statements[0]?.text).toMatch(
      /^select "post_id", cast\(count\(\*\) as int\) from "comments" where \("comments"\."org_id" = \$\d+ and "comments"\."post_id" in \(\$\d+, \$\d+, \$\d+\) and "comments"\."status" = \$\d+\) group by "comments"\."post_id"$/,
    );
    expect(statements[0]?.params).toEqual(["org1", "pst_1", "pst_2", "pst_3", "published"]);
  });

  it("skips the query for an empty page", async () => {
    const { repo, statements } = capture();
    await expect(repo.publishedCommentCounts("org1", [])).resolves.toEqual({});
    expect(statements).toHaveLength(0);
  });
});

describe("DrizzleDiscussionRepository.listThreadsByPost", () => {
  it("pages top-level comments the viewer can see and counts them", async () => {
    const { repo, statements } = capture();
    await expect(
      repo.listCommentThreadsByPost("org1", "pst_1", {
        page: 2,
        pageSize: 10,
        viewerId: "ou_1",
        seesHeld: false,
      }),
    ).resolves.toEqual({ rows: [], total: 0, page: 2, pageSize: 10 });
    expect(statements).toHaveLength(2);
    const [roots, count] = statements;
    expect(roots?.text).toContain('"comments"."parent_id" is null');
    expect(roots?.text).toContain('rep.parent_id = "comments"."id"');
    expect(roots?.text).toContain("(rep.status = 'published' or rep.org_user_id = $");
    expect(roots?.text).toMatch(
      /order by "comments"\."created_at" asc, "comments"\."id" asc limit \$\d+ offset \$\d+$/,
    );
    expect(roots?.params).toEqual(expect.arrayContaining(["ou_1", 10, 10]));
    expect(count?.text).toMatch(/^select cast\(count\(\*\) as int\) from "comments"/);
  });

  it("shows held comments to a moderator without a viewer filter", async () => {
    const { repo, statements } = capture();
    await repo.listCommentThreadsByPost("org1", "pst_1", {
      page: 1,
      pageSize: 10,
      viewerId: "ou_mod",
      seesHeld: true,
    });
    expect(statements[0]?.text).not.toContain("rep.org_user_id");
    expect(statements[0]?.params).not.toContain("ou_mod");
  });
});

describe("DrizzleDiscussionRepository.commenterIds", () => {
  it("lists the authors of published comments on a post", async () => {
    const { repo, statements } = capture([["ou_emma"], ["ou_sarah"]]);
    await expect(repo.commenterIds("org1", { postId: "pst_1" })).resolves.toEqual([
      "ou_emma",
      "ou_sarah",
    ]);
    expect(statements[0]?.text).toMatch(/^select distinct "org_user_id" from "comments"/);
    expect(statements[0]?.text).toContain('"comments"."post_id" = $');
    expect(statements[0]?.params).toEqual(["org1", "pst_1", "published"]);
  });

  it("lists the authors of published comments on a course activity", async () => {
    const { repo, statements } = capture();
    await repo.commenterIds("org1", { activityId: "act_1" });
    expect(statements[0]?.text).toContain('"comments"."activity_id" = $');
    expect(statements[0]?.params).toEqual(["org1", "act_1", "published"]);
  });
});

describe("DrizzleDiscussionRepository.listComments", () => {
  const query = { page: 1, pageSize: 20 };

  it("limits the rows to the activities passed in and reads no content table", async () => {
    const { repo, statements } = capture();
    await repo.listComments("org1", query, { act_1: "Welcome", act_2: "Shaping" });
    expect(statements[0]?.text).toContain("jsonb_to_recordset(");
    expect(statements[0]?.text).toContain('scope.activity_id = "comments"."activity_id"');
    expect(statements[0]?.text).not.toContain('"activities"');
    expect(statements[0]?.params).toContain(
      JSON.stringify([
        { activity_id: "act_1", title: "Welcome" },
        { activity_id: "act_2", title: "Shaping" },
      ]),
    );
  });

  it("sorts by the activity titles passed in", async () => {
    const { repo, statements } = capture();
    await repo.listComments("org1", { ...query, sort: "-activityTitle" }, { act_1: "Welcome" });
    expect(statements[0]?.text).toContain('order by scope.title desc, "comments"."id" desc');
  });

  it("reads nothing when no activity is in scope", async () => {
    const { repo, statements } = capture();
    await expect(repo.listComments("org1", query, {})).resolves.toEqual({
      rows: [],
      total: 0,
      page: 1,
      pageSize: 20,
    });
    expect(statements).toEqual([]);
  });
});
