import { describe, it, expect, vi } from 'vitest';
import { IdentityServiceImpl } from './service.js';
import { ConflictError, NotFoundError } from '../shared/errors.js';
import type { MemberImageReader } from '../assets/index.js';
import { createFileUrls } from '../assets/index.js';
import type { IdentityRepository, IdentityUnitOfWork } from './ports.js';
import type { User } from './model.js';
import type { NewDomainEvent } from '../shared/ports.js';
import { actorWith } from '../organizations/index.js';
import type { Mailer } from '../shared/mailer.js';

function memberOf(userId: string, orgUserId: string, orgId: string) {
  return { ...actorWith({ id: orgUserId, orgId }), userId };
}

const PROVISIONED: User = {
  id: 'usr_invited',
  externalId: null,
  email: 'invited@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
};

function fakeRepo(over?: Partial<IdentityRepository>): IdentityRepository {
  return {
    insertUser: vi
      .fn()
      .mockImplementation((input) =>
        Promise.resolve({ ...PROVISIONED, ...input, externalId: input.externalId ?? null }),
      ),
    updateUser: vi
      .fn()
      .mockImplementation((id, input) => Promise.resolve({ ...PROVISIONED, id, ...input })),
    findUserById: vi.fn().mockResolvedValue(null),
    findUserByExternalId: vi.fn().mockResolvedValue(null),
    findUserByEmail: vi.fn().mockResolvedValue(null),
    findUsersByIds: vi.fn().mockResolvedValue([]),
    findUsersByEmails: vi.fn().mockResolvedValue([]),
    assetsInUse: vi.fn().mockResolvedValue([]),
    findUserIds: vi.fn().mockResolvedValue([]),
    findProfile: vi.fn().mockResolvedValue(null),
    upsertProfile: vi.fn().mockImplementation((userId, patch) =>
      Promise.resolve({
        userId,
        displayName: patch.displayName ?? null,
        headline: patch.headline ?? null,
        bio: patch.bio ?? null,
        imageAssetOrgId: patch.imageAssetOrgId ?? null,
        imageAssetId: patch.imageAssetId ?? null,
        extra: patch.extra ?? {},
        createdAt: new Date('2026-01-01'),
        updatedAt: new Date('2026-01-01'),
      }),
    ),
    findSettings: vi.fn().mockResolvedValue([]),
    applySettings: vi.fn(),
    findSwitchedOn: vi.fn().mockResolvedValue([]),
    upsertDevice: vi.fn(),
    findDevices: vi.fn().mockResolvedValue([]),
    findDevicePage: vi.fn(),
    findUsersWithDevices: vi.fn().mockResolvedValue([]),
    deleteOwnDevice: vi.fn().mockResolvedValue(false),
    deleteDevices: vi.fn(),
    ...over,
  };
}

const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);

function build(repo = fakeRepo(), reader: MemberImageReader = { ownsImage: async () => true }) {
  const images = { ...reader, syncPublicImages: vi.fn(async () => {}) };
  const appended: NewDomainEvent[] = [];
  const uow: IdentityUnitOfWork = {
    run: (fn) =>
      fn({
        identity: repo,
        outbox: {
          append: async (events) => {
            appended.push(...events);
          },
        },
      }),
  };
  const mailer = { send: vi.fn() } as unknown as Mailer;
  const sessions = { confirmEmail: vi.fn(async () => {}) };
  const service = new IdentityServiceImpl({
    repo,
    uow,
    mailer,
    images,
    fileUrls,
    sessions: () => sessions,
  });
  return { service, repo, appended, mailer, images, sessions };
}

