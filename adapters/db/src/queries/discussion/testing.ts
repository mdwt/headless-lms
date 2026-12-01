import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { createSignedFileUrls } from "@headless-lms/core/assets";
import {
  DEFAULT_ROLES,
  orgRoleSet,
  type OrganizationServiceImpl,
} from "@headless-lms/core/organizations";
import type { Actor } from "@headless-lms/core/shared/actor";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../../migrate.js";
import { fileUrls, organizationsOn } from "../../repositories/testing.js";

export { fileUrls };

export const roles = orgRoleSet(DEFAULT_ROLES);

export const signed = createSignedFileUrls(
  {
    presignDownload: async ({ key, downloadFilename }) =>
      `https://files.test/${key}${downloadFilename ? `?download=${downloadFilename}` : ""}`,
  },
  300,
);

export type PostStatusName = "draft" | "scheduled" | "pending" | "published" | "removed";

export interface PostFixture {
  status?: PostStatusName;
  title?: string;
  body?: string;
  topicId?: string;
  coverAssetId?: string;
  pinned?: boolean;
  publishedAt?: string;
  createdAt?: string;
  removedBy?: string;
}

export interface CommunityFixture {
  pool: pg.Pool;
  db: NodePgDatabase;
  organizations: OrganizationServiceImpl;
  org: string;
  elsewhere: string;
  actorOf(orgUserId: string, orgId?: string): Promise<Actor>;
  person(
    orgUserId: string,
    name: string,
    names: [string | null, string | null],
    options?: { orgId?: string; status?: "active" | "invited"; displayName?: string },
  ): Promise<void>;
  role(orgUserId: string, roleKey: string, on?: string): Promise<void>;
  community(id: string, title: string, options?: { orgId?: string; status?: string }): Promise<void>;
  grant(orgUserId: string, communityId: string, orgId?: string): Promise<void>;
  space(
    id: string,
    communityId: string,
    name: string,
    accessRule?: "all_members" | "by_request" | "by_invite",
    orgId?: string,
  ): Promise<void>;
  place(spaceId: string, communityId: string, orgUserId: string): Promise<void>;
  topic(id: string, spaceId: string, name: string): Promise<void>;
  asset(
    id: string,
    uploadedBy: string,
    file: { kind: string; filename: string; contentType: string; status?: "ready" | "pending" },
  ): Promise<void>;
  post(
    id: string,
    communityId: string,
    spaceId: string,
    orgUserId: string,
    fields?: PostFixture,
    orgId?: string,
  ): Promise<void>;
  comment(
    id: string,
    postId: string,
    communityId: string,
    orgUserId: string,
    body: string,
    status?: "pending" | "published" | "removed",
  ): Promise<void>;
  close(): Promise<void>;
}

