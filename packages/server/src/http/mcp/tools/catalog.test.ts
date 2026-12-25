import { describe, expect, it } from 'vitest';
import { OWNER, runCase, toolSpecs, type ToolCase } from '../test-support.js';
import { catalogTools } from './catalog.js';

const NOW = new Date('2026-11-11T10:00:00.000Z');
const LISTED = {
  orgId: 'org_1',
  id: 'dl_1',
  type: 'download',
  title: 'Starter kit',
  slug: 'starter-kit',
  description: '',
  status: 'published',
  category: '',
  thumbnailAssetId: null,
  createdAt: NOW,
  updatedAt: NOW,
  thumbnailUrl: null,
  fileCount: 1,
  totalSize: 2048,
};
const DOWNLOAD = {
  ...LISTED,
  files: [
    {
      assetId: 'ast_1',
      seq: 0,
      displayName: 'Workbook',
      filename: 'workbook.pdf',
      contentType: 'application/pdf',
      size: 2048,
      url: 'https://files.example.com/ast_1',
    },
  ],
  accessCount: 3,
};
const BUNDLE = {
  orgId: 'org_1',
  id: 'bdl_1',
  name: 'Starter',
  createdAt: NOW,
  updatedAt: NOW,
  items: [{ contentId: 'crs_1', type: 'course', title: 'Spanish Basics' }],
};
const getDownload = {
  service: 'queries.content.getDownload',
  expected: ['dl_1', OWNER],
  returns: DOWNLOAD,
};
const getBundle = {
  service: 'queries.content.getBundle',
  expected: ['bdl_1', OWNER],
  returns: BUNDLE,
};

