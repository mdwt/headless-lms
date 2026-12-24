import type { AssetLinks } from './file-urls.js';

export function fakeAssetLinks(overrides: Partial<AssetLinks> = {}): AssetLinks {
  return {
    sign: async (key) => `signed:${key}`,
    video: async ({ key }) => ({ url: `video:${key}`, delivery: 'file' }),
    videoDownload: async ({ key }) => `download:${key}`,
    downloadableHosts: () => ['storage'],
    ...overrides,
  };
}
