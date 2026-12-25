import { describe, it, expect } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import type { NewNotification } from "@headless-lms/core/automations";
import { DrizzleAutomationsRepository } from "./automations.js";

function capture(answers: (text: string) => unknown[][] = () => []) {
  const statements: { text: string; params: unknown[] }[] = [];
  const client = {
    async query(config: string | { text: string; values?: unknown[] }, params: unknown[] = []) {
      const text = typeof config === "string" ? config : config.text;
      const values = typeof config === "string" ? params : (config.values ?? params);
      statements.push({ text, params: values });
      const rows = answers(text);
      return { rows, rowCount: rows.length };
    },
  };
  return {
    statements,
    repo: new DrizzleAutomationsRepository(drizzle({ client: client as never })),
  };
}

const at = new Date("2026-11-03T12:00:00.000Z");

function row(over: Partial<NewNotification> = {}): NewNotification {
  return {
    id: "ntf_1",
    userId: "usr_1",
    sourceEventId: "evt_1",
    type: "mention",
    scope: "space",
    reasons: ["post_author", "mentioned"],
    matchedReason: "mentioned",
    category: "mentions",
    communityId: "cmy_1",
    spaceId: "spc_1",
    actorId: "ou_2",
    subject: { type: "comment", id: "cmt_1" },
    parent: { type: "post", id: "pst_1" },
    display: { authorName: "James" },
    inApp: true,
    createdAt: at,
    ...over,
  };
}

describe("DrizzleAutomationsRepository.insertNotifications", () => {
  it("skips stored notifications and inserts deliveries only for the new ones, in one transaction", async () => {
    const { repo, statements } = capture((text) =>
      text.startsWith('insert into "notifications"') ? [["ntf_1"]] : [],
    );
    await repo.insertNotifications(
      "org_1",
      [row(), row({ id: "ntf_2", userId: "usr_2" })],
      [
        { id: "ndl_1", notificationId: "ntf_1", channel: "push" },
        { id: "ndl_2", notificationId: "ntf_2", channel: "email" },
      ],
    );
    const texts = statements.map((s) => s.text);
    expect(texts[0]).toBe("begin");
    expect(texts[1]).toContain('insert into "notifications"');
    expect(texts[1]).toContain("on conflict do nothing");
    expect(texts[1]).toContain('returning "id"');
    expect(statements[1]?.params).toEqual(
      expect.arrayContaining(["comment", "cmt_1", "post", "pst_1", "evt_1"]),
    );
    expect(texts[2]).toContain('insert into "notification_deliveries"');
    expect(statements[2]?.params).toEqual(
      expect.arrayContaining(["ndl_1", "ntf_1", "push", "pending"]),
    );
    expect(statements[2]?.params).not.toContain("ndl_2");
    expect(texts.at(-1)).toBe("commit");
  });

  it("inserts no delivery when every notification was stored already", async () => {
    const { repo, statements } = capture();
    await repo.insertNotifications(
      "org_1",
      [row()],
      [{ id: "ndl_1", notificationId: "ntf_1", channel: "push" }],
    );
    expect(statements.some((s) => s.text.includes("notification_deliveries"))).toBe(false);
  });

  it("asks nothing for no rows", async () => {
    const { repo, statements } = capture();
    await repo.insertNotifications("org_1", [], []);
    expect(statements).toEqual([]);
  });
});