const cases: ToolCase[] = [
  {
    tool: 'list_downloads',
    args: { granted: 'false' },
    service: 'queries.content.listDownloads',
    expected: [{ page: 1, pageSize: 20, granted: false }, OWNER],
    returns: { rows: [LISTED], total: 1, page: 1, pageSize: 20 },
  },
  {
    tool: 'get_download',
    args: { downloadId: 'dl_1' },
    service: 'queries.content.getDownload',
    expected: ['dl_1', OWNER],
    returns: DOWNLOAD,
  },
  {
    tool: 'create_download',
    args: { title: 'Kit' },
    service: 'content.createDownload',
    expected: [{ title: 'Kit', description: '', category: '' }, OWNER],
    returns: { id: 'dl_1' },
    reads: getDownload,
  },
  {
    tool: 'update_download',
    args: { downloadId: 'dl_1', status: 'published' },
    service: 'content.updateDownload',
    expected: ['dl_1', { status: 'published' }, OWNER],
    returns: undefined,
    reads: getDownload,
  },
  {
    tool: 'add_download_asset',
    args: { downloadId: 'dl_1', assetId: 'ast_1' },
    service: 'content.addDownloadAsset',
    expected: ['dl_1', { assetId: 'ast_1' }, OWNER],
    returns: undefined,
    reads: getDownload,
  },
  {
    tool: 'rename_download_asset',
    args: { downloadId: 'dl_1', assetId: 'ast_1', displayName: 'Workbook' },
    service: 'content.renameDownloadAsset',
    expected: ['dl_1', 'ast_1', 'Workbook', OWNER],
    returns: undefined,
    reads: getDownload,
  },
  {
    tool: 'reorder_download_assets',
    args: { downloadId: 'dl_1', assetIds: ['ast_2', 'ast_1'] },
    service: 'content.reorderDownloadAssets',
    expected: ['dl_1', ['ast_2', 'ast_1'], OWNER],
    returns: undefined,
    reads: getDownload,
  },
  {
    tool: 'remove_download_asset',
    args: { downloadId: 'dl_1', assetId: 'ast_1' },
    service: 'content.removeDownloadAsset',
    expected: ['dl_1', 'ast_1', OWNER],
    returns: undefined,
    reads: getDownload,
  },
  {
    tool: 'delete_download',
    args: { downloadId: 'dl_1' },
    service: 'content.removeDownload',
    expected: ['dl_1', OWNER],
    returns: undefined,
  },
  {
    tool: 'list_bundles',
    args: { search: 'starter', sort: 'name' },
    service: 'queries.content.listBundles',
    expected: [{ page: 1, pageSize: 20, search: 'starter', sort: 'name' }, OWNER],
    returns: { rows: [BUNDLE], total: 1, page: 1, pageSize: 20 },
  },
  {
    tool: 'create_bundle',
    args: { name: 'Starter', contentIds: ['crs_1'] },
    service: 'content.createBundle',
    expected: [{ name: 'Starter', contentIds: ['crs_1'] }, OWNER],
    returns: { id: 'bdl_1' },
    reads: getBundle,
  },
  {
    tool: 'update_bundle',
    args: { bundleId: 'bdl_1', name: 'Starter pack' },
    service: 'content.updateBundle',
    expected: ['bdl_1', { name: 'Starter pack' }, OWNER],
    returns: undefined,
    reads: getBundle,
  },
  {
    tool: 'add_bundle_item',
    args: { bundleId: 'bdl_1', contentId: 'crs_2' },
    service: 'content.addBundleItem',
    expected: ['bdl_1', 'crs_2', OWNER],
    returns: undefined,
    reads: getBundle,
  },
  {
    tool: 'remove_bundle_item',
    args: { bundleId: 'bdl_1', contentId: 'crs_2' },
    service: 'content.removeBundleItem',
    expected: ['bdl_1', 'crs_2', OWNER],
    returns: undefined,
    reads: getBundle,
  },
  {
    tool: 'delete_bundle',
    args: { bundleId: 'bdl_1' },
    service: 'content.deleteBundle',
    expected: ['bdl_1', OWNER],
    returns: undefined,
  },
  {
    tool: 'list_assets',
    args: { kind: 'video', downloadable: 'true', delivery: 'file' },
    service: 'queries.assets.listAssets',
    expected: [
      { page: 1, pageSize: 20, kind: 'video', downloadable: true, delivery: 'file' },
      OWNER,
    ],
    returns: {
      rows: [
        {
          orgId: 'org_1',
          id: 'ast_1',
          kind: 'video',
          source: 'library',
          filename: 'intro.mp4',
          contentType: 'video/mp4',
          size: 1024,
          status: 'ready',
          uploadedBy: 'ou_1',
          contentId: null,
          createdAt: new Date('2026-10-30T00:00:00.000Z'),
          updatedAt: new Date('2026-10-30T00:00:00.000Z'),
          url: 'https://lms.example.com/api/assets/ast_1/file',
          downloadUrl: 'https://lms.example.com/api/assets/ast_1/download',
          host: 'storage',
          delivery: 'file',
          durationSeconds: 780,
          failureReason: null,
          processingPercent: null,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    },
    shown: {
      rows: [
        {
          orgId: 'org_1',
          id: 'ast_1',
          kind: 'video',
          source: 'library',
          filename: 'intro.mp4',
          contentType: 'video/mp4',
          size: 1024,
          status: 'ready',
          uploadedBy: 'ou_1',
          contentId: null,
          createdAt: '2026-10-30T00:00:00.000Z',
          updatedAt: '2026-10-30T00:00:00.000Z',
          url: 'https://lms.example.com/api/assets/ast_1/file',
          downloadUrl: 'https://lms.example.com/api/assets/ast_1/download',
          host: 'storage',
          delivery: 'file',
          durationSeconds: 780,
          failureReason: null,
          processingPercent: null,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    },
  },
];

describe('download, bundle and media tools', () => {
  it('declare their operation and hints', () => {
    expect(toolSpecs(catalogTools)).toEqual([
      ['list_downloads', 'read', true, false],
      ['get_download', 'read', true, false],
      ['create_download', 'write', false, false],
      ['update_download', 'write', true, false],
      ['add_download_asset', 'write', false, false],
      ['rename_download_asset', 'write', true, false],
      ['reorder_download_assets', 'write', true, false],
      ['remove_download_asset', 'destructive', true, false],
      ['delete_download', 'destructive', true, false],
      ['list_bundles', 'read', true, false],
      ['create_bundle', 'write', false, false],
      ['update_bundle', 'write', true, false],
      ['add_bundle_item', 'write', false, false],
      ['remove_bundle_item', 'destructive', true, false],
      ['delete_bundle', 'destructive', true, false],
      ['list_assets', 'read', true, false],
    ]);
  });

  it('declare what every tool that returns something returns', () => {
    expect(catalogTools.filter((tool) => !tool.output).map((tool) => tool.name)).toEqual([
      'delete_download',
      'delete_bundle',
    ]);
  });

  it.each(cases)('$tool calls $service once', (c) => runCase(catalogTools, c));
});
