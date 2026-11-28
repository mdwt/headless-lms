import type { IdentityRepository, IdentityService, IdentityUnitOfWork } from './ports.js';
import type { User, UserProfile, UserProfileView } from './model.js';
import type {
  MemberActor,
  RequestedOn,
  SessionAdmin,
  UpdateProfileInput,
  UserDetails,
  UserIdsQuery,
} from './ports.js';
import type { CreateUserInput, UpdateUserInput } from './types.js';
import type { Logger } from '../shared/ports.js';
import { noopLogger } from '../shared/logger.js';
import { genId } from '../shared/id.js';
import { ConflictError, NotFoundError } from '../shared/errors.js';
import type { Mailer } from '../shared/mailer.js';
import type { AssetFiles, FileUrls, MemberImageReader } from '../assets/index.js';
import { identityEvents } from './events.js';

export const UNNAMED_MEMBER = 'A member';

function requestedArgs(requestedOn: RequestedOn | undefined): [] | [string, string] {
  return requestedOn ? [requestedOn.orgId, requestedOn.appId] : [];
}

export class IdentityServiceImpl implements IdentityService {
  private readonly repo: IdentityRepository;
  private readonly logger: Logger;
  private readonly uow: IdentityUnitOfWork;
  private readonly mailer: Pick<Mailer, 'send'>;
  private readonly images: MemberImageReader & Pick<AssetFiles, 'syncPublicImages'>;
  private readonly fileUrls: FileUrls;
  private readonly sessions: () => Pick<SessionAdmin, 'confirmEmail'>;

  constructor(input: {
    repo: IdentityRepository;
    logger?: Logger;
    mailer: Mailer;
    uow: IdentityUnitOfWork;
    images: MemberImageReader & Pick<AssetFiles, 'syncPublicImages'>;
    fileUrls: FileUrls;
    sessions: () => Pick<SessionAdmin, 'confirmEmail'>;
  }) {
    this.repo = input.repo;
    this.mailer = input.mailer;
    this.logger = input.logger ?? noopLogger;
    this.uow = input.uow;
    this.images = input.images;
    this.fileUrls = input.fileUrls;
    this.sessions = input.sessions;
  }

  async createUser(input: CreateUserInput): Promise<User> {
    const created = await this.uow.run(async ({ identity, outbox }) => {
      const user = await identity.insertUser(input);
      await outbox.append([identityEvents.userCreated.make({ orgId: '-', data: user })]);
      return user;
    });
    this.logger.info('user created', { userId: created.id });
    return created;
  }

  async linkOrCreateUser(input: CreateUserInput): Promise<User> {
    const existing = await this.repo.findUserByEmail(input.email);
    if (!existing) {
      const id = input.id ?? genId('user');
      return this.createUser({ ...input, id, externalId: id });
    }
    if (existing.externalId !== null) {
      throw new ConflictError('That email already has an account');
    }
    // Existing user without external link, so invited. update the user with the
    // id.
    const linked = await this.uow.run(async ({ identity, outbox }) => {
      const user = await identity.updateUser(existing.id, {
        externalId: existing.id,
        ...(input.firstName !== undefined && { firstName: input.firstName }),
        ...(input.lastName !== undefined && { lastName: input.lastName }),
      });
      await outbox.append([identityEvents.userUpdated.make({ orgId: '-', data: user! })]);
      return user!;
    });
    this.logger.info('user linked to auth account', { userId: linked.id });
    return linked;
  }

  async updateUser(id: string, input: UpdateUserInput): Promise<User> {
    const person = await this.repo.findUserById(id);
    if (!person) {
      throw new NotFoundError('User', id);
    }

    const updated = await this.uow.run(async ({ identity, outbox }) => {
      const user = await identity.updateUser(id, input);
      await outbox.append([identityEvents.userUpdated.make({ orgId: '-', data: user! })]);
      return user!;
    });
    this.logger.info('user updated', { userId: updated.id });
    return updated;
  }

  async getUserByExternalId(externalId: string): Promise<User | null> {
    return this.repo.findUserByExternalId(externalId);
  }

  async getUserByEmail(email: string): Promise<User | null> {
    return this.repo.findUserByEmail(email);
  }

  async getUserById(id: string): Promise<User | null> {
    return this.repo.findUserById(id);
  }