export async function communityFixture(url: string): Promise<CommunityFixture> {
  await runMigrations(url);
  const pool = new pg.Pool({ connectionString: url });
  const db = drizzle(pool);
  const organizations = organizationsOn(db, DEFAULT_ROLES);
  const org = genId("organization");
  const elsewhere = genId("organization");
  const run = genId("user").slice(-8).toLowerCase();
  const creator = genId("user");
  let seq = 0;

  await pool.query("insert into users (id, email) values ($1, $2)", [creator, `${creator}@test`]);
  for (const [id, name] of [
    [org, "Spanish in 90 Days"],
    [elsewhere, "Glass School"],
  ] as const) {
    await pool.query(
      "insert into organizations (id, name, slug, created_by) values ($1, $2, $1, $3)",
      [id, name, creator],
    );
  }

  return {
    pool,
    db,
    organizations,
    org,
    elsewhere,
    async actorOf(orgUserId, orgId = org) {
      const actor = await organizations.actorFor(orgId, orgUserId);
      if (!actor) {
        throw new Error(`no actor for ${orgUserId}`);
      }
      return actor;
    },
    async person(orgUserId, name, names, options = {}) {
      const userId = genId("user");
      await pool.query(
        "insert into users (id, email, first_name, last_name) values ($1, $2, $3, $4)",
        [userId, `${name}.${run}@example.com`, names[0], names[1]],
      );
      await pool.query(
        "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, $4)",
        [options.orgId ?? org, orgUserId, userId, options.status ?? "active"],
      );
      if (options.displayName !== undefined) {
        await pool.query("insert into user_profiles (user_id, display_name) values ($1, $2)", [
          userId,
          options.displayName,
        ]);
      }
    },
    async role(orgUserId, roleKey, on) {
      await pool.query(
        `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
         values ($1, $2, $3, $4, $5, $6, 'system')`,
        [org, genId("roleAssignment"), orgUserId, roleKey, on ?? null, on ? "community" : null],
      );
    },
    async community(id, title, options = {}) {
      const orgId = options.orgId ?? org;
      await pool.query(
        "insert into content_items (org_id, id, type) values ($1, $2, 'community')",
        [orgId, id],
      );
      await pool.query(
        "insert into communities (org_id, id, title, slug, status) values ($1, $2, $3, $2, $4)",
        [orgId, id, title, options.status ?? "published"],
      );
    },
    async grant(orgUserId, communityId, orgId = org) {
      await pool.query(
        `insert into entitlements (org_id, id, org_user_id, content_id, status, source)
         values ($1, $2, $3, $4, 'active', 'manual')`,
        [orgId, genId("entitlement"), orgUserId, communityId],
      );
    },
    async space(id, communityId, name, accessRule = "all_members", orgId = org) {
      seq += 1;
      await pool.query(
        "insert into spaces (org_id, id, community_id, name, seq, access_rule) values ($1, $2, $3, $4, $5, $6)",
        [orgId, id, communityId, name, seq, accessRule],
      );
    },
    async place(spaceId, communityId, orgUserId) {
      await pool.query(
        `insert into space_members (org_id, id, community_id, space_id, org_user_id, status, source)
         values ($1, $2, $3, $4, $5, 'active', 'manual')`,
        [org, genId("spaceMember"), communityId, spaceId, orgUserId],
      );
    },
    async topic(id, spaceId, name) {
      seq += 1;
      await pool.query(
        "insert into space_topics (org_id, id, space_id, name, seq) values ($1, $2, $3, $4, $5)",
        [org, id, spaceId, name, seq],
      );
    },
    async asset(id, uploadedBy, file) {
      await pool.query(
        `insert into assets (org_id, id, key, kind, source, filename, content_type, size, status, uploaded_by)
         values ($1, $2, $3, $4, 'member', $5, $6, 1200, $7, $8)`,
        [
          org,
          id,
          `uploads/${id}`,
          file.kind,
          file.filename,
          file.contentType,
          file.status ?? "ready",
          uploadedBy,
        ],
      );
    },
    async post(id, communityId, spaceId, orgUserId, fields = {}, orgId = org) {
      const status = fields.status ?? "published";
      const createdAt = fields.createdAt ?? "2026-11-01T09:00:00Z";
      await pool.query(
        `insert into posts (org_id, id, community_id, space_id, org_user_id, topic_id, title, body,
           cover_asset_id, status, scheduled_at, published_at, removed_by, pinned, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          orgId,
          id,
          communityId,
          spaceId,
          orgUserId,
          fields.topicId ?? null,
          fields.title ?? "Hola",
          fields.body ?? "Buenos días",
          fields.coverAssetId ?? null,
          status,
          status === "scheduled" ? "2030-01-01T09:00:00Z" : null,
          status === "published" || status === "removed"
            ? (fields.publishedAt ?? createdAt)
            : null,
          fields.removedBy ?? null,
          fields.pinned ?? false,
          createdAt,
        ],
      );
    },
    async comment(id, postId, communityId, orgUserId, body, status = "published") {
      await pool.query(
        `insert into comments (org_id, id, post_id, community_id, org_user_id, body, status)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [org, id, postId, communityId, orgUserId, body, status],
      );
    },
    async close() {
      await pool.end();
    },
  };
}
