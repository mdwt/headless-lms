import { describe, expect, it } from 'vitest';
import { createFileUrls, fakeAssetLinks } from '../../assets/index.js';
import { actorWith } from '../../organizations/index.js';
import { ForbiddenError } from '../../shared/errors.js';
import { flagsQueryAccess } from './flags.js';
import { createPostFileUrls, postsQueryAccess } from './posts.js';

const page = { page: 1, pageSize: 20 };
const member = actorWith({ id: 'ou_emma', orgId: 'org_acme' });
const moderator = actorWith({
  id: 'ou_james',
  orgId: 'org_acme',
  content: { cmy_1: ['communities:moderate'], cmy_2: ['communities:read'] },
});
const admin = actorWith({
  id: 'ou_sarah',
  orgId: 'org_acme',
  org: ['communities:read', 'communities:moderate'],
});

describe('postsQueryAccess', () => {
  it('has an entry for every query', () => {
    expect(Object.keys(postsQueryAccess).sort()).toEqual(['getPost', 'listPosts']);
  });

  it('opens the list and one post to any caller and leaves who sees what to the scope', () => {
    const scope = {
      orgId: 'org_acme',
      viewerId: 'ou_emma',
      communities: { reads: { org: false, content: [] }, moderates: { org: false, content: [] } },
    };
    expect(postsQueryAccess.listPosts(member, 'cmy_1', page)).toEqual(scope);
    expect(postsQueryAccess.getPost(member, 'pst_1')).toEqual(scope);
  });

  it('carries where the caller reads and moderates communities', () => {
    expect(postsQueryAccess.getPost(moderator, 'pst_1')).toMatchObject({
      communities: {
        reads: { org: false, content: ['cmy_2'] },
        moderates: { org: false, content: ['cmy_1'] },
      },
    });
    expect(postsQueryAccess.getPost(admin, 'pst_1')).toMatchObject({
      communities: { reads: { org: true, content: [] }, moderates: { org: true, content: [] } },
    });
  });

  it('needs communities:moderate on the community to filter by flags, either way', () => {
    for (const flagged of [true, false]) {
      expect(() => postsQueryAccess.listPosts(member, 'cmy_1', { ...page, flagged })).toThrow(
        ForbiddenError,
      );
      expect(() => postsQueryAccess.listPosts(moderator, 'cmy_2', { ...page, flagged })).toThrow(
        ForbiddenError,
      );
      expect(postsQueryAccess.listPosts(moderator, 'cmy_1', { ...page, flagged })).toMatchObject({
        viewerId: 'ou_james',
      });
      expect(postsQueryAccess.listPosts(admin, 'cmy_9', { ...page, flagged })).toMatchObject({
        viewerId: 'ou_sarah',
      });
    }
  });
  it('needs communities:moderate on the community to sort by flags, either way', () => {
    for (const sort of ['flaggedAt', '-flaggedAt'] as const) {
      expect(() => postsQueryAccess.listPosts(member, 'cmy_1', { ...page, sort })).toThrow(
        ForbiddenError,
      );
      expect(postsQueryAccess.listPosts(moderator, 'cmy_1', { ...page, sort })).toMatchObject({
        viewerId: 'ou_james',
      });
    }
    expect(postsQueryAccess.listPosts(member, 'cmy_1', { ...page, sort: '-publishedAt' })).toEqual(
      expect.objectContaining({ viewerId: 'ou_emma' }),
    );
  });
});

describe('flagsQueryAccess', () => {
  it('has an entry for every query', () => {
    expect(Object.keys(flagsQueryAccess)).toEqual(['listFlags']);
  });

  it('needs communities:moderate on the community', () => {
    expect(() => flagsQueryAccess.listFlags(member, 'cmy_1', page)).toThrow(ForbiddenError);
    expect(() => flagsQueryAccess.listFlags(moderator, 'cmy_2', page)).toThrow(ForbiddenError);
    expect(flagsQueryAccess.listFlags(moderator, 'cmy_1', page)).toEqual({
      orgId: 'org_acme',
      viewerId: 'ou_james',
      communities: {
        reads: { org: false, content: ['cmy_2'] },
        moderates: { org: false, content: ['cmy_1'] },
      },
    });
    expect(flagsQueryAccess.listFlags(admin, 'cmy_9', page)).toMatchObject({
      communities: { moderates: { org: true, content: [] } },
    });
  });
});

describe('createPostFileUrls', () => {
  const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);
  const files = createPostFileUrls({
    fileUrls,
    links: fakeAssetLinks({
      sign: async (key, saveAs) =>
        `https://signed.test/${key}${saveAs ? `?download=${saveAs}` : ''}`,
    }),
  });
  const cover = { orgId: 'org_acme', postId: 'pst_1', assetId: 'ast_cover', key: 'uploads/cover' };

  it('gives the cover of a published post its public URL', async () => {
    await expect(files.cover({ ...cover, status: 'published' })).resolves.toBe(
      fileUrls.publicImage('org_acme', 'pst_1', 'ast_cover'),
    );
    await expect(files.cover({ ...cover, status: 'published', key: null })).resolves.toBe(
      fileUrls.publicImage('org_acme', 'pst_1', 'ast_cover'),
    );
  });

  it('signs the cover of a post in any other status, and gives none when the file is not ready', async () => {
    for (const status of ['draft', 'scheduled', 'pending', 'removed'] as const) {
      await expect(files.cover({ ...cover, status })).resolves.toBe(
        'https://signed.test/uploads/cover',
      );
      await expect(files.cover({ ...cover, status, key: null })).resolves.toBeNull();
    }
  });

  it('opens images, video, audio and PDFs in place and makes any other file a download', async () => {
    const link = (contentType: string) =>
      files.attachment({ key: 'uploads/file', filename: 'notes.zip', contentType });
    for (const shown of ['image/png', 'image/WEBP', 'video/mp4', 'audio/mpeg', 'application/pdf']) {
      await expect(link(shown)).resolves.toBe('https://signed.test/uploads/file');
    }
    for (const saved of ['application/zip', 'image/svg+xml', 'text/html']) {
      await expect(link(saved)).resolves.toBe(
        'https://signed.test/uploads/file?download=notes.zip',
      );
    }
  });
});