describe("DrizzleAutomationsRepository deliveries", () => {
  it("reads the pending deliveries of every notification of an event", async () => {
    const { repo, statements } = capture(() => [["ndl_1"]]);
    await expect(repo.pendingDeliveriesForEvent("org_1", "evt_1")).resolves.toEqual([
      { id: "ndl_1" },
    ]);
    expect(statements[0]?.text).toContain('inner join "notifications"');
    expect(statements[0]?.text).toContain('"notifications"."source_event_id" = $');
    expect(statements[0]?.params).toEqual(["org_1", "evt_1", "pending"]);
  });

  it("claims a pending delivery and settles only a pending or sending one", async () => {
    let claims = 0;
    const { repo, statements } = capture((text) => {
      if (!text.includes("returning")) {
        return [];
      }
      claims += 1;
      return claims === 1 ? [["ndl_1"]] : [];
    });
    await expect(repo.claimDelivery("org_1", "ndl_1")).resolves.toBe(true);
    await expect(repo.claimDelivery("org_1", "ndl_1")).resolves.toBe(false);
    await repo.markDeliverySent("org_1", "ndl_1", at);
    await repo.recordDeliveryError("org_1", "ndl_1", "smtp 451");
    await repo.markDeliveryFailed("org_1", "ndl_1", "no address");
    expect(statements[0]?.text).toContain('set "status" = $1');
    expect(statements[0]?.params).toEqual(["sending", "org_1", "ndl_1", "pending"]);
    expect(statements[1]?.params).toEqual(["sending", "org_1", "ndl_1", "pending"]);
    expect(statements[2]?.params.slice(0, 2)).toEqual(["sent", at.toISOString()]);
    expect(statements[2]?.params.slice(-2)).toEqual(["pending", "sending"]);
    expect(statements[3]?.params[0]).toBe("pending");
    expect(statements[3]?.params[1]).toBe("smtp 451");
    expect(statements[3]?.params.slice(-2)).toEqual(["pending", "sending"]);
    expect(statements[4]?.params.slice(0, 2)).toEqual(["failed", "no address"]);
    expect(statements[4]?.params.slice(-2)).toEqual(["pending", "sending"]);
  });
});

describe("DrizzleAutomationsRepository notifications list", () => {
  it("marks read the in-app rows matching scope, community, categories, reasons, types and unread", async () => {
    const { repo, statements } = capture();
    await repo.markAllRead(
      "org_1",
      "usr_1",
      {
        scope: "community",
        communityId: "cmy_1",
        category: ["mentions"],
        reason: ["comment_author", "thread_participant"],
        type: ["mention"],
        unread: true,
      },
      at,
    );
    const update = statements[0]!;
    expect(update.text).toContain('"notifications"."in_app" = $');
    expect(update.text).toContain('"notifications"."community_id" is not null');
    expect(update.text).toContain('"notifications"."reasons" && $');
    expect(update.text).toContain('"notifications"."read_at" is null');
    expect(update.text).toContain('"notifications"."category" = any($');
    expect(update.text).toContain('"notifications"."type" = any($');
    expect(update.params).toEqual(
      expect.arrayContaining(["org_1", "usr_1", "cmy_1", ["mentions"], ["mention"]]),
    );
  });

  it("marks the org list as the rows with no community", async () => {
    const { repo, statements } = capture();
    await repo.markAllRead("org_1", "usr_1", { scope: "org" }, at);
    expect(statements[0]?.text).toContain('"notifications"."community_id" is null');
  });

  it("adds the org list to a community with includeOrg", async () => {
    const { repo, statements } = capture();
    await repo.markAllRead("org_1", "usr_1", { communityId: "cmy_1", includeOrg: true }, at);
    expect(statements[0]?.text).toMatch(
      /\("notifications"\."community_id" = \$\d+ or "notifications"\."community_id" is null\)/,
    );
    const { repo: plain, statements: only } = capture();
    await plain.markAllRead("org_1", "usr_1", { communityId: "cmy_1" }, at);
    expect(only[0]?.text).not.toContain('"notifications"."community_id" is null');
  });

  it("marks one in-app row of the person read, keeping its first read time", async () => {
    const { repo, statements } = capture(() => [["ntf_1"]]);
    await expect(repo.markRead("org_1", "usr_1", "ntf_1", at)).resolves.toBe(true);
    expect(statements[0]?.text).toContain('coalesce("notifications"."read_at"');
    expect(statements[0]?.text).toContain('"notifications"."user_id" = $');
    expect(statements[0]?.text).toContain('"notifications"."in_app" = $');
  });

  it("answers false when the notification is not the person's", async () => {
    const { repo } = capture();
    await expect(repo.markRead("org_1", "usr_1", "ntf_x", at)).resolves.toBe(false);
  });

  it("marks the unread rows matching the filters read", async () => {
    const { repo, statements } = capture(() => [["ntf_1"], ["ntf_2"]]);
    await expect(
      repo.markAllRead("org_1", "usr_1", { category: ["followed_posts", "new_posts"] }, at),
    ).resolves.toBe(2);
    expect(statements[0]?.text).toContain('"notifications"."category" = any($');
    expect(statements[0]?.text).toContain('"notifications"."read_at" is null');
    expect(statements[0]?.params).toEqual(
      expect.arrayContaining([["followed_posts", "new_posts"]]),
    );
  });
});
