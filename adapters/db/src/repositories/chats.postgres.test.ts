import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { ConflictError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import type { Chat, Message } from "@headless-lms/core/types";
import { runMigrations } from "../migrate.js";
import { DrizzleDiscussionRepository } from "./discussion.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("DrizzleDiscussionRepository on Postgres", () => {
  let pool: pg.Pool;
  let repo: DrizzleDiscussionRepository;
  const org = genId("organization");
  const community = genId("community");
  const sarah = genId("orgUser");
  const james = genId("orgUser");
  const emma = genId("orgUser");
  let clock = Date.parse("2026-11-05T09:00:00.000Z");
  const tick = () => new Date((clock += 1000));

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url, max: 2 });
    const db = drizzle(pool);
    repo = new DrizzleDiscussionRepository(db);
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, created_by) values ($1, 'Spanish in 90 Days', $1, $2)",
      [org, owner],
    );
    for (const orgUserId of [sarah, james, emma]) {
      const user = genId("user");
      await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@test`]);
      await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
        org,
        orgUserId,
        user,
      ]);
    }
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'community')", [
      org,
      community,
    ]);
    await pool.query(
      "insert into communities (org_id, id, title, slug) values ($1, $2, 'Spring cohort', $2)",
      [org, community],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  async function chat(
    kind: Chat["kind"],
    status: Chat["status"],
    createdBy: string,
    people: string[],
  ): Promise<Chat> {
    const now = tick();
    const saved = await repo.insertChat(org, {
      orgId: org,
      id: genId("chat"),
      communityId: community,
      kind,
      status,
      createdBy,
      lockedAt: null,
      lockedBy: null,
      createdAt: now,
      updatedAt: now,
    });
    for (const orgUserId of people) {
      await repo.joinChat(org, {
        orgId: org,
        communityId: community,
        chatId: saved.id,
        orgUserId,
        joinedAt: now,
        leftAt: null,
        lastReadMessageId: null,
        createdAt: now,
        updatedAt: now,
      });
    }
    return saved;
  }

  async function send(chatId: string, orgUserId: string, clientId: string | null = null) {
    const now = tick();
    return repo.insertMessage(org, {
      orgId: org,
      id: genId("message"),
      communityId: community,
      chatId,
      orgUserId,
      body: "Hola",
      replyToId: null,
      clientId,
      editedAt: null,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    } satisfies Message);
  }

  it("stores a client id once per member and chat, and finds the message by it", async () => {
    const direct = await chat("direct", "open", sarah, [sarah, james]);
    const clientId = "0f6c3a52-8f1e-4d8a-9a3b-4f1b2c3d4e5f";
    const sent = await send(direct.id, sarah, clientId);
    expect(sent.clientId).toBe(clientId);
    await expect(send(direct.id, sarah, clientId)).rejects.toBeInstanceOf(ConflictError);
    await expect(send(direct.id, james, clientId)).resolves.toMatchObject({ clientId });
    await send(direct.id, sarah);
    await send(direct.id, sarah);
    expect(await repo.findMessageByClientId(org, direct.id, sarah, clientId)).toMatchObject({
      id: sent.id,
    });
    expect(await repo.findMessageByClientId(org, direct.id, emma, clientId)).toBeNull();
  });

  it("moves a read mark only forward", async () => {
    const direct = await chat("direct", "open", sarah, [sarah, james]);
    const first = await send(direct.id, james);
    const second = await send(direct.id, james);
    expect(await repo.setChatRead(org, direct.id, sarah, first.id)).toBe(true);
    expect(await repo.setChatRead(org, direct.id, sarah, second.id)).toBe(true);
    expect(await repo.setChatRead(org, direct.id, sarah, first.id)).toBe(false);
    expect(await repo.setChatRead(org, direct.id, sarah, second.id)).toBe(false);
    const [mark] = (await repo.chatParticipants(org, direct.id)).filter(
      (user) => user.orgUserId === sarah,
    );
    expect(mark?.lastReadMessageId).toBe(second.id);
  });

  it("reports whether a reaction was inserted and whether it changed", async () => {
    const direct = await chat("direct", "open", sarah, [sarah, james]);
    const message = await send(direct.id, james);
    const set = (emoji: string | null) =>
      repo.setMessageReaction(org, community, message.id, sarah, emoji);
    expect(await set("👍")).toEqual({ inserted: true, changed: true });
    expect(await set("👍")).toEqual({ inserted: false, changed: false });
    expect(await set("🎉")).toEqual({ inserted: false, changed: true });
    expect(await set(null)).toEqual({ inserted: false, changed: true });
    expect(await set(null)).toEqual({ inserted: false, changed: false });
  });

  it("reports whether a block was added or lifted", async () => {
    expect(await repo.blockMember(org, community, emma, james)).toBe(true);
    expect(await repo.blockMember(org, community, emma, james)).toBe(false);
    expect(await repo.isBlocked(org, community, james, emma)).toBe(true);
    expect(await repo.unblockMember(org, community, emma, james)).toBe(true);
    expect(await repo.unblockMember(org, community, emma, james)).toBe(false);
    expect(await repo.isBlocked(org, community, james, emma)).toBe(false);
  });

  it("resolves a message's open flags once and counts them", async () => {
    const group = await chat("group", "open", sarah, [sarah, james, emma]);
    const message = await send(group.id, sarah);
    for (const orgUserId of [james, emma]) {
      const now = tick();
      await repo.insertMessageFlag(org, {
        orgId: org,
        id: genId("messageFlag"),
        communityId: community,
        messageId: message.id,
        orgUserId,
        reason: "spam",
        resolvedAt: null,
        resolution: null,
        resolvedBy: null,
        createdAt: now,
        updatedAt: now,
      });
    }
    const resolved = { resolvedAt: tick(), resolvedBy: sarah, resolution: "dismissed" as const };
    expect(await repo.resolveMessageFlags(org, message.id, resolved)).toBe(2);
    expect(await repo.resolveMessageFlags(org, message.id, resolved)).toBe(0);
    expect(await repo.findMessageFlag(org, message.id, emma)).toMatchObject({
      resolution: "dismissed",
      resolvedBy: sarah,
    });
  });

  it("reads each member's chat states and totals unread past mutes, a request counting once", async () => {
    const request = await chat("direct", "pending", james, [sarah, james]);
    await send(request.id, james);
    const group = await chat("group", "open", sarah, [sarah, james, emma]);
    await send(group.id, james);
    await send(group.id, emma);
    const quiet = await chat("group", "open", emma, [sarah, james, emma]);
    await send(quiet.id, emma);
    const lapsed = await chat("group", "open", emma, [sarah, james, emma]);
    await send(lapsed.id, emma);
    const muted = (itemId: string, mutedUntil: Date | null) =>
      repo.upsertSubscription(org, {
        orgId: org,
        orgUserId: sarah,
        itemType: "chat",
        itemId,
        state: "muted",
        mutedUntil,
        createdAt: new Date(),
      });
    await muted(quiet.id, null);
    await muted(lapsed.id, new Date("2026-11-01T00:00:00.000Z"));
    await repo.markLeftChat(org, group.id, emma, tick());

    expect(await repo.activeChatParticipants(org, group.id)).toEqual([sarah, james].sort());
    expect(await repo.latestMessageBody(org, group.id)).toBe("Hola");
    expect(await repo.latestMessageBody(org, genId("chat"))).toBeNull();

    const at = new Date("2026-11-05T12:00:00.000Z");
    const [states, others] = await repo.chatMemberStates(org, community, [sarah, emma], at);
    const mine = (chatId: string) => states?.chats.find((state) => state.chatId === chatId);
    expect(mine(request.id)).toMatchObject({ unread: 1, subscription: null });
    expect(mine(group.id)).toMatchObject({ unread: 2, subscription: null });
    expect(mine(quiet.id)).toMatchObject({
      unread: 1,
      subscription: { state: "muted", mutedUntil: null },
    });
    expect(mine(lapsed.id)).toMatchObject({ unread: 1, subscription: null });
    const counted = (states?.chats ?? [])
      .filter((state) => state.chatId !== request.id && state.chatId !== quiet.id)
      .reduce((sum, state) => sum + state.unread, 0);
    expect(states?.unread).toEqual({ unread: counted + 1, requests: 1 });
    expect(others).toMatchObject({ orgUserId: emma, unread: { requests: 0 } });
    expect(others?.chats.map((state) => state.chatId)).not.toContain(group.id);
    expect(
      await repo.chatMemberStates(org, community, [sarah], new Date("2026-10-31T00:00:00.000Z")),
    ).toMatchObject([{ unread: { unread: counted, requests: 1 } }]);
    expect(await repo.chatMemberStates(org, community, [], at)).toEqual([]);
  });
});
