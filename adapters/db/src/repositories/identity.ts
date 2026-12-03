// identity — Drizzle repository (implements the core outbound port).
//
// The person only. A person's link to an organization lives in the
// organizations context (`org_users`), not here.
import { eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
  IdentityRepository,
  NewDevice,
  ProfilePatch,
  SettingKey,
} from "@headless-lms/core/identity";
import type {
  AssetUse,
  CreateUserInput,
  DeviceView,
  Logger,
  StoredSetting,
  UpdateUserInput,
  User,
  UserProfile,
} from "@headless-lms/core/types";
import { userProfiles, users } from "../schema/identity.js";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { translateDbErrors } from "../sql/pg-errors.js";
import { assetUses, assetsInUse } from "./identity/users.js";
import { applySettings, findSettings, findSwitchedOn } from "./identity/settings.js";
import {
  deleteDevices,
  deleteOwnDevice,
  findDevices,
  findUsersWithDevices,
  upsertDevice,
} from "./identity/devices.js";

export class DrizzleIdentityRepository implements IdentityRepository {
  constructor(
    private readonly db: NodePgDatabase,
    private readonly logger: Logger = noopLogger,
  ) {}

  async insertUser(input: CreateUserInput): Promise<User> {
    const [row] = await this.db
      .insert(users)
      .values({
        id: input.id,
        externalId: input.externalId ?? null,
        email: input.email,
        firstName: input.firstName ?? null,
        lastName: input.lastName ?? null,
      })
      .returning();
    if (!row) {
      throw new Error("failed to insert user");
    }
    return row;
  }

  async updateUser(id: string, input: UpdateUserInput): Promise<User | null> {
    // An empty patch would be an UPDATE with no SET — read the row back instead.
    if (Object.keys(input).length === 0) {
      return this.findUserById(id);
    }
    const [row] = await this.db.update(users).set(input).where(eq(users.id, id)).returning();
    return row ?? null;
  }

  async findUserById(id: string): Promise<User | null> {
    const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return row ?? null;
  }

  async findUserByExternalId(externalId: string): Promise<User | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(eq(users.externalId, externalId))
      .limit(1);
    return row ?? null;
  }

  // Case-insensitive: the address comes from whatever an admin typed into an
  // invite, the row from whatever the auth provider stored.
  async findUserByEmail(email: string): Promise<User | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = lower(${email})`)
      .limit(1);
    return row ?? null;
  }

  async findDisplayNames(userIds: string[]): Promise<Record<string, string>> {
    const result = await this.db.execute<{ id: string; name: string }>(sql`
      select u.id,
        coalesce(
          nullif(regexp_replace(up.display_name, '^\\s+|\\s+$', '', 'g'), ''),
          nullif(concat_ws(' ', nullif(u.first_name, ''), nullif(u.last_name, '')), '')
        ) as name
      from users u
      left join user_profiles up on up.user_id = u.id
      where u.id = any(${sql.param(userIds)}::text[])
    `);
    return Object.fromEntries(
      result.rows.flatMap((row) => (row.name === null ? [] : [[row.id, row.name]])),
    );
  }

  assetsInUse(orgId: string, assetIds: string[]): Promise<string[]> {
    return assetsInUse(this.db, orgId, assetIds);
  }

  assetUses(orgId: string, assetId: string): Promise<AssetUse[]> {
    return assetUses(this.db, orgId, assetId);
  }

  async findProfile(userId: string): Promise<UserProfile | null> {
    const [row] = await this.db
      .select()
      .from(userProfiles)
      .where(eq(userProfiles.userId, userId))
      .limit(1);
    return row ?? null;
  }

  async upsertProfile(userId: string, patch: ProfilePatch): Promise<UserProfile> {
    const existing = await this.findProfile(userId);
    if (!existing) {
      const [row] = await this.db
        .insert(userProfiles)
        .values({
          userId,
          displayName: patch.displayName ?? null,
          headline: patch.headline ?? null,
          bio: patch.bio ?? null,
          imageAssetOrgId: patch.imageAssetOrgId ?? null,
          imageAssetId: patch.imageAssetId ?? null,
          extra: patch.extra ?? {},
        })
        .returning();
      if (!row) {
        throw new Error("failed to insert profile");
      }
      return row;
    }
    const set: Record<string, unknown> = { updatedAt: new Date() };
    if (patch.displayName !== undefined) {
      set.displayName = patch.displayName;
    }
    if (patch.headline !== undefined) {
      set.headline = patch.headline;
    }
    if (patch.bio !== undefined) {
      set.bio = patch.bio;
    }
    if (patch.imageAssetOrgId !== undefined) {
      set.imageAssetOrgId = patch.imageAssetOrgId;
      set.imageAssetId = patch.imageAssetId;
    }
    if (patch.extra !== undefined) {
      set.extra = patch.extra;
    }
    const [row] = await this.db
      .update(userProfiles)
      .set(set)
      .where(eq(userProfiles.userId, userId))
      .returning();
    if (!row) {
      throw new Error("failed to update profile");
    }
    return row;
  }

  findSettings(
    orgId: string,
    userIds: string[],
    communityId: string | null,
    categories: string[] | null,
  ): Promise<(StoredSetting & { userId: string })[]> {
    return findSettings(this.db, orgId, userIds, communityId, categories);
  }

  applySettings(
    orgId: string,
    userId: string,
    upserts: (SettingKey & { enabled: boolean })[],
    deletes: SettingKey[],
    at: Date,
  ): Promise<void> {
    return applySettings(this.db, this.logger, orgId, userId, upserts, deletes, at);
  }

  findSwitchedOn(
    orgId: string,
    communityId: string,
    category: string,
    spaceId: string | null,
  ): Promise<string[]> {
    return findSwitchedOn(this.db, orgId, communityId, category, spaceId);
  }

  upsertDevice(orgId: string, device: NewDevice, at: Date): Promise<DeviceView> {
    return upsertDevice(this.db, this.logger, orgId, device, at);
  }

  findDevices(orgId: string, userId: string, since: Date | null): Promise<DeviceView[]> {
    return findDevices(this.db, orgId, userId, since);
  }

  findUsersWithDevices(orgId: string, userIds: string[], since: Date): Promise<string[]> {
    return findUsersWithDevices(this.db, orgId, userIds, since);
  }

  deleteOwnDevice(orgId: string, userId: string, deviceId: string): Promise<boolean> {
    return deleteOwnDevice(this.db, orgId, userId, deviceId);
  }

  deleteDevices(orgId: string, deviceIds: string[]): Promise<void> {
    return deleteDevices(this.db, orgId, deviceIds);
  }
}
translateDbErrors(DrizzleIdentityRepository);
