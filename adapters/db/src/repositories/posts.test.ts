import { describe, it, expect } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { DrizzleDiscussionRepository } from "./discussion.js";

function capture(countRows: unknown[][] = [[0]]) {
  const statements: { text: string; params: unknown[] }[] = [];
  const client = {
    async query(config: string | { text: string }, params: unknown[] = []) {
      const text = typeof config === "string" ? config : config.text;
      statements.push({ text, params });
      return text.includes("count(*)")
        ? { rows: countRows, rowCount: countRows.length }
        : { rows: [], rowCount: 0 };
    },
  };
  return {
    statements,
    repo: new DrizzleDiscussionRepository(drizzle({ client: client as never })),
  };
}

describe("DrizzleDiscussionRepository.updateIf", () => {
  it("updates only a post still in the guarded state, and returns null when none matched", async () => {
    const { repo, statements } = capture();
    const now = new Date("2026-10-21T09:00:00.000Z");
    await expect(
      repo.updatePostIf(
        "org1",
        "pst_1",
        { status: "scheduled", dueBy: now },
        { status: "published" },
      ),
    ).resolves.toBeNull();
    expect(statements[0]?.text).toMatch(
      /^update "posts" set .* where \("posts"\."org_id" = \$\d+ and "posts"\."id" = \$\d+ and "posts"\."status" = \$\d+ and "posts"\."scheduled_at" <= \$\d+\) returning /,
    );
    expect(statements[0]?.params).toEqual(
      expect.arrayContaining(["published", "org1", "pst_1", "scheduled", now.toISOString()]),
    );
  });

  it("matches the exact scheduled time when the guard names one", async () => {
    const { repo, statements } = capture();
    const at = new Date("2026-10-22T09:00:00.000Z");
    await repo.updatePostIf(
      "org1",
      "pst_1",
      { status: "scheduled", scheduledAt: at },
      { status: "draft" },
    );
    expect(statements[0]?.text).toMatch(
      /"posts"\."status" = \$\d+ and "posts"\."scheduled_at" = \$\d+\)/,
    );
    expect(statements[0]?.params).toEqual(expect.arrayContaining([at.toISOString()]));
  });
});

describe("DrizzleDiscussionRepository.updatePostIf flags", () => {
  it("matches the pin, comment and reaction settings the guard names, null included", async () => {
    const statements: { text: string; params: unknown[] }[] = [];
    const client = {
      async query(config: string | { text: string }, params: unknown[] = []) {
        statements.push({ text: typeof config === "string" ? config : config.text, params });
        return { rows: [], rowCount: 0 };
      },
    };
    const repo = new DrizzleDiscussionRepository(drizzle({ client: client as never }));
    await expect(
      repo.updatePostIf(
        "org1",
        "pst_1",
        { status: "published", pinned: false, commentsClosed: null, reactionsEnabled: true },
        { pinned: true },
      ),
    ).resolves.toBeNull();
    expect(statements[0]?.text).toMatch(
      /"posts"\."status" = \$\d+ and "posts"\."pinned" = \$\d+ and "posts"\."comments_closed" is null and "posts"\."reactions_enabled" = \$\d+\)/,
    );
  });
});

describe("DrizzleDiscussionRepository.publishedBetween", () => {
  it("lists the community's posts published after from and up to to, with their comment counts", async () => {
    const statements: { text: string; params: unknown[] }[] = [];
    const client = {
      async query(config: string | { text: string }, params: unknown[] = []) {
        statements.push({ text: typeof config === "string" ? config : config.text, params });
        return { rows: [["pst_1", "spc_1", "Hola", "ou_sarah", "2"]], rowCount: 1 };
      },
    };
    const repo = new DrizzleDiscussionRepository(drizzle({ client: client as never }));
    const from = new Date("2026-10-29T06:00:00.000Z");
    const to = new Date("2026-11-05T06:00:00.000Z");
    await expect(repo.publishedPostsBetween("org1", "cmy_1", from, to)).resolves.toEqual([
      { postId: "pst_1", spaceId: "spc_1", title: "Hola", orgUserId: "ou_sarah", commentCount: 2 },
    ]);
    const { text, params } = statements[0]!;
    expect(text).toContain('"posts"."published_at" > $');
    expect(text).toContain('"posts"."published_at" <= $');
    expect(text).toContain('from "comments" c where');
    expect(text).toContain("'published'");
    expect(params).toEqual(
      expect.arrayContaining(["org1", "cmy_1", "published", from.toISOString(), to.toISOString()]),
    );
  });
});
