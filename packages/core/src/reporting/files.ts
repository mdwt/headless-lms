import type { AssetFiles, ReadyFile } from '../assets/index.js';
import type { Page } from '../types/index.js';

export async function withFileLinks<
  T extends ReadyFile & { assetId: string; displayName: string | null },
>(
  files: Pick<AssetFiles, 'fileLinks'>,
  orgId: string,
  page: Page<T>,
): Promise<Page<T & { url: string }>> {
  const urls = await files.fileLinks(
    orgId,
    page.rows.map((row) => ({ assetId: row.assetId, saveAs: row.displayName ?? row.filename })),
  );
  return {
    ...page,
    rows: page.rows.flatMap((row) => {
      const url = urls[row.assetId];
      return url ? [{ ...row, url }] : [];
    }),
  };
}
