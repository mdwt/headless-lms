import {
  AddBundleItem,
  AddDownloadAsset,
  AssetsPage,
  AssetsQuery,
  BundleDetail,
  BundleIdParam,
  BundleItemParams,
  BundlesPage,
  BundlesQuery,
  CreateBundle,
  CreateDownload,
  DownloadAssetParams,
  DownloadDetail,
  DownloadIdParam,
  DownloadsPage,
  DownloadsQuery,
  RenameDownloadAsset,
  ReorderDownloadAssets,
  UpdateBundle,
  UpdateDownload,
} from '../../schemas/index.js';
import { defineTool, type Tool } from '../tool.js';

export const catalogTools: Tool[] = [
  defineTool({
    name: 'list_downloads',
    title: 'List downloads',
    description:
      'Search and page through downloads, the file collections a student can be granted: the ones the caller holds downloads:read on, drafts included, and the published ones an active grant opens to them. Each download has its status, cover URL, number of files and their size together. Filter by search, status, category, granted or permitted (true keeps the downloads the caller holds downloads:read on); sort by title, slug, status, category, createdAt or updatedAt, with - in front for descending; -createdAt by default.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: DownloadsQuery,
    output: DownloadsPage,
    call: (input, { container, caller }) =>
      container.queries.content.listDownloads(input, caller.actor),
  }),
  defineTool({
    name: 'get_download',
    title: 'Get download',
    description:
      'One download with its files in order: display name, filename, size, media type and a signed link for each. accessCount is the number of people who hold an active grant to it, directly or through a bundle. Readable with downloads:read on it, or while it is published and an active grant opens it to the caller; otherwise not found.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: DownloadIdParam,
    output: DownloadDetail,
    call: ({ downloadId }, { container, caller }) =>
      container.queries.content.getDownload(downloadId, caller.actor),
  }),
  defineTool({
    name: 'create_download',
    title: 'Create download',
    description:
      'Create a draft download. Needs downloads:write on the org. Add files with add_download_asset and publish it with update_download. Returns the download as get_download shows it.',
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: CreateDownload,
    output: DownloadDetail,
    call: async (input, { container, caller }) => {
      const download = await container.content.createDownload(input, caller.actor);
      return container.queries.content.getDownload(download.id, caller.actor);
    },
  }),
  defineTool({
    name: 'update_download',
    title: 'Update download',
    description:
      'Change a download title, description, category or cover image, or publish and unpublish it with status. Needs downloads:write on the download. Fields left out stay as they are. Returns the download as get_download shows it.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: UpdateDownload.extend(DownloadIdParam.shape),
    output: DownloadDetail,
    call: async ({ downloadId, ...patch }, { container, caller }) => {
      await container.content.updateDownload(downloadId, patch, caller.actor);
      return container.queries.content.getDownload(downloadId, caller.actor);
    },
  }),
  defineTool({
    name: 'add_download_asset',
    title: 'Add file to download',
    description:
      'Add an uploaded file to the end of a download. Find file ids with list_assets, with downloadable: true for the files a download can use. A video with no file to save is refused with a conflict: it must be uploaded for this download. Needs downloads:write on the download. Returns the download as get_download shows it.',
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: AddDownloadAsset.extend(DownloadIdParam.shape),
    output: DownloadDetail,
    call: async ({ downloadId, ...file }, { container, caller }) => {
      await container.content.addDownloadAsset(downloadId, file, caller.actor);
      return container.queries.content.getDownload(downloadId, caller.actor);
    },
  }),
  defineTool({
    name: 'rename_download_asset',
    title: 'Rename download file',
    description:
      'Set the name a file shows under in a download. null shows the file name. Needs downloads:write on the download. Returns the download as get_download shows it.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: RenameDownloadAsset.extend(DownloadAssetParams.shape),
    output: DownloadDetail,
    call: async ({ downloadId, assetId, displayName }, { container, caller }) => {
      await container.content.renameDownloadAsset(downloadId, assetId, displayName, caller.actor);
      return container.queries.content.getDownload(downloadId, caller.actor);
    },
  }),
  defineTool({
    name: 'reorder_download_assets',
    title: 'Reorder download files',
    description:
      'Set the file order of a download. Pass every file id of the download in the new order. Needs downloads:write on the download. Returns the download as get_download shows it.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: ReorderDownloadAssets.extend(DownloadIdParam.shape),
    output: DownloadDetail,
    call: async ({ downloadId, assetIds }, { container, caller }) => {
      await container.content.reorderDownloadAssets(downloadId, assetIds, caller.actor);
      return container.queries.content.getDownload(downloadId, caller.actor);
    },
  }),
  defineTool({
    name: 'remove_download_asset',
    title: 'Remove file from download',
    description:
      'Take a file out of a download. The uploaded file itself is kept. Needs downloads:write on the download. Returns the download as get_download shows it.',
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: DownloadAssetParams,
    output: DownloadDetail,
    call: async ({ downloadId, assetId }, { container, caller }) => {
      await container.content.removeDownloadAsset(downloadId, assetId, caller.actor);
      return container.queries.content.getDownload(downloadId, caller.actor);
    },
  }),
  defineTool({
    name: 'delete_download',
    title: 'Delete download',
    description:
      'Permanently delete a download. The uploaded files are kept. Needs downloads:delete on the download.',
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: DownloadIdParam,
    call: ({ downloadId }, { container, caller }) =>
      container.content.removeDownload(downloadId, caller.actor),
  }),
  defineTool({
    name: 'list_bundles',
    title: 'List bundles',
    description:
      'Search and page through bundles: sets of courses, downloads, communities and events granted together. Each bundle has its items with their id, type and title. Needs bundles:read. Sort by name, createdAt or updatedAt.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: BundlesQuery,
    output: BundlesPage,
    call: (input, { container, caller }) =>
      container.queries.content.listBundles(input, caller.actor),
  }),
  defineTool({
    name: 'create_bundle',
    title: 'Create bundle',
    description:
      'Create a bundle, optionally with the course, download, community and event ids it starts with. Needs bundles:write. Returns the bundle as list_bundles shows it.',
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: CreateBundle,
    output: BundleDetail,
    call: async (input, { container, caller }) => {
      const bundle = await container.content.createBundle(input, caller.actor);
      return container.queries.content.getBundle(bundle.id, caller.actor);
    },
  }),
  defineTool({
    name: 'update_bundle',
    title: 'Rename bundle',
    description:
      'Rename a bundle. Needs bundles:write. Returns the bundle as list_bundles shows it.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: UpdateBundle.extend(BundleIdParam.shape),
    output: BundleDetail,
    call: async ({ bundleId, ...patch }, { container, caller }) => {
      await container.content.updateBundle(bundleId, patch, caller.actor);
      return container.queries.content.getBundle(bundleId, caller.actor);
    },
  }),
  defineTool({
    name: 'add_bundle_item',
    title: 'Add to bundle',
    description:
      'Add a course, download, community or event to a bundle. Needs bundles:write. Returns the bundle as list_bundles shows it.',
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: AddBundleItem.extend(BundleIdParam.shape),
    output: BundleDetail,
    call: async ({ bundleId, contentId }, { container, caller }) => {
      await container.content.addBundleItem(bundleId, contentId, caller.actor);
      return container.queries.content.getBundle(bundleId, caller.actor);
    },
  }),
  defineTool({
    name: 'remove_bundle_item',
    title: 'Remove from bundle',
    description:
      'Take a course, download, community or event out of a bundle. Needs bundles:write. Returns the bundle as list_bundles shows it.',
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: BundleItemParams,
    output: BundleDetail,
    call: async ({ bundleId, contentId }, { container, caller }) => {
      await container.content.removeBundleItem(bundleId, contentId, caller.actor);
      return container.queries.content.getBundle(bundleId, caller.actor);
    },
  }),
  defineTool({
    name: 'delete_bundle',
    title: 'Delete bundle',
    description:
      'Permanently delete a bundle. Its courses, downloads, communities and events are kept. Needs bundles:delete.',
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: BundleIdParam,
    call: ({ bundleId }, { container, caller }) =>
      container.content.deleteBundle(bundleId, caller.actor),
  }),
  defineTool({
    name: 'list_assets',
    title: 'List assets',
    description:
      "Search and page through the organization's uploaded files, to use in downloads and events or as cover images of courses, downloads, communities and events. Each file comes with its media class, size, status, the content item it was uploaded for and signed links to a ready file. status is pending until the file has arrived, processing while a video is being encoded, ready, or failed with failureReason. delivery says how url plays: file for the file itself, hls for the HLS manifest of a streamed video. Filter by search (filename), kind (image, video, audio or document), source (library, the default, or member), contentId, downloadable: true for the files a download or event can use, or delivery (file or hls). Sort by filename, size or createdAt, with - in front for descending; newest first by default. Needs media:read, or with contentId the write permission of that content item. Uploading is done in the admin app.",
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: AssetsQuery,
    output: AssetsPage,
    call: (input, { container, caller }) =>
      container.queries.assets.listAssets(input, caller.actor),
  }),
];
