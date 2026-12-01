import { describe, expect, it, vi } from 'vitest';
import { createAssetLinks } from './file-urls.js';

describe('createAssetLinks', () => {
  it('signs a link that shows the file, for the configured lifetime', async () => {
    const presignDownload = vi.fn(async () => 'https://storage/shown');
    const links = createAssetLinks({ presignDownload }, 3600);

    await expect(links.sign('org/org_1/image/ast_1/logo.png')).resolves.toBe(
      'https://storage/shown',
    );
    expect(presignDownload).toHaveBeenCalledWith({
      key: 'org/org_1/image/ast_1/logo.png',
      expiresInSeconds: 3600,
    });
  });

  it('signs a link that downloads the file under a name', async () => {
    const presignDownload = vi.fn(async () => 'https://storage/saved');
    const links = createAssetLinks({ presignDownload }, 600);

    await expect(links.sign('org/org_1/document/ast_2/a.pdf', 'Workbook.pdf')).resolves.toBe(
      'https://storage/saved',
    );
    expect(presignDownload).toHaveBeenCalledWith({
      key: 'org/org_1/document/ast_2/a.pdf',
      expiresInSeconds: 600,
      downloadFilename: 'Workbook.pdf',
    });
  });

  it('keeps the file extension when the name it is saved under has none', async () => {
    const presignDownload = vi.fn(
      async (_input: { key: string; downloadFilename?: string }) => 'https://storage/saved',
    );
    const links = createAssetLinks({ presignDownload }, 600);

    await links.sign('org/org_1/document/ast_2/pricing.pdf', 'Pricing part 3');
    await links.sign('org/org_1/document/ast_3/sheet.CSV', 'Sheet.csv');
    await links.sign('org/org_1/document/ast_4/notes', 'Notes');

    expect(presignDownload.mock.calls.map(([input]) => input.downloadFilename)).toEqual([
      'Pricing part 3.pdf',
      'Sheet.csv',
      'Notes',
    ]);
  });
});
