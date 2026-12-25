import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls, fakeAssetLinks } from "@headless-lms/core/assets";
import type { CommunityScope, ContentReach } from "@headless-lms/core/shared/queries";
import { orgRoleSet } from "@headless-lms/core/organizations";
import {
  blockListItemSchema,
  chatDetailSchema,
  chatListItemSchema,
  messageDetailSchema,
  messageListItemSchema,
  chatStatesSchema,
} from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import type { ChatsQuery } from "@headless-lms/core/types";
import { runMigrations } from "../../migrate.js";
import { DrizzleChatsQueries } from "./chats.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("chats queries on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleChatsQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    oliver: genId("orgUser"),
    liam: genId("orgUser"),
    noah: genId("orgUser"),
    ruby: genId("orgUser"),
  };
  const outsider = genId("orgUser");
  const cohort = genId("community");
  const lounge = genId("community");
  const draft = genId("community");
  const photo = genId("asset");
  const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);
  const signed: string[] = [];
  let clock = Date.parse("2026-11-05T09:00:00.000Z");
  const tick = () => new Date((clock += 60_000));

  const nowhere = { org: false, content: [] };
  const scopeOf = (viewerId: string, extra: Partial<ContentReach> = {}): CommunityScope => ({
    orgId: org,
    viewerId,
    communities: { reads: nowhere, moderates: nowhere, ...extra },
  });

  const chats = {
    direct: genId("chat"),
    request: genId("chat"),
    sent: genId("chat"),
    group: genId("chat"),
    quiet: genId("chat"),
    lapsed: genId("chat"),
    lounge: genId("chat"),
    elsewhere: genId("chat"),
  };
  const messages = {
    hola: "",
    gracias: "",
    deleted: "",
    request: "",
    asked: "",
    one: "",
    two: "",
    three: "",
    four: "",
    quiet: "",
    quiet2: "",
    lapsed: "",
    lounge: "",
    elsewhere: "",
  };
  const files = { ready: genId("asset"), second: genId("asset"), pending: genId("asset") };

  async function person(
    orgId: string,
    orgUserId: string,
    names: [string | null, string | null],
    status: "active" | "invited" = "active",
  ): Promise<string> {
    const userId = genId("user");
    await pool.query(
      "insert into users (id, external_id, email, first_name, last_name) values ($1, $2, $3, $4, $5)",
      [userId, `ba_${userId}`, `${userId}@example.com`, names[0], names[1]],
    );
    await pool.query(
      "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, $4)",
      [orgId, orgUserId, userId, status],
    );
    return userId;
  }

  async function community(orgId: string, id: string, title: string, status: string) {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'community')", [
      orgId,
      id,
    ]);
    await pool.query(
      "insert into communities (org_id, id, title, slug, status) values ($1, $2, $3, $2, $4)",
      [orgId, id, title, status],
    );
  }

  async function grant(
    orgUserId: string,
    contentId: string,
    status: "active" | "revoked" = "active",
  ) {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, status, source, revoked_at)
       values ($1, $2, $3, $4, $5, 'manual', case when $5 = 'revoked' then now() end)`,
      [org, genId("entitlement"), orgUserId, contentId, status],
    );
  }

  async function chat(
    id: string,
    communityId: string,
    kind: "direct" | "group",
    status: "pending" | "open",
    createdBy: string,
    members: string[],
    orgId = org,
  ) {
    const at = tick();
    await pool.query(
      `insert into chats (org_id, id, community_id, kind, status, created_by, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $7)`,
      [orgId, id, communityId, kind, status, createdBy, at],
    );
    for (const orgUserId of members) {
      await pool.query(
        "insert into chat_users (org_id, community_id, chat_id, org_user_id) values ($1, $2, $3, $4)",
        [orgId, communityId, id, orgUserId],
      );
    }
  }

  async function send(
    name: keyof typeof messages,
    chatId: string,
    communityId: string,
    orgUserId: string,
    body: string,
    orgId = org,
  ): Promise<string> {
    const id = genId("message");
    const at = tick();
    await pool.query(
      `insert into messages (org_id, id, community_id, chat_id, org_user_id, body, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $7)`,
      [orgId, id, communityId, chatId, orgUserId, body, at],
    );
    await pool.query("update chats set updated_at = $3 where org_id = $1 and id = $2", [
      orgId,
      chatId,
      at,
    ]);
    messages[name] = id;
    return id;
  }

  async function asset(id: string, status: "ready" | "pending") {
    await pool.query(
      `insert into assets (org_id, id, key, kind, source, filename, content_type, status, uploaded_by)
       values ($1, $2, $3, 'image', 'member', 'photo.png', 'image/png', $4, $5)`,
      [org, id, `members/${id}`, status, people.james],
    );
  }

  const list = (viewerId: string, query: Partial<ChatsQuery> = {}, extra?: Partial<ContentReach>) =>
    queries.listChats(cohort, { page: 1, pageSize: 20, ...query }, scopeOf(viewerId, extra));

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url, max: 4 });
    const db = drizzle(pool);
    queries = new DrizzleChatsQueries(db, {
      roles: orgRoleSet(),
      fileUrls,
      links: fakeAssetLinks({
        sign: async (key) => {
          signed.push(key);
          return `https://files.test/${key}?signed`;
        },
      }),
    });
    const owner = genId("user");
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

    const sarah = await person(org, people.sarah, ["Sarah", "Lee"]);
    await person(org, people.james, ["James", "Park"]);
    await person(org, people.emma, ["Emma", null]);
    await person(org, people.oliver, ["Oliver", "Reed"]);
    await person(org, people.liam, ["Liam", "Cole"]);
    await person(org, people.noah, ["Noah", "Hill"]);
    await person(org, people.ruby, ["Ruby", "Fox"], "invited");
    await person(elsewhere, outsider, ["Zoe", "Lee"]);
    await pool.query(
      `insert into assets (org_id, id, key, kind, filename, content_type, status, uploaded_by)
       values ($1, $2, $2, 'image', 'me.png', 'image/png', 'ready', $3)`,
      [org, photo, people.sarah],
    );
    await pool.query(
      "insert into user_profiles (user_id, display_name, headline, image_asset_org_id, image_asset_id) values ($1, 'Profe Sarah', 'Founder', $2, $3)",
      [sarah, org, photo],
    );

    await community(org, cohort, "Spring cohort", "published");
    await community(org, lounge, "Lounge", "published");
    await community(org, draft, "Autumn cohort", "draft");
    await community(elsewhere, cohort, "Glass cohort", "published");

    await pool.query(
      `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
       values ($1, $2, $3, 'owner', null, null, 'system')`,
      [org, genId("roleAssignment"), people.sarah],
    );
    await pool.query(
      `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
       values ($1, $2, $3, 'moderator', $4, 'community', 'system')`,
      [org, genId("roleAssignment"), people.liam, cohort],
    );

    for (const orgUserId of [people.james, people.emma, people.oliver, people.liam, people.ruby]) {
      await grant(orgUserId, cohort);
    }
    await grant(people.james, lounge);
    await grant(people.emma, lounge);
    await grant(people.noah, cohort, "revoked");
    await grant(people.noah, draft);

    await chat(chats.direct, cohort, "direct", "open", people.sarah, [people.sarah, people.james]);
    await send("hola", chats.direct, cohort, people.sarah, "Hola James");
    await send("gracias", chats.direct, cohort, people.james, `Gracias <@${people.sarah}>`);
    await send("deleted", chats.direct, cohort, people.sarah, "Wrong chat, sorry");
    await pool.query("update messages set deleted_at = now() where org_id = $1 and id = $2", [
      org,
      messages.deleted,
    ]);

    await chat(chats.request, cohort, "direct", "pending", people.emma, [
      people.emma,
      people.james,
    ]);
    await send("request", chats.request, cohort, people.emma, "Can I ask you something?");

    await chat(chats.sent, cohort, "direct", "pending", people.james, [people.james, people.noah]);
    await send("asked", chats.sent, cohort, people.james, "Hi Noah");

    await chat(chats.group, cohort, "group", "open", people.emma, [
      people.james,
      people.emma,
      people.oliver,
      people.liam,
    ]);
    await send("one", chats.group, cohort, people.emma, "Study group on Friday?");
    await send("two", chats.group, cohort, people.oliver, "Yes");
    await send("three", chats.group, cohort, people.james, "I am in");
    await send("four", chats.group, cohort, people.liam, "See you there");
    await pool.query(
      "update chat_users set left_at = now() where org_id = $1 and chat_id = $2 and org_user_id = $3",
      [org, chats.group, people.oliver],
    );
    await pool.query(
      "update chat_users set last_read_message_id = $4 where org_id = $1 and chat_id = $2 and org_user_id = $3",
      [org, chats.group, people.james, messages.two],
    );

    await chat(chats.quiet, cohort, "group", "open", people.liam, [
      people.james,
      people.liam,
      people.emma,
    ]);
    await send("quiet", chats.quiet, cohort, people.liam, "Announcements only");
    await send("quiet2", chats.quiet, cohort, people.liam, "Second announcement");
    await pool.query(
      `insert into subscriptions (org_id, org_user_id, item_type, item_id, state, muted_until)
       values ($1, $2, 'chat', $3, 'muted', null)`,
      [org, people.james, chats.quiet],
    );

    await chat(chats.lapsed, cohort, "direct", "open", people.oliver, [
      people.oliver,
      people.james,
    ]);
    await send("lapsed", chats.lapsed, cohort, people.oliver, "Did you finish unit 3?");
    await pool.query(
      `insert into subscriptions (org_id, org_user_id, item_type, item_id, state, muted_until)
       values ($1, $2, 'chat', $3, 'muted', now() - interval '1 day')`,
      [org, people.james, chats.lapsed],
    );

    await chat(chats.lounge, lounge, "direct", "open", people.emma, [people.emma, people.james]);
    await send("lounge", chats.lounge, lounge, people.emma, "Coffee?");

    await chat(chats.elsewhere, cohort, "direct", "open", outsider, [outsider], elsewhere);
    await send("elsewhere", chats.elsewhere, cohort, outsider, "Glass", elsewhere);

    await asset(files.ready, "ready");
    await asset(files.second, "ready");
    await asset(files.pending, "pending");
    for (const [messageId, assetId, seq] of [
      [messages.gracias, files.second, 1],
      [messages.gracias, files.ready, 0],
      [messages.gracias, files.pending, 2],
      [messages.deleted, files.ready, 0],
    ] as const) {
      await pool.query(
        "insert into message_attachments (org_id, community_id, message_id, asset_id, seq) values ($1, $2, $3, $4, $5)",
        [org, cohort, messageId, assetId, seq],
      );
    }
    for (const [messageId, orgUserId, emoji] of [
      [messages.hola, people.james, "👍"],
      [messages.hola, people.sarah, "👍"],
      [messages.four, people.james, "🎉"],
      [messages.four, people.emma, "👍"],
    ] as const) {
      await pool.query(
        "insert into message_reactions (org_id, community_id, message_id, org_user_id, emoji) values ($1, $2, $3, $4, $5)",
        [org, cohort, messageId, orgUserId, emoji],
      );
    }
    await pool.query(
      "insert into mentions (org_id, item_type, item_id, org_user_id) values ($1, 'message', $2, $3)",
      [org, messages.gracias, people.sarah],
    );
    await pool.query(
      "insert into mentions (org_id, item_type, item_id, org_user_id) values ($1, 'message', $2, $3)",
      [org, messages.gracias, people.ruby],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("listChats", () => {
    it("lists the caller's chats in the community by last activity, each with everything joined", async () => {
      const page = await list(people.james);

      expect(page.rows.map((row) => row.id)).toEqual([
        chats.lapsed,
        chats.quiet,
        chats.group,
        chats.sent,
        chats.request,
        chats.direct,
      ]);
      expect(page).toMatchObject({ total: 6, page: 1, pageSize: 20 });
      for (const row of page.rows) {
        expect(chatListItemSchema.parse(row)).toEqual(row);
      }

      const direct = page.rows.find((row) => row.id === chats.direct);
      expect(direct).toEqual({
        id: chats.direct,
        communityId: cohort,
        kind: "direct",
        status: "open",
        createdBy: people.sarah,
        lockedAt: null,
        lockedBy: null,
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date),
        participants: [people.sarah, people.james].sort().map((id) =>
          id === people.sarah
            ? {
                id: people.sarah,
                firstName: "Sarah",
                lastName: "Lee",
                displayName: "Profe Sarah",
                headline: "Founder",
                image: fileUrls.publicImage(org, people.sarah, photo),
                imageAssetId: photo,
                team: true,
                roleName: "Owner",
              }
            : {
                id: people.james,
                firstName: "James",
                lastName: "Park",
                displayName: "James Park",
                headline: null,
                image: null,
                imageAssetId: null,
                team: false,
                roleName: null,
              },
        ),
        request: false,
        lastReadMessageId: null,
        unread: 1,
        subscription: null,
        lastMessage: {
          id: messages.deleted,
          orgUserId: people.sarah,
          body: "",
          createdAt: expect.any(Date),
          deletedAt: expect.any(Date),
        },
      });
    });

    it("leaves out a person who left, shows the role held on the community, and counts unread after the read mark", async () => {
      const page = await list(people.james);
      const group = page.rows.find((row) => row.id === chats.group);

      expect(group?.participants.map((person) => person.id)).toEqual(
        [people.james, people.emma, people.liam].sort(),
      );
      expect(group?.participants.find((person) => person.id === people.liam)).toMatchObject({
        team: true,
        roleName: "Moderator",
      });
      expect(group).toMatchObject({
        lastReadMessageId: messages.two,
        unread: 1,
        lastMessage: { id: messages.four, orgUserId: people.liam, body: "See you there" },
      });
    });

    it("marks a request to the caller, and not the one the caller sent", async () => {
      const page = await list(people.james);

      expect(page.rows.find((row) => row.id === chats.request)).toMatchObject({
        status: "pending",
        request: true,
        unread: 1,
      });
      expect(page.rows.find((row) => row.id === chats.sent)).toMatchObject({
        status: "pending",
        request: false,
        unread: 0,
      });
    });

    it("shows a mute while it applies and totals unread without muted chats, a request counting once", async () => {
      const page = await list(people.james);

      expect(page.rows.find((row) => row.id === chats.quiet)).toMatchObject({
        unread: 2,
        subscription: { state: "muted", mutedUntil: null },
      });
      expect(page.rows.find((row) => row.id === chats.lapsed)).toMatchObject({
        unread: 1,
        subscription: null,
      });
      expect(page.unread).toBe(4);
      expect(page.requests).toBe(1);
      const states = await queries.getChatStates(cohort, scopeOf(people.james));
      expect(chatStatesSchema.parse(states)).toEqual(states);
      expect(states.unread).toEqual({ unread: page.unread, requests: page.requests });
      expect(states.chats.map((state) => state.chatId)).toEqual(
        [...states.chats.map((state) => state.chatId)].sort(),
      );
      expect(
        [...states.chats]
          .sort((a, b) => a.chatId.localeCompare(b.chatId))
          .map((state) => [state.chatId, state.unread, state.subscription]),
      ).toEqual(
        [...page.rows]
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((row) => [row.id, row.unread, row.subscription]),
      );
    });

    it("filters to the requests, to everything else and to the direct chat with one person", async () => {
      const requests = await list(people.james, { requests: true });
      expect(requests.rows.map((row) => row.id)).toEqual([chats.request]);
      expect(requests.total).toBe(1);

      const rest = await list(people.james, { requests: false });
      expect(rest.rows.map((row) => row.id)).toEqual([
        chats.lapsed,
        chats.quiet,
        chats.group,
        chats.sent,
        chats.direct,
      ]);
      expect(rest.total).toBe(5);

      expect((await list(people.james, { with: people.sarah })).rows.map((row) => row.id)).toEqual([
        chats.direct,
      ]);
      expect((await list(people.james, { with: people.emma })).rows.map((row) => row.id)).toEqual([
        chats.request,
      ]);
      expect((await list(people.james, { with: people.liam })).rows).toEqual([]);
      expect((await list(people.james, { with: people.james })).rows).toEqual([]);
      expect((await list(people.james, { with: people.emma, requests: false })).rows).toEqual([]);

      for (const filtered of [requests, rest]) {
        expect([filtered.unread, filtered.requests]).toEqual([4, 1]);
      }
    });

    it("pages in the database and keeps the totals of the whole list", async () => {
      const second = await list(people.james, { page: 2, pageSize: 2 });
      expect(second.rows.map((row) => row.id)).toEqual([chats.group, chats.sent]);
      expect(second).toMatchObject({ total: 6, page: 2, pageSize: 2, unread: 4, requests: 1 });

      const beyond = await list(people.james, { page: 9, pageSize: 2 });
      expect(beyond).toMatchObject({ rows: [], total: 6, unread: 4, requests: 1 });
    });

    it("answers an empty page to a member without chats and 404 to anyone who is not a member", async () => {
      expect(await list(people.ruby)).toEqual({
        rows: [],
        total: 0,
        page: 1,
        pageSize: 20,
        unread: 0,
        requests: 0,
      });
      await expect(list(people.noah)).rejects.toBeInstanceOf(NotFoundError);
      await expect(list(people.sarah)).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        queries.listChats(genId("community"), { page: 1, pageSize: 20 }, scopeOf(people.james)),
      ).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        queries.listChats(
          genId("community"),
          { page: 1, pageSize: 20 },
          scopeOf(people.sarah, { reads: { org: true, content: [] } }),
        ),
      ).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        queries.listChats(draft, { page: 1, pageSize: 20 }, scopeOf(people.noah)),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("opens the community to a caller who reads it without a grant", async () => {
      const everywhere = await list(people.sarah, {}, { reads: { org: true, content: [] } });
      expect(everywhere.rows.map((row) => row.id)).toEqual([chats.direct]);

      const here = await list(people.sarah, {}, { reads: { org: false, content: [cohort] } });
      expect(here.rows.map((row) => row.id)).toEqual([chats.direct]);

      await expect(
        list(people.sarah, {}, { reads: { org: false, content: [lounge] } }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("blanks a deleted last message's body for every caller, moderator or not", async () => {
      const reads = { org: true, content: [] };
      const member = await list(people.sarah, {}, { reads });
      expect(member.rows[0]?.lastMessage?.body).toBe("");

      const moderator = await list(
        people.sarah,
        {},
        { reads, moderates: { org: false, content: [cohort] } },
      );
      expect(moderator.rows[0]?.lastMessage).toMatchObject({
        id: messages.deleted,
        body: "",
      });

      const elsewhereOnly = await list(
        people.sarah,
        {},
        { reads, moderates: { org: false, content: [lounge] } },
      );
      expect(elsewhereOnly.rows[0]?.lastMessage?.body).toBe("");
    });

    it("reads one organization and one community only", async () => {
      const mine = await queries.listChats(
        lounge,
        { page: 1, pageSize: 20 },
        scopeOf(people.james),
      );
      expect(mine.rows.map((row) => row.id)).toEqual([chats.lounge]);
      expect([mine.unread, mine.requests]).toEqual([1, 0]);

      const other = await queries.listChats(
        cohort,
        { page: 1, pageSize: 20 },
        {
          orgId: elsewhere,
          viewerId: outsider,
          communities: { reads: { org: true, content: [] }, moderates: nowhere },
        },
      );
      expect(other.rows.map((row) => row.id)).toEqual([chats.elsewhere]);

      await expect(
        queries.listChats(
          cohort,
          { page: 1, pageSize: 20 },
          {
            orgId: elsewhere,
            viewerId: people.james,
            communities: { reads: nowhere, moderates: nowhere },
          },
        ),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("getChat", () => {
    it("reads one chat in the shape of a row of the list", async () => {
      const page = await list(people.james);
      for (const row of page.rows) {
        const chat = await queries.getChat(row.id, scopeOf(people.james));
        expect(chat).toEqual(row);
        expect(chatDetailSchema.parse(chat)).toEqual(chat);
      }
    });

    it("answers 404 for a chat the caller is not in, left, cannot reach or that is elsewhere", async () => {
      const refused: [string, CommunityScope][] = [
        [chats.direct, scopeOf(people.emma)],
        [chats.group, scopeOf(people.oliver)],
        [chats.direct, scopeOf(people.sarah)],
        [chats.sent, scopeOf(people.noah)],
        [chats.elsewhere, scopeOf(people.james)],
        [chats.direct, { ...scopeOf(people.james), orgId: elsewhere }],
        [genId("chat"), scopeOf(people.james)],
        [chats.group, scopeOf(people.sarah, { moderates: { org: true, content: [] } })],
      ];
      for (const [chatId, scope] of refused) {
        await expect(queries.getChat(chatId, scope)).rejects.toBeInstanceOf(NotFoundError);
      }
      expect(
        (
          await queries.getChat(
            chats.direct,
            scopeOf(people.sarah, { reads: { org: true, content: [] } }),
          )
        ).id,
      ).toBe(chats.direct);
    });
  });

  describe("listMessages", () => {
    it("pages a chat's messages newest first with sender, files, reactions and mentions joined", async () => {
      signed.length = 0;
      const page = await queries.listMessages(
        chats.direct,
        { page: 1, pageSize: 20 },
        scopeOf(people.james),
      );

      expect(page.rows.map((row) => row.id)).toEqual([
        messages.deleted,
        messages.gracias,
        messages.hola,
      ]);
      expect(page).toMatchObject({ total: 3, page: 1, pageSize: 20 });
      for (const row of page.rows) {
        expect(messageListItemSchema.parse(row)).toEqual(row);
      }
      expect(page.rows[1]).toEqual({
        id: messages.gracias,
        communityId: cohort,
        chatId: chats.direct,
        orgUserId: people.james,
        body: `Gracias <@${people.sarah}>`,
        replyToId: null,
        clientId: null,
        editedAt: null,
        deletedAt: null,
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date),
        sender: {
          id: people.james,
          firstName: "James",
          lastName: "Park",
          displayName: "James Park",
          headline: null,
          image: null,
          imageAssetId: null,
          team: false,
          roleName: null,
        },
        attachments: [
          { assetId: files.ready, url: `https://files.test/members/${files.ready}?signed` },
          { assetId: files.second, url: `https://files.test/members/${files.second}?signed` },
        ],
        reactions: {},
        viewerReaction: null,
        mentions: [
          { orgUserId: people.sarah, name: "Profe Sarah" },
          { orgUserId: people.ruby, name: "A member" },
        ],
      });
      expect(page.rows[2]).toMatchObject({
        sender: { id: people.sarah, team: true, roleName: "Owner" },
        reactions: { "👍": 2 },
        viewerReaction: "👍",
        attachments: [],
        mentions: [],
      });
      expect([...signed].sort()).toEqual(
        [`members/${files.ready}`, `members/${files.second}`].sort(),
      );
    });

    it("shows the caller's own reaction next to everyone's counts", async () => {
      const read = (viewerId: string) =>
        queries.listMessages(chats.group, { page: 1, pageSize: 1 }, scopeOf(viewerId));

      expect((await read(people.james)).rows[0]).toMatchObject({
        id: messages.four,
        reactions: { "🎉": 1, "👍": 1 },
        viewerReaction: "🎉",
      });
      expect((await read(people.emma)).rows[0]?.viewerReaction).toBe("👍");
      expect((await read(people.liam)).rows[0]?.viewerReaction).toBeNull();
    });

    it("blanks a deleted message for every caller, moderator or not", async () => {
      const member = await queries.listMessages(
        chats.direct,
        { page: 1, pageSize: 1 },
        scopeOf(people.james),
      );
      expect(member.rows[0]).toMatchObject({
        id: messages.deleted,
        body: "",
        deletedAt: expect.any(Date),
        attachments: [],
      });

      const moderator = await queries.listMessages(
        chats.direct,
        { page: 1, pageSize: 1 },
        scopeOf(people.james, { moderates: { org: false, content: [cohort] } }),
      );
      expect(moderator.rows[0]).toMatchObject({
        id: messages.deleted,
        body: "",
        attachments: [],
        mentions: [],
      });
    });

    it("pages in the database", async () => {
      const second = await queries.listMessages(
        chats.group,
        { page: 2, pageSize: 3 },
        scopeOf(people.james),
      );
      expect(second.rows.map((row) => row.id)).toEqual([messages.one]);
      expect(second).toMatchObject({ total: 4, page: 2, pageSize: 3 });
    });

    it("answers 404 for a chat the caller cannot read, moderator or not", async () => {
      const page = { page: 1, pageSize: 20 };
      const refused: [string, CommunityScope][] = [
        [chats.direct, scopeOf(people.emma)],
        [chats.group, scopeOf(people.oliver)],
        [chats.direct, scopeOf(people.sarah)],
        [chats.elsewhere, scopeOf(people.james)],
        [chats.direct, { ...scopeOf(people.james), orgId: elsewhere }],
        [chats.direct, scopeOf(people.liam, { moderates: { org: false, content: [cohort] } })],
        [genId("chat"), scopeOf(people.james)],
      ];
      for (const [chatId, scope] of refused) {
        await expect(queries.listMessages(chatId, page, scope)).rejects.toBeInstanceOf(
          NotFoundError,
        );
      }
      const empty = genId("chat");
      await chat(empty, cohort, "group", "open", people.james, [people.james, people.emma]);
      expect(await queries.listMessages(empty, page, scopeOf(people.james))).toEqual({
        rows: [],
        total: 0,
        ...page,
      });
    });
  });

  describe("getMessage", () => {
    it("reads one message in the shape of a row of the message list", async () => {
      const page = await queries.listMessages(
        chats.direct,
        { page: 1, pageSize: 20 },
        scopeOf(people.james),
      );
      for (const row of page.rows) {
        const message = await queries.getMessage(row.id, scopeOf(people.james));
        expect(message).toEqual(row);
        expect(messageDetailSchema.parse(message)).toEqual(message);
      }
    });

    it("shows a message to a moderator of the community who is not in the chat, and to nobody else outside it", async () => {
      const moderator = scopeOf(people.liam, { moderates: { org: false, content: [cohort] } });
      expect(await queries.getMessage(messages.deleted, moderator)).toMatchObject({
        id: messages.deleted,
        body: "",
        viewerReaction: null,
      });

      const refused: [string, CommunityScope][] = [
        [messages.hola, scopeOf(people.emma)],
        [messages.hola, scopeOf(people.liam, { moderates: { org: false, content: [lounge] } })],
        [messages.hola, scopeOf(people.noah, { moderates: { org: true, content: [] } })],
        [messages.elsewhere, scopeOf(people.james)],
        [messages.hola, { ...scopeOf(people.james), orgId: elsewhere }],
        [genId("message"), scopeOf(people.james)],
      ];
      for (const [messageId, scope] of refused) {
        await expect(queries.getMessage(messageId, scope)).rejects.toBeInstanceOf(NotFoundError);
      }
    });
  });

  describe("listBlocks", () => {
    const block = (communityId: string, blocker: string, blocked: string, at: string) =>
      pool.query(
        `insert into blocked_users (org_id, community_id, blocker_org_user_id, blocked_org_user_id, created_at)
         values ($1, $2, $3, $4, $5)`,
        [org, communityId, blocker, blocked, at],
      );
    const blocks = (viewerId: string, communityId = cohort, page = 1, pageSize = 20) =>
      queries.listBlocks(communityId, { page, pageSize }, scopeOf(viewerId));

    beforeAll(async () => {
      await block(cohort, people.james, people.liam, "2026-11-01T09:00:00Z");
      await block(cohort, people.james, people.emma, "2026-11-02T09:00:00Z");
      await block(cohort, people.emma, people.james, "2026-11-03T09:00:00Z");
      await block(lounge, people.james, people.oliver, "2026-11-04T09:00:00Z");
    });

    it("lists the people the caller blocked in the community, newest first, each with their badge", async () => {
      const page = await blocks(people.james);

      expect(page).toMatchObject({ total: 2, page: 1, pageSize: 20 });
      expect(page.rows).toEqual([
        {
          person: {
            id: people.emma,
            firstName: "Emma",
            lastName: null,
            displayName: "Emma",
            headline: null,
            image: null,
            imageAssetId: null,
            team: false,
            roleName: null,
          },
          createdAt: new Date("2026-11-02T09:00:00Z"),
        },
        {
          person: expect.objectContaining({ id: people.liam, team: true, roleName: "Moderator" }),
          createdAt: new Date("2026-11-01T09:00:00Z"),
        },
      ]);
      for (const row of page.rows) {
        expect(blockListItemSchema.parse(row)).toEqual(row);
      }
    });

    it("leaves out blocks of the caller and blocks in another community", async () => {
      expect((await blocks(people.emma)).rows.map((row) => row.person.id)).toEqual([people.james]);
      expect((await blocks(people.james, lounge)).rows.map((row) => row.person.id)).toEqual([
        people.oliver,
      ]);
      expect(await blocks(people.ruby)).toEqual({ rows: [], total: 0, page: 1, pageSize: 20 });
    });

    it("pages in the database and keeps the total past the last page", async () => {
      expect((await blocks(people.james, cohort, 2, 1)).rows.map((row) => row.person.id)).toEqual([
        people.liam,
      ]);
      expect(await blocks(people.james, cohort, 3, 1)).toEqual({
        rows: [],
        total: 2,
        page: 3,
        pageSize: 1,
      });
    });

    it("answers 404 to a caller who is not a member and for another organization", async () => {
      await expect(blocks(people.noah)).rejects.toBeInstanceOf(NotFoundError);
      await expect(blocks(people.james, genId("community"))).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        queries.listBlocks(
          cohort,
          { page: 1, pageSize: 20 },
          { ...scopeOf(people.james), orgId: elsewhere },
        ),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });
});
