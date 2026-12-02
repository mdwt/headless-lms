import { describe, it, expect } from 'vitest';
import { AssetDetail, AssetsPage, AssetsQuery, RequestUpload, UploadTicket } from './assets.js';

const asset = {
  orgId: 'org_1',
  id: 'ast_1',
  kind: 'image',
  source: 'member',
  filename: 'me.png',
  contentType: 'image/png',
  size: 10,
  status: 'ready',
  uploadedBy: 'orm_1',
  contentId: null,
  url: 'https://storage/get',
  downloadUrl: 'https://storage/get?download',
  createdAt: new Date('2026-10-22T00:00:00Z'),
  updatedAt: new Date('2026-10-22T00:00:00Z'),
};
const stored = { ...asset, key: 'org/org_1/image/ast_1/me.png' };

describe('asset wire schemas', () => {
  it('have no place for the storage key', () => {
    expect(AssetDetail.safeParse(stored).success).toBe(false);
    const ticket = { uploadUrl: 'https://storage/put', method: 'PUT', expiresInSeconds: 300 };
    expect(UploadTicket.safeParse({ ...ticket, headers: {}, asset: stored }).success).toBe(false);
    expect(UploadTicket.safeParse({ ...ticket, headers: {}, asset }).success).toBe(true);
    const page = { total: 1, page: 1, pageSize: 20 };
    expect(AssetsPage.safeParse({ ...page, rows: [stored] }).success).toBe(false);
    expect(AssetsPage.safeParse({ ...page, rows: [asset] }).success).toBe(true);
  });

  it('carry the signed url beside the asset', () => {
    expect(AssetDetail.parse(asset)).toMatchObject({ url: 'https://storage/get' });
    expect(AssetDetail.parse({ ...asset, url: null, downloadUrl: null })).toMatchObject({
      url: null,
      downloadUrl: null,
    });
  });

  it('accept any content type for an upload', () => {
    const accepts = (contentType: string) =>
      RequestUpload.safeParse({ filename: 'me', contentType, source: 'member' }).success;
    for (const type of [
      'image/png',
      'image/svg+xml',
      'application/pdf',
      'video/mp4',
      'application/zip',
    ]) {
      expect(accepts(type)).toBe(true);
    }
    expect(accepts('')).toBe(false);
    expect(accepts('x'.repeat(256))).toBe(false);
  });

  it('take a library upload for a content item and a source of library or member only', () => {
    const file = { filename: 'a.mp4', contentType: 'video/mp4' };
    expect(RequestUpload.parse(file)).toEqual(file);
    expect(RequestUpload.safeParse({ ...file, contentId: 'crs_1' }).success).toBe(true);
    expect(RequestUpload.safeParse({ ...file, source: 'library' }).success).toBe(true);
    expect(RequestUpload.safeParse({ ...file, source: 'staff' }).success).toBe(false);
    expect(RequestUpload.safeParse({ ...file, key: 'org/x' }).success).toBe(false);
  });

  it('name the sort keys of the asset list', () => {
    expect(AssetsQuery.parse({})).toEqual({ page: 1, pageSize: 20 });
    for (const sort of ['filename', '-filename', 'size', '-size', 'createdAt', '-createdAt']) {
      expect(AssetsQuery.safeParse({ sort }).success).toBe(true);
    }
    expect(AssetsQuery.safeParse({ sort: 'key' }).success).toBe(false);
    expect(AssetsQuery.safeParse({ source: 'member', kind: 'image' }).success).toBe(true);
  });
});