describe('password reset emails', () => {
  it('sends the reset link in the passwordReset email', async () => {
    const { service, mailer } = build();

    await service.sendPasswordReset({
      email: 'ada@example.com',
      url: 'http://localhost:8000/api/auth/reset-password/t',
    });

    expect(mailer.send).toHaveBeenCalledWith('ada@example.com', 'passwordReset', {
      resetUrl: 'http://localhost:8000/api/auth/reset-password/t',
    });
  });

  it('marks the email verified after a reset, and confirms it with the passwordChanged email', async () => {
    const { service, mailer, sessions } = build();

    await service.passwordReset({ authUserId: 'usr_ada', email: 'ada@example.com' });

    expect(sessions.confirmEmail).toHaveBeenCalledWith('usr_ada');
    expect(mailer.send).toHaveBeenCalledWith('ada@example.com', 'passwordChanged', {});
  });

  it('sends the three sign-in emails with the organization and app they were requested on', async () => {
    const { service, mailer } = build();
    const requestedOn = { orgId: 'org_acme', appId: 'app_club' };
    const url = 'https://club.acme.test/api/auth/magic-link/verify?token=t';

    await service.sendPasswordReset({ email: 'ada@example.com', url, requestedOn });
    await service.passwordReset({ authUserId: 'usr_ada', email: 'ada@example.com', requestedOn });
    await service.sendMagicLink({ email: 'ada@example.com', url, requestedOn });

    expect(vi.mocked(mailer.send).mock.calls).toEqual([
      ['ada@example.com', 'passwordReset', { resetUrl: url }, 'org_acme', 'app_club'],
      ['ada@example.com', 'passwordChanged', {}, 'org_acme', 'app_club'],
      ['ada@example.com', 'magicLink', { url }, 'org_acme', 'app_club'],
    ]);
  });
});

describe('linkOrCreateUser', () => {
  it('creates a new user when the email is unknown', async () => {
    const { service, repo, appended } = build();

    const user = await service.linkOrCreateUser({
      id: 'usr_new',
      email: 'new@example.com',
      firstName: 'New',
      lastName: 'Person',
    });

    expect(repo.insertUser).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'usr_new', email: 'new@example.com' }),
    );
    expect(user.id).toBe('usr_new');
    expect(appended.map((e) => e.type)).toEqual(['identity.user.created']);
  });

  it('links a self-signup to its own id via externalId', async () => {
    const { service, repo } = build();

    const user = await service.linkOrCreateUser({
      id: 'usr_new',
      email: 'new@example.com',
    });

    expect(repo.insertUser).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'usr_new', externalId: 'usr_new' }),
    );
    expect(user.externalId).toBe('usr_new');
  });

  it('mints one id for both id and externalId when none is given', async () => {
    const { service, repo } = build();

    const user = await service.linkOrCreateUser({ email: 'new@example.com' });

    const input = vi.mocked(repo.insertUser).mock.calls[0]![0];
    expect(input.id).toMatch(/^usr_/);
    expect(input.externalId).toBe(input.id);
    expect(user.externalId).toBe(user.id);
  });

  it('links a provisioned user instead of inserting a duplicate', async () => {
    const repo = fakeRepo({ findUserByEmail: vi.fn().mockResolvedValue(PROVISIONED) });
    const { service, appended } = build(repo);

    const user = await service.linkOrCreateUser({
      id: 'usr_discarded',
      email: 'invited@example.com',
      firstName: 'Ada',
      lastName: 'King',
    });

    expect(repo.insertUser).not.toHaveBeenCalled();
    expect(repo.updateUser).toHaveBeenCalledWith('usr_invited', {
      externalId: 'usr_invited',
      firstName: 'Ada',
      lastName: 'King',
    });
    expect(user.id).toBe('usr_invited');
    expect(user.externalId).toBe('usr_invited');
    expect(appended.map((e) => e.type)).toEqual(['identity.user.updated']);
  });

  it('rejects an email already linked to an account', async () => {
    const repo = fakeRepo({
      findUserByEmail: vi.fn().mockResolvedValue({ ...PROVISIONED, externalId: 'usr_invited' }),
    });
    const { service } = build(repo);

    await expect(
      service.linkOrCreateUser({ id: 'usr_x', email: 'invited@example.com' }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(repo.insertUser).not.toHaveBeenCalled();
    expect(repo.updateUser).not.toHaveBeenCalled();
  });
});

