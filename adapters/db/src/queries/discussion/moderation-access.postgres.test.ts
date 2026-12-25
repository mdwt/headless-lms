import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  commentsQueryAccess,
  createPostFileUrls,
  flagsQueryAccess,
  postsQueryAccess,
  type CommentsQueries,
  type FlagsQueries,
  type PostsQueries,
} from "@headless-lms/core/discussion";
import { contentQueryAccess, type ContentQueries } from "@headless-lms/core/content";
import { entitlementsQueryAccess, type EntitlementsQueries } from "@headless-lms/core/entitlements";
import { actorWith } from "@headless-lms/core/organizations";
import type { Actor } from "@headless-lms/core/shared/actor";
import { ForbiddenError, NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { guardQueries, type GuardedQueries } from "@headless-lms/core/shared/queries";
import { DrizzleContentQueries } from "../content.js";
import { DrizzleCommentsQueries } from "./comments.js";
import { DrizzleFlagsQueries } from "./flags.js";
import { DrizzlePostsQueries } from "./posts.js";
import {
  communityFixture,
  fileUrls,
  links,
  roles,
  type CommunityFixture,
} from "./testing.js";
import { DrizzleEntitlementsQueries } from "../entitlements.js";
import { categoryLists } from "../testing.js";

const url = process.env.TEST_DATABASE_URL;

type Outcome = "shown" | "not found" | "forbidden";

describe.skipIf(!url)("who reads a community's moderation and membership, on Postgres", () => {
  let fixture: CommunityFixture;
  let content: GuardedQueries<ContentQueries>;
  let posts: GuardedQueries<PostsQueries>;
  let flags: GuardedQueries<FlagsQueries>;
  let comments: GuardedQueries<CommentsQueries>;
  let entitlements: GuardedQueries<EntitlementsQueries>;
  const cohort = genId("community");
  const lounge = genId("space");
  const welcome = genId("post");
  const people = {
    sarah: genId("orgUser"),
    reader: genId("orgUser"),
    moderatorMember: genId("orgUser"),
    moderatorOnly: genId("orgUser"),
    member: genId("orgUser"),
    neither: genId("orgUser"),
  };
  const page = { page: 1, pageSize: 20 };
  const reads = ["communities:read"] as const;
  const moderates = ["communities:moderate"] as const;
  const actors = (): Record<string, Actor> => {
    const orgId = fixture.org;
    return {
      reads: actorWith({ id: people.reader, orgId, content: { [cohort]: [...reads] } }),
      "moderates and is a member": actorWith({
        id: people.moderatorMember,
        orgId,
        content: { [cohort]: [...moderates] },
      }),
      "moderates only": actorWith({
        id: people.moderatorOnly,
        orgId,
        content: { [cohort]: [...moderates] },
      }),
      "member only": actorWith({ id: people.member, orgId }),
      neither: actorWith({ id: people.neither, orgId }),
    };
  };

  async function outcome(read: () => Promise<unknown>): Promise<Outcome> {
    try {
      await read();
      return "shown";
    } catch (err) {
      if (err instanceof NotFoundError) {
        return "not found";
      }
      if (err instanceof ForbiddenError) {
        return "forbidden";
      }
      throw err;
    }
  }

  beforeAll(async () => {
    fixture = await communityFixture(url!);
    const db = fixture.db;
    content = guardQueries<ContentQueries>(
      new DrizzleContentQueries(db, { roles, fileUrls, links, categoryLists, logger: noopLogger }),
      contentQueryAccess,
    );
    posts = guardQueries<PostsQueries>(
      new DrizzlePostsQueries(db, {
        roles,
        fileUrls,
        files: createPostFileUrls({ fileUrls, links }),
        bodies: { parse: (body) => ({ text: body, mentions: [], assetIds: [] }) },
      }),
      postsQueryAccess,
    );
    flags = guardQueries<FlagsQueries>(
      new DrizzleFlagsQueries(db, { roles, fileUrls, links }),
      flagsQueryAccess,
    );
    comments = guardQueries<CommentsQueries>(
      new DrizzleCommentsQueries(db, { roles, fileUrls }),
      commentsQueryAccess,
    );
    entitlements = guardQueries<EntitlementsQueries>(
      new DrizzleEntitlementsQueries(db, { roles, fileUrls }),
      entitlementsQueryAccess,
    );

    for (const [name, id] of Object.entries(people)) {
      await fixture.person(id, name.toLowerCase(), [name, null]);
    }
    await fixture.community(cohort, "Cohort");
    await fixture.space(lounge, cohort, "Lounge");
    await fixture.role(people.sarah, "owner");
    await fixture.role(people.moderatorMember, "moderator", cohort);
    await fixture.role(people.moderatorOnly, "moderator", cohort);
    await fixture.grant(people.moderatorMember, cohort);
    await fixture.grant(people.member, cohort);
    await fixture.post(welcome, cohort, lounge, people.member, { title: "Welcome" });
    await fixture.comment(genId("comment"), welcome, cohort, people.member, "Hola a todos");
    await fixture.pool.query(
      `insert into post_flags (org_id, id, post_id, org_user_id, reason)
       values ($1, $2, $3, $4, 'spam')`,
      [fixture.org, genId("postFlag"), welcome, people.moderatorMember],
    );
  });

  afterAll(async () => {
    await fixture?.close();
  });

  it("opens a community and everything in it to members only, moderators included", async () => {
    const seen: Record<string, Record<string, Outcome>> = {};
    for (const [who, actor] of Object.entries(actors())) {
      seen[who] = {
        community: await outcome(() => content.getCommunity(cohort, actor)),
        spaces: await outcome(() => content.listSpaces(cohort, actor)),
        posts: await outcome(async () => {
          const found = await posts.listPosts(cohort, page, actor);
          if (found.rows.length === 0) {
            throw new NotFoundError("Post", welcome);
          }
        }),
        post: await outcome(() => posts.getPost(welcome, actor)),
        comments: await outcome(() => comments.listPostComments(welcome, page, actor)),
        flags: await outcome(() => flags.listFlags(cohort, page, actor)),
        members: await outcome(() => entitlements.listCommunityMembers(cohort, page, actor)),
      };
    }
    const all = (value: Outcome, flagged: Outcome = value) => ({
      community: value,
      spaces: value,
      posts: value,
      post: value,
      comments: value,
      flags: flagged,
      members: value,
    });

    expect(seen).toEqual({
      reads: all("shown", "forbidden"),
      "moderates and is a member": all("shown"),
      "moderates only": all("not found"),
      "member only": all("shown", "forbidden"),
      neither: all("not found", "forbidden"),
    });
  });

  it("lists the flags of a community to a moderator who is a member", async () => {
    const found = await flags.listFlags(cohort, page, actors()["moderates and is a member"]!);

    expect(found.rows.map((row) => row.type)).toEqual(["post"]);
  });
});