  async getUsersByIds(ids: string[]): Promise<UserDetails[]> {
    const unique = [...new Set(ids)];
    return unique.length > 0 ? this.repo.findUsersByIds(unique) : [];
  }

  async getUsersByEmails(emails: string[]): Promise<User[]> {
    const unique = [...new Set(emails.map((email) => email.toLowerCase()))];
    return unique.length > 0 ? this.repo.findUsersByEmails(unique) : [];
  }

  async assetsInUse(orgId: string, assetIds: string[]): Promise<string[]> {
    return assetIds.length > 0 ? this.repo.assetsInUse(orgId, assetIds) : [];
  }

  async listUserIds(query: UserIdsQuery): Promise<string[]> {
    const ids = [...new Set(query.ids)];
    if (ids.length === 0) {
      return [];
    }
    const search = query.search?.trim();
    return this.repo.findUserIds({
      ids,
      ...(search && { search }),
      ...(query.sort && { sort: query.sort }),
    });
  }

  async sendPasswordReset(input: {
    email: string;
    url: string;
    requestedOn?: RequestedOn;
  }): Promise<void> {
    await this.mailer.send(
      input.email,
      'passwordReset',
      { resetUrl: input.url },
      ...requestedArgs(input.requestedOn),
    );
  }

  async passwordReset(input: {
    authUserId: string;
    email: string;
    requestedOn?: RequestedOn;
  }): Promise<void> {
    await this.sessions().confirmEmail(input.authUserId);
    await this.mailer.send(input.email, 'passwordChanged', {}, ...requestedArgs(input.requestedOn));
  }

  async sendMagicLink(input: {
    email: string;
    url: string;
    requestedOn?: RequestedOn;
  }): Promise<void> {
    await this.mailer.send(
      input.email,
      'magicLink',
      { url: input.url },
      ...requestedArgs(input.requestedOn),
    );
  }

  async profileOf(actor: MemberActor): Promise<UserProfileView> {
    const userId = actor.userId;
    const stored = await this.repo.findProfile(userId);
    if (stored) {
      return this.view(actor.orgId, actor.id, stored);
    }
    const never = new Date(0);
    return {
      userId,
      displayName: null,
      headline: null,
      bio: null,
      imageAssetOrgId: null,
      imageAssetId: null,
      imageUrl: null,
      extra: {},
      createdAt: never,
      updatedAt: never,
    };
  }

  private view(orgId: string, orgUserId: string, profile: UserProfile): UserProfileView {
    const imageAssetId = profile.imageAssetOrgId === orgId ? profile.imageAssetId : null;
    return {
      ...profile,
      imageUrl: imageAssetId ? this.fileUrls.publicImage(orgId, orgUserId, imageAssetId) : null,
    };
  }

  async displayName(userId: string | null): Promise<string> {
    if (userId === null) {
      return UNNAMED_MEMBER;
    }
    const [profile, user] = await Promise.all([
      this.repo.findProfile(userId),
      this.repo.findUserById(userId),
    ]);
    const named = profile?.displayName?.trim();
    if (named) {
      return named;
    }
    const composed = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
    return composed || UNNAMED_MEMBER;
  }

  async updateProfile(patch: UpdateProfileInput, actor: MemberActor): Promise<UserProfileView> {
    const orgId = actor.orgId;
    const userId = actor.userId;
    const orgUserId = actor.id;
    const user = await this.repo.findUserById(userId);
    if (!user) {
      throw new NotFoundError('User', userId);
    }
    if (patch.imageAssetId != null) {
      const owned = await this.images.ownsImage(orgId, patch.imageAssetId, orgUserId);
      if (!owned) {
        this.logger.debug('profile photo refused', {
          userId,
          orgUserId,
          assetId: patch.imageAssetId,
        });
        throw new NotFoundError('Asset', patch.imageAssetId);
      }
    }
    const imageAssetOrgId =
      patch.imageAssetId === undefined ? undefined : patch.imageAssetId === null ? null : orgId;
    const profile = await this.repo.upsertProfile(userId, { ...patch, imageAssetOrgId });
    this.logger.info('profile updated', { userId });
    if (patch.imageAssetId !== undefined) {
      await this.images.syncPublicImages(
        orgId,
        orgUserId,
        profile.imageAssetOrgId === orgId && profile.imageAssetId ? [profile.imageAssetId] : [],
      );
    }
    return this.view(orgId, orgUserId, profile);
  }
}
