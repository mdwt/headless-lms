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
