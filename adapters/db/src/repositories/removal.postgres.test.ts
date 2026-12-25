import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPostFileUrls,
  postsQueryAccess,
  type PostsQueries,
} from "@headless-lms/core/discussion";
import { postListItemSchema } from "@headless-lms/core/schemas";
import { genId } from "@headless-lms/core/shared/id";
import { guardQueries } from "@headless-lms/core/shared/queries";
import { DrizzlePostsQueries } from "../queries/discussion/posts.js";
import {
  communityFixture,
  fileUrls,
  links,
  roles,
  type CommunityFixture,
} from "../queries/discussion/testing.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("removing a person and deleting an organization on Postgres", () => {
  let fixture: CommunityFixture;
  const people = { sarah: genId("orgUser"), james: genId("orgUser"), emma: genId("orgUser") };
  const community = genId("community");
  const space = genId("space");
  const topic = genId("topic");
  const photo = genId("asset");
  const post = genId("post");
  const comment = genId("comment");
  const removedComment = genId("comment");
  const chat = genId("chat");
  const message = genId("message");
  const course = genId("course");
  const module = genId("module");
  const activity = genId("activity");
  const download = genId("download");
  const event = genId("event");
  const bundle = genId("bundle");
  const entitlement = genId("entitlement");
  const automation = genId("automation");
  const credential = genId("credential");
  const notification = genId("notification");

  const sql = (text: string, values: unknown[] = []) => fixture.pool.query(text, values);
  const userOf = async (orgUserId: string) =>
    (await sql("select user_id from org_users where id = $1", [orgUserId])).rows[0]!
      .user_id as string;

  beforeAll(async () => {
    fixture = await communityFixture(url!);
    const org = fixture.org;
    await fixture.person(people.sarah, "sarah", ["Sarah", "Jones"]);
    await fixture.person(people.james, "james", ["James", "Smith"]);
    await fixture.person(people.emma, "emma", ["Emma", "Brown"]);
    await fixture.role(people.sarah, "owner");
    await fixture.community(community, "Spring cohort");
    for (const person of Object.values(people)) {
      await fixture.grant(person, community);
    }
    await fixture.space(space, community, "Practice", "by_request");
    await fixture.place(space, community, people.james);
    await fixture.place(space, community, people.emma);
    await fixture.topic(topic, space, "Grammar");
    await fixture.asset(photo, people.james, {
      kind: "image",
      filename: "me.png",
      contentType: "image/png",
    });
    await fixture.post(post, community, space, people.james, { topicId: topic });
    await fixture.comment(comment, post, community, people.james, "Hola James");
    await fixture.comment(removedComment, post, community, people.emma, "Spam", "removed");
    await sql("update comments set removed_by = $2 where id = $1", [removedComment, people.james]);
    await sql(
      `insert into chats (org_id, id, community_id, kind, created_by, locked_at, locked_by)
       values ($1, $2, $3, 'direct', $4, now(), $4)`,
      [org, chat, community, people.james],
    );
    await sql(
      `insert into chat_users (org_id, community_id, chat_id, org_user_id)
       values ($1, $2, $3, $4), ($1, $2, $3, $5)`,
      [org, community, chat, people.james, people.emma],
    );
    await sql(
      `insert into messages (org_id, id, community_id, chat_id, org_user_id, body)
       values ($1, $2, $3, $4, $5, 'Hello Emma')`,
      [org, message, community, chat, people.james],
    );
    await sql(
      `insert into message_attachments (org_id, community_id, message_id, asset_id)
       values ($1, $2, $3, $4)`,
      [org, community, message, photo],
    );
    await sql(
      `insert into message_reactions (org_id, community_id, message_id, org_user_id, emoji)
       values ($1, $2, $3, $4, 'x')`,
      [org, community, message, people.emma],
    );
    await sql(
      `insert into message_flags (org_id, id, community_id, message_id, org_user_id)
       values ($1, $2, $3, $4, $5)`,
      [org, genId("messageFlag"), community, message, people.emma],
    );
    await sql(
      `insert into blocked_users (org_id, community_id, blocker_org_user_id, blocked_org_user_id)
       values ($1, $2, $3, $4)`,
      [org, community, people.emma, people.sarah],
    );
    await sql(
      `insert into post_reactions (org_id, post_id, org_user_id, emoji) values ($1, $2, $3, 'x')`,
      [org, post, people.emma],
    );
    await sql(`insert into post_bookmarks (org_id, post_id, org_user_id) values ($1, $2, $3)`, [
      org,
      post,
      people.emma,
    ]);
    await sql(`insert into post_flags (org_id, id, post_id, org_user_id) values ($1, $2, $3, $4)`, [
      org,
      genId("postFlag"),
      post,
      people.emma,
    ]);
    await sql(
      `insert into comment_reactions (org_id, comment_id, org_user_id, emoji) values ($1, $2, $3, 'x')`,
      [org, comment, people.emma],
    );
    await sql(
      `insert into comment_flags (org_id, id, comment_id, org_user_id) values ($1, $2, $3, $4)`,
      [org, genId("commentReport"), comment, people.emma],
    );
    await sql(
      `insert into mentions (org_id, item_type, item_id, org_user_id) values ($1, 'post', $2, $3)`,
      [org, post, people.emma],
    );
    await sql(
      `insert into subscriptions (org_id, org_user_id, item_type, item_id, state)
       values ($1, $2, 'post', $3, 'following')`,
      [org, people.emma, post],
    );
    await sql(
      `insert into asset_usage_reports (org_id, host, day, videos, stored_seconds, stored_bytes)
       values ($1, 'cloudflare', '2026-12-22', 1, 780, 1503238553)`,
      [org],
    );
    await sql(
      `insert into digest_runs (org_id, community_id, last_due_at) values ($1, $2, now())`,
      [org, community],
    );
    await sql("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      org,
      course,
    ]);
    await sql("insert into courses (org_id, id, title, slug) values ($1, $2, 'Basics', $2)", [
      org,
      course,
    ]);
    await sql(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'One', 0)",
      [org, module, course],
    );
    await sql(
      "insert into activities (org_id, id, module_id, course_id, seq) values ($1, $2, $3, $4, 0)",
      [org, activity, module, course],
    );
    await sql(
      "insert into activity_assets (org_id, id, activity_id, asset_id) values ($1, $2, $3, $4)",
      [org, genId("activityAsset"), activity, photo],
    );
    await sql(
      `insert into comments (org_id, id, activity_id, org_user_id, body) values ($1, $2, $3, $4, 'On the lesson')`,
      [org, genId("comment"), activity, people.james],
    );
    await sql("insert into content_items (org_id, id, type) values ($1, $2, 'download')", [
      org,
      download,
    ]);
    await sql("insert into downloads (org_id, id, title, slug) values ($1, $2, 'Sheets', $2)", [
      org,
      download,
    ]);
    await sql(
      "insert into download_assets (org_id, id, download_id, asset_id) values ($1, $2, $3, $4)",
      [org, genId("downloadAsset"), download, photo],
    );
    await sql("insert into content_items (org_id, id, type) values ($1, $2, 'event')", [
      org,
      event,
    ]);
    await sql(
      `insert into events (org_id, id, title, starts_at, ends_at, time_zone)
       values ($1, $2, 'Live', now(), now() + interval '1 hour', 'UTC')`,
      [org, event],
    );
    await sql("insert into event_assets (org_id, id, event_id, asset_id) values ($1, $2, $3, $4)", [
      org,
      genId("eventAsset"),
      event,
      photo,
    ]);
    await sql(
      "insert into space_links (org_id, id, space_id, content_id) values ($1, $2, $3, $4)",
      [org, genId("spaceLink"), space, course],
    );
    await sql("insert into bundles (org_id, id, name) values ($1, $2, 'All access')", [
      org,
      bundle,
    ]);
    await sql("insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)", [
      org,
      bundle,
      course,
    ]);
    await sql(
      `insert into entitlements (org_id, id, org_user_id, content_id, status, source)
       values ($1, $2, $3, $4, 'active', 'manual')`,
      [org, entitlement, people.emma, course],
    );
    await sql(
      "insert into entitlement_expiry_notices (org_id, entitlement_id, expires_at) values ($1, $2, now())",
      [org, entitlement],
    );
    await sql(
      `insert into entitlement_ending_soon_notices (org_id, entitlement_id, community_id, expires_at)
       values ($1, $2, $3, now())`,
      [org, entitlement, community],
    );
    await sql(
      `insert into progress_records (org_id, id, org_user_id, target_type, target_id)
       values ($1, $2, $3, 'activity', $5), ($1, $4, $6, 'activity', $5)`,
      [org, genId("progress"), people.james, genId("progress"), activity, people.emma],
    );
    await sql(
      `insert into apps (org_id, id, name, slug, domain, courses, community)
       values ($1, $2, 'Academy', 'academy', $3, true, true)`,
      [org, genId("app"), `https://${org.toLowerCase()}.test`],
    );
    await sql(
      `insert into invites (org_id, id, email, status, invited_by)
       values ($1, $2, 'ivy@example.com', 'pending', $3)`,
      [org, genId("invite"), await userOf(people.sarah)],
    );
    await sql(
      `insert into org_roles (org_id, id, key, name, base, permissions)
       values ($1, $2, 'host', 'Host', 'moderator', '{}')`,
      [org, genId("orgRole")],
    );
    await sql(
      `insert into settings (org_id, namespace, scope_id) values ($1, 'organizations', $1)`,
      [org],
    );
    await sql(
      `insert into automations (org_id, id, name, actions, triggers)
       values ($1, $2, 'Welcome', '[]', '{}')`,
      [org, automation],
    );
    await sql(
      `insert into automation_runs (org_id, id, automation_id, trigger, event_id, event, status, started_at)
       values ($1, $2, $3, 'x', 'evt', '{}', 'completed', now())`,
      [org, genId("automationRun"), automation],
    );
    await sql(`insert into credentials (org_id, id, ciphertext) values ($1, $2, 'secret')`, [
      org,
      credential,
    ]);
    await sql(
      `insert into connections (org_id, id, integration_id, credential_ref) values ($1, $2, 'slack', $3)`,
      [org, genId("connection"), credential],
    );
    const james = await userOf(people.james);
    const emma = await userOf(people.emma);
    await sql(
      `insert into notifications (org_id, id, user_id, type, scope, reasons, matched_reason, category, display, in_app)
       values ($1, $2, $3, 'mention', 'org', '{mentioned}', 'mentioned', 'mentions', '{}', true)`,
      [org, notification, emma],
    );
    await sql(
      `insert into notification_deliveries (org_id, id, notification_id, channel) values ($1, $2, $3, 'email')`,
      [org, genId("notificationDelivery"), notification],
    );
    await sql(
      `insert into notification_settings (org_id, id, user_id, category, channel, enabled)
       values ($1, $2, $3, 'mentions', 'email', false)`,
      [org, genId("notificationSetting"), emma],
    );
    await sql(
      `insert into devices (org_id, id, user_id, provider, token) values ($1, $2, $3, 'fcm', $2)`,
      [org, genId("device"), emma],
    );
    await sql(
      `insert into user_profiles (user_id, image_asset_org_id, image_asset_id) values ($1, $2, $3)`,
      [james, org, photo],
    );
  });

  afterAll(async () => {
    await fixture?.close();
  });

  it("removes a person who wrote, moderated and chatted, and keeps what they wrote with no author", async () => {
    const org = fixture.org;
    const queries = guardQueries<PostsQueries>(
      new DrizzlePostsQueries(fixture.db, {
        roles,
        fileUrls,
        files: createPostFileUrls({ fileUrls, links }),
        bodies: { parse: (body) => ({ text: body, mentions: [], assetIds: [] }) },
      }),
      postsQueryAccess,
    );

    await fixture.organizations.removePerson(people.james, await fixture.actorOf(people.sarah));

    const left = async (text: string) => (await sql(text, [org])).rows;
    expect(await left("select id from org_users where org_id = $1 order by id")).toEqual(
      [people.sarah, people.emma].sort().map((id) => ({ id })),
    );
    expect(await left("select org_user_id from posts where org_id = $1")).toEqual([
      { org_user_id: null },
    ]);
    expect(
      await left(
        "select org_user_id, removed_by from comments where org_id = $1 and post_id is not null order by body",
      ),
    ).toEqual([
      { org_user_id: null, removed_by: null },
      { org_user_id: people.emma, removed_by: null },
    ]);
    expect(await left("select org_user_id from messages where org_id = $1")).toEqual([
      { org_user_id: null },
    ]);
    expect(await left("select created_by, locked_by from chats where org_id = $1")).toEqual([
      { created_by: null, locked_by: null },
    ]);
    expect(await left("select org_user_id from progress_records where org_id = $1")).toEqual([
      { org_user_id: people.emma },
    ]);

    const page = await queries.listPosts(
      community,
      { page: 1, pageSize: 20 },
      await fixture.actorOf(people.emma),
    );
    expect(page.rows.map((item) => [item.id, item.orgUserId, item.author])).toEqual([
      [post, null, null],
    ]);
    expect(postListItemSchema.parse(page.rows[0])).toMatchObject({ author: null });
  });

  it("deletes the organization and leaves no row of it in any table", async () => {
    const org = fixture.org;
    const tables = (
      await sql(
        `select table_name from information_schema.columns
         where table_schema = 'public' and column_name = 'org_id' and table_name <> 'event_outbox'
         order by table_name`,
      )
    ).rows.map((row) => row.table_name as string);
    const counts = async () =>
      Object.fromEntries(
        await Promise.all(
          tables.map(async (table) => [
            table,
            Number(
              (await sql(`select count(*) from "${table}" where org_id = $1`, [org])).rows[0]!
                .count,
            ),
          ]),
        ),
      ) as Record<string, number>;

    const before = await counts();
    expect(Object.entries(before).filter(([, count]) => count === 0)).toEqual([]);

    const deleted = await fixture.organizations.deleteOrganization(org);
    expect(deleted.id).toBe(org);

    expect(Object.entries(await counts()).filter(([, count]) => count > 0)).toEqual([]);
    expect((await sql("select id from organizations where id = $1", [org])).rows).toEqual([]);
    const james = await sql(
      "select image_asset_org_id, image_asset_id from user_profiles where image_asset_id = $1",
      [photo],
    );
    expect(james.rows).toEqual([]);
    expect(
      (
        await sql("select type from event_outbox where org_id = $1 and type = $2", [
          org,
          "organization.deleted",
        ])
      ).rows,
    ).toEqual([{ type: "organization.deleted" }]);
    expect(
      (await sql("select id from organizations where id = $1", [fixture.elsewhere])).rows,
    ).toHaveLength(1);
  });
});