describe('displayName', () => {
  it('names a person by their profile, then their account name', async () => {
    const named = fakeRepo({
      findUserById: vi.fn().mockResolvedValue(PROVISIONED),
      findProfile: vi.fn().mockResolvedValue({ displayName: ' Sarah ' }),
    });
    expect(await build(named).service.displayName('usr_invited')).toBe('Sarah');

    const unnamed = fakeRepo({ findUserById: vi.fn().mockResolvedValue(PROVISIONED) });
    expect(await build(unnamed).service.displayName('usr_invited')).toBe('Ada Lovelace');
  });

  it('names an unknown person a member without reading anything', async () => {
    const repo = fakeRepo();
    expect(await build(repo).service.displayName(null)).toBe('A member');
    expect(repo.findUserById).not.toHaveBeenCalled();
  });
});

describe('updateProfile', () => {
  const photo = { imageAssetId: 'ast_1' };

  it('saves a photo the org user uploaded under the org of the request', async () => {
    const repo = fakeRepo({ findUserById: vi.fn().mockResolvedValue(PROVISIONED) });
    const { service } = build(repo);

    const profile = await service.updateProfile(photo, memberOf('usr_invited', 'ou_1', 'org-1'));

    expect(profile.imageAssetId).toBe('ast_1');
    expect(profile.imageUrl).toBe(fileUrls.publicImage('org-1', 'ou_1', 'ast_1'));
    expect(repo.upsertProfile).toHaveBeenCalledWith('usr_invited', {
      ...photo,
      imageAssetOrgId: 'org-1',
    });
  });

  it('publishes a new photo and withdraws a cleared one under the org user', async () => {
    const repo = fakeRepo({ findUserById: vi.fn().mockResolvedValue(PROVISIONED) });
    const { service, images } = build(repo);
    await service.updateProfile(photo, memberOf('usr_invited', 'ou_1', 'org-1'));
    vi.mocked(repo.upsertProfile).mockResolvedValueOnce({
      userId: 'usr_invited',
      displayName: null,
      headline: null,
      bio: null,
      imageAssetOrgId: null,
      imageAssetId: null,
      extra: {},
      createdAt: new Date(0),
      updatedAt: new Date(0),
    });
    await service.updateProfile({ imageAssetId: null }, memberOf('usr_invited', 'ou_1', 'org-1'));
    await service.updateProfile({ headline: 'Hi' }, memberOf('usr_invited', 'ou_1', 'org-1'));
    expect(images.syncPublicImages.mock.calls).toEqual([
      ['org-1', 'ou_1', ['ast_1']],
      ['org-1', 'ou_1', []],
    ]);
  });

  it('refuses a photo the org user did not upload', async () => {
    const repo = fakeRepo({ findUserById: vi.fn().mockResolvedValue(PROVISIONED) });
    const { service } = build(repo, { ownsImage: async () => false });

    await expect(
      service.updateProfile(photo, memberOf('usr_invited', 'ou_1', 'org-1')),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(repo.upsertProfile).not.toHaveBeenCalled();
  });

  it('clears a photo without asking who uploaded it', async () => {
    const repo = fakeRepo({ findUserById: vi.fn().mockResolvedValue(PROVISIONED) });
    const ownsImage = vi.fn(async () => false);
    const { service } = build(repo, { ownsImage });

    const profile = await service.updateProfile(
      {
        imageAssetId: null,
      },
      memberOf('usr_invited', 'ou_1', 'org-1'),
    );

    expect(profile.imageUrl).toBeNull();

    expect(ownsImage).not.toHaveBeenCalled();
    expect(repo.upsertProfile).toHaveBeenCalledWith('usr_invited', {
      imageAssetId: null,
      imageAssetOrgId: null,
    });
  });
});

describe('profileOf', () => {
  const stored = {
    userId: 'usr_invited',
    displayName: 'Sarah',
    headline: null,
    bio: null,
    imageAssetOrgId: 'org-1',
    imageAssetId: 'ast_1',
    extra: {},
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
  };

  it('signs the photo inside the org it belongs to', async () => {
    const repo = fakeRepo({ findProfile: vi.fn().mockResolvedValue(stored) });

    const profile = await build(repo).service.profileOf(memberOf('usr_invited', 'ou_1', 'org-1'));

    expect(profile).toEqual({
      ...stored,
      imageUrl: fileUrls.publicImage('org-1', 'ou_1', 'ast_1'),
    });
  });

  it('serves no photo URL in another org', async () => {
    const repo = fakeRepo({ findProfile: vi.fn().mockResolvedValue(stored) });

    const profile = await build(repo).service.profileOf(memberOf('usr_invited', 'ou_1', 'org-2'));

    expect(profile.imageAssetId).toBe('ast_1');
    expect(profile.imageUrl).toBeNull();
  });

  it('serves an empty profile without a photo URL when none is stored', async () => {
    const profile = await build().service.profileOf(memberOf('usr_invited', 'ou_1', 'org-1'));

    expect(profile).toMatchObject({ userId: 'usr_invited', imageAssetId: null, imageUrl: null });
  });

  it('stores a saved photo under the org of the request and signs it there', async () => {
    const repo = fakeRepo({ findUserById: vi.fn().mockResolvedValue(PROVISIONED) });

    const profile = await build(repo).service.updateProfile(
      { imageAssetId: 'ast_1' },
      memberOf('usr_invited', 'ou_1', 'org-2'),
    );

    expect(repo.upsertProfile).toHaveBeenCalledWith('usr_invited', {
      imageAssetId: 'ast_1',
      imageAssetOrgId: 'org-2',
    });
    expect(profile.imageUrl).toBe(fileUrls.publicImage('org-2', 'ou_1', 'ast_1'));
  });
});

describe('profile photos in use', () => {
  it('answers which of a set of files are profile photos in the org, asking nothing for none', async () => {
    const { service, repo } = build();
    vi.mocked(repo.assetsInUse).mockResolvedValue(['ast_photo']);
    await expect(service.assetsInUse('org_1', ['ast_photo', 'ast_other'])).resolves.toEqual([
      'ast_photo',
    ]);
    expect(repo.assetsInUse).toHaveBeenCalledWith('org_1', ['ast_photo', 'ast_other']);
    await expect(service.assetsInUse('org_1', [])).resolves.toEqual([]);
    expect(repo.assetsInUse).toHaveBeenCalledTimes(1);
  });
});

describe('people by id', () => {
  it('reads each person once and asks nothing for no ids', async () => {
    const { service, repo } = build();
    await service.getUsersByIds(['usr_a', 'usr_b', 'usr_a']);
    expect(repo.findUsersByIds).toHaveBeenCalledWith(['usr_a', 'usr_b']);
    await expect(service.getUsersByIds([])).resolves.toEqual([]);
    expect(repo.findUsersByIds).toHaveBeenCalledTimes(1);
  });

  it('reads people by email once each in lower case and asks nothing for no emails', async () => {
    const { service, repo } = build();
    await service.getUsersByEmails(['Ada@Example.com', 'ada@example.com', 'bo@example.com']);
    expect(repo.findUsersByEmails).toHaveBeenCalledWith(['ada@example.com', 'bo@example.com']);
    await expect(service.getUsersByEmails([])).resolves.toEqual([]);
    expect(repo.findUsersByEmails).toHaveBeenCalledTimes(1);
  });

  it('searches and sorts the given people, trimming the search and dropping a blank one', async () => {
    const { service, repo } = build();
    vi.mocked(repo.findUserIds).mockResolvedValue(['usr_b', 'usr_a']);
    await expect(
      service.listUserIds({ ids: ['usr_a', 'usr_b', 'usr_a'], search: '  ada ', sort: 'lastName' }),
    ).resolves.toEqual(['usr_b', 'usr_a']);
    expect(repo.findUserIds).toHaveBeenCalledWith({
      ids: ['usr_a', 'usr_b'],
      search: 'ada',
      sort: 'lastName',
    });
    await service.listUserIds({ ids: ['usr_a'], search: '   ' });
    expect(repo.findUserIds).toHaveBeenLastCalledWith({ ids: ['usr_a'] });
    await expect(service.listUserIds({ ids: [] })).resolves.toEqual([]);
    expect(repo.findUserIds).toHaveBeenCalledTimes(2);
  });
});
