import { describe, it, expect } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { DrizzleDiscussionRepository } from "./discussion.js";

function sequencedClient(answers: unknown[][][]) {
  const statements: { text: string; params: unknown[] }[] = [];
  const client = {
    async query(config: string | { text: string; values?: unknown[] }, params: unknown[] = []) {
      const text = typeof config === "string" ? config : config.text;
      const values = typeof config === "string" ? params : (config.values ?? params);
      statements.push({ text, params: values });
      const rows = answers[statements.length - 1] ?? [];
      return { rows, rowCount: rows.length };
    },
  };
  return {
    statements,
    repo: new DrizzleDiscussionRepository(drizzle({ client: client as never })),
  };
}

describe("DrizzleDiscussionRepository.latestMessageBody", () => {
  it("reads the body of the newest message of the chat", async () => {
    const { repo, statements } = sequencedClient([[["Latest"]]]);
    await expect(repo.latestMessageBody("org1", "cht_1")).resolves.toBe("Latest");
    expect(statements).toHaveLength(1);
    expect(statements[0]?.text).toMatch(
      /^select "body" from "messages" where \("messages"\."org_id" = \$\d+ and "messages"\."chat_id" = \$\d+\) order by "messages"\."created_at" desc, "messages"\."id" desc limit \$\d+$/,
    );
    expect(statements[0]?.params).toEqual(["org1", "cht_1", 1]);
  });

  it("answers null for a chat without messages", async () => {
    const { repo } = sequencedClient([[]]);
    await expect(repo.latestMessageBody("org1", "cht_1")).resolves.toBeNull();
  });
});

describe("DrizzleDiscussionRepository.reactionsOf", () => {
  it("groups reaction counts by message and emoji for the whole page in one query", async () => {
    const { repo, statements } = sequencedClient([
      [
        ["msg_1", "👍", 2, true],
        ["msg_1", "🎉", 1, false],
        ["msg_3", "👍", 1, false],
      ],
    ]);
    await expect(
      repo.messageReactionsOf("org1", ["msg_1", "msg_2", "msg_3", "msg_1"], "ou_1"),
    ).resolves.toEqual({
      msg_1: { reactions: { "👍": 2, "🎉": 1 }, viewerReaction: "👍" },
      msg_3: { reactions: { "👍": 1 } },
    });
    expect(statements).toHaveLength(1);
    expect(statements[0]?.text).toMatch(
      /^select "message_id", "emoji", cast\(count\(\*\) as int\), bool_or\("org_user_id" = \$\d+\) from "message_reactions" where \("message_reactions"\."org_id" = \$\d+ and "message_reactions"\."message_id" in \(\$\d+, \$\d+, \$\d+\)\) group by "message_reactions"\."message_id", "message_reactions"\."emoji"$/,
    );
    expect(statements[0]?.params).toEqual(["ou_1", "org1", "msg_1", "msg_2", "msg_3"]);
  });

  it("skips the query for an empty page", async () => {
    const { repo, statements } = sequencedClient([]);
    await expect(repo.messageReactionsOf("org1", [], "ou_1")).resolves.toEqual({});
    expect(statements).toHaveLength(0);
  });
});

describe("DrizzleDiscussionRepository.unreadFor", () => {
  it("counts others' standing messages after the person's read marker and reads the newest", async () => {
    const { repo, statements } = sequencedClient([[[3, "msg_9", "ou_2", "Latest"]]]);
    await expect(repo.chatUnreadFor("org1", "cht_1", "ou_1")).resolves.toEqual({
      count: 3,
      latest: { messageId: "msg_9", senderOrgUserId: "ou_2", body: "Latest" },
    });
    expect(statements).toHaveLength(1);
    const text = statements[0]!.text.replace(/\s+/g, " ");
    expect(text).toMatch(
      /^select cast\(count\(\*\) over \(\) as int\), "id", "org_user_id", "body" from "messages"/,
    );
    expect(text).toContain('"messages"."org_user_id" <> $');
    expect(text).toContain('"messages"."deleted_at" is null');
    expect(text).toContain(
      "join messages lr on lr.org_id = cu.org_id and lr.id = cu.last_read_message_id",
    );
    expect(text).toContain("'-infinity'::timestamptz");
    expect(text).toMatch(
      /order by "messages"\."created_at" desc, "messages"\."id" desc limit \$\d+$/,
    );
  });

  it("answers nothing unread when no message qualifies", async () => {
    const { repo } = sequencedClient([[]]);
    await expect(repo.chatUnreadFor("org1", "cht_1", "ou_1")).resolves.toEqual({
      count: 0,
      latest: null,
    });
  });
});
