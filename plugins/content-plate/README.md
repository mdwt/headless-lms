# @headless-lms/content-plate

Notion-style [Plate](https://platejs.org) implementation of the swappable
activity content editor (`@headless-lms/editor`). Default-exports an
`EditorModule` with `meta: { type: 'plate', version: 1 }`; the config blob is
the Plate/Slate node array (`editor.children`), stored opaquely by the backend.

## What's included

- **Text blocks** — paragraphs, headings, blockquote, code block (lowlight
  highlighting), bulleted/numbered/to-do lists, toggle, callout, columns,
  table, date, emoji, links, font/background color.
- **Media** — image, video, audio, file and URL embeds, with captions,
  resize, preview dialog, and upload placeholders.
- **Notion-style UX** — `/` slash command menu to insert any block, drag
  handles + drop targets (dnd), multi-block selection, right-click block
  context menu (turn into, color, align, duplicate, delete), floating
  formatting toolbar, autoformat shortcuts (`#`, `>`, ` ``` `, `-` …),
  block placeholders.

## Layout

```
src/
  index.ts          # contract assembly (EditorModule)
  editor.tsx        # 'use client' contract Editor — Plate + EditorKit + Save
  renderer.tsx      # RSC-safe contract Renderer — PlateStatic + BaseEditorKit
  validate.ts       # shallow node-array check
  asset-ids.ts      # contract assetIds — host asset ids the content shows
  asset-urls.ts     # applies the host's assetUrls (url, delivery) to asset nodes
  toggle-groups.ts  # wraps a toggle and its indented blocks for the renderer
  editor/
    editor-kit.tsx        # assembled interactive plugin kit
    editor-base-kit.tsx   # assembled static (server) kit
    plugins/              # one kit per feature
    transforms.ts         # insert/turn-into transforms behind slash & menus
  ui/               # node + toolbar + menu components
  hooks/            # shared hooks; use-upload-file.tsx bridges host uploads
  lib/              # cn() + download helper
```

`editor/plugins/`, `ui/`, `hooks/`, `lib/` follow the standard Plate registry
layout (they're exempt from repo lint; `noUncheckedIndexedAccess` is off in
this package). The contract entry files live at `src/*.ts[x]`.

## Media uploads

Uploads go through the **host app's media API**, not the package: the contract's
`PageEditorProps.uploadFile` is provided by the host (the admin app wires it to
`POST /api/assets` → the bytes, sent the way the ticket says: a PUT to object
storage, or the video host's own protocol → `POST /api/assets/:id/confirm`) and `hooks/use-upload-file.tsx` exposes it to the media components via
`UploadProvider`. Without a handler, files fall back to non-persistent local
object URLs.

Every upload passes the kind of the block it is for: `video` from the video
block, `file` from the File block. The upload placeholder shows the upload
percent, then "Processing" if the host reports `onStage("processing")`, with
the encoding percent (0 to 100) when the host sends one.

A host can resolve `uploadFile` with a video that is still `processing`: `url` and
`delivery` are null. The block is in the content from then on, by its `assetId`, and
shows "Processing" and the percent from the host's `assetUrls`. When the host passes a
new `assetUrls`, the block plays the video or says why it failed, and `onChange` is not
called. The rendered content tells learners that the video is still processing, or that
it is not available when it failed. When `uploadFile`
rejects, the block shows the error's message until another upload starts from
it and asks for the file again. When it rejects with the contract's
`UploadNotReadyError`, the host has the file or was sent it: the block shows the
error's message, sends the author to the library and never asks for the file
again. `upload_processing` says to add it from there when it is ready,
`upload_unconfirmed` to check it there again first
(`lib/upload-not-ready.ts`).

Each upload gets an `AbortSignal` of its own. When the author deletes the block
that is uploading, the editor aborts it and shows no error. An undo brings back
an empty placeholder. Moving the block or closing the editor does not abort it.

The editor sets no limit on the size or the number of videos: the host decides
what it accepts, and each video gets its own block. Other files that are
dropped, pasted or added after the first of a selection keep Plate's limits per
kind (`editor/plugins/media-kit.tsx`).

## Asset links

The contract's required `assetIds(config)` returns every `assetId` on a node of
the config, in document order, without duplicates. When an activity's content
is saved, the admin sends exactly these ids as the activity's asset links; the
server accepts only ready media library files of the org, and videos there that are
still processing. A media node without
an `assetId` (a non-persistent local preview) is not linked.

## Asset URLs

The host passes `assetUrls` to `Editor` and `Renderer`: a link per linked file,
`{ status, url, delivery }`, keyed by asset id. `delivery` is `file` when the URL is the
file and `hls` when it is an HLS manifest. A stored config holds a media node's
`assetId` and never its URL or delivery. Both entries give every asset node the
link from the map before rendering, and an asset node the host did not serve
has none. The editor drops the URL, the delivery and the status of every asset node from
the configs it hands to `onSave` and `onChange`. External media keeps its own
`url`.

A File block links to its file's URL. When the file's `delivery` is `hls` the URL
is no file to save, so the rendered block shows the name without a link and the
editor's toolbar offers no "Original".

## Video playback

An asset-backed video plays through `ui/media-video-player.tsx` (Vidstack), in
the editing surface and in the rendered content. An `hls` video plays with
`hls.js`, which is bundled with the package and loaded only when an `hls` video
comes into view. A video with no link, one that fails to load, and one the browser
cannot play show a message in place of the player.

## Styling

Components are Tailwind-styled and rely on the host's theme tokens (shadcn
semantics + a few extras: `brand-foreground`, `brand-active`, `highlight`,
`subtle-foreground`, `shadow-toolbar`, `animate-popover/zoom`,
`scrollbar-hide`). The admin app maps these onto its palette in `globals.css`
and scans this package via `@source`.

Ships TS source: the consuming Next app lists it (and the contract) in
`transpilePackages`, which keeps `'use client'` directives intact.

Swap point: `apps/admin/src/editor.config.tsx` is the only file in the admin
app that imports this package.
