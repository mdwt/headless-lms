# Assets — Domain Spec

Owns the org's stored files: the registry of what exists, where it lives, who put it there, the upload flow, and the links files are served by. The bytes live in object storage; the registry lives here. Every other domain references a file by its asset id and never reads bytes.

## Scope

- Owns the **asset**: a registry entry for one stored object, its lifecycle, and the org-scoped location it lives under.
- Owns the upload flow and the signed links files are served by, so file bytes go straight between the client and storage.
- Owns the rule that a file nothing references may be deleted and a file something references may not.
- Owns nothing about the storage backend itself or the domain objects that reference an asset.

## Two sources, one registry

A file enters the registry from one of two places, and the `source` of an asset says which.

**Library.** Files in the org's media library: a course video, an inline image, a download product's files, a course or community thumbnail, a space's cover, background or icon. A holder of `media:write` uploads to the library. A holder of a course's, download's or community's write permission uploads for that item, and the file records the item it was uploaded for. The file belongs to the org. A holder of `media:read` sees the whole library and attaches any of its files; anyone else attaches a file to an item only when it was uploaded for that same item. A member reaches a library file only with content a grant covers: the activity that links it, the download that lists it, the course or community whose thumbnail it is.

**Member.** A person uploads a file of their own: a profile photo, a post cover, a message attachment. The file belongs to that person. Only they can finalize it or attach it. While nothing references it, they or a holder of `media:delete` may delete it. Who may see it follows the thing it is attached to.

Both sources share the registry row, the storage key, the presigned upload, the file links, the pending-to-ready lifecycle, and the deletion rule. They differ in who may upload, what is allowed, who owns the file, where it is listed, how it is served, and how it dies.

|                    | Library                                                                                                                                         | Member                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Who uploads        | holders of `media:write`, or of an item's write permission for that item                                                                        | any org user                                                                             |
| What is allowed    | any content type                                                                                                                                | images only, size-capped when finalized                                                  |
| Who owns it        | the org; `uploaded_by` records the org user                                                                                                     | the uploading org user                                                                   |
| Where it is listed | the media library                                                                                                                               | `source=member` in the library, never by default                                         |
| How it is served   | to holders of `media:read`, and to holders of the write permission of the item it was uploaded for; with the content a grant covers to a member | with the profile, post or message it is attached to                                      |
| Who deletes it     | holders of `media:delete`, when nothing references it                                                                                           | the uploader or a holder of `media:delete`, when nothing references it; the hourly sweep |

## Model

### Entities (persisted)

- **Asset** — the registry entry for a stored object: its org, storage location, filename, content type, size, `kind`, `source`, status, who uploaded it, and when. Every asset belongs to an org, and all access is scoped to that org.
  - `kind` is the media class and nothing else: `image`, `video`, `audio` or `document`. The server derives it from the content type at upload. The client never chooses it.
  - `source` is where the file came from: `library` or `member`.
  - `status` is `pending` until the upload is confirmed, then `ready`. Only a ready asset is ever served or attached.
  - `uploaded_by` is the org user who uploaded it, for both sources.
  - A library file uploaded for a course, a download or a community records that item.

### Not persisted

- **Upload ticket** — a short-lived link handed to the client for a single upload. Generated on demand, never stored.
- **Public image** — a copy of an image that anyone who sees the thing may see: a person's profile photo, the thumbnail or cover of a published course, download, community, event (published or canceled) or post, and the cover, background and icon of a space in a published community. It lives under `public/<org>/<owner>/<asset>` in storage, which anyone may read, and is cached for good; a new image is a new copy at a new link. Reads return its public link.
- **File link** — a signed storage link to a file, for every file that is not a public image: a file an activity links, a file in a download, a file attached to an event, a file shown in a post, a message attachment, a person's own upload, a library file, and the thumbnail or cover of an item that is not published, and the images of a space in a community that is not published. Every read that returns something holding such a file carries the file's link, once the domain that owns the thing has decided the caller may see it. The link goes straight to storage. A link is signed when the read is made and expires a set time after, six hours by default, set when the server is deployed. Reading the thing again returns fresh links. There is no request for a file by its asset id alone.

## Capabilities

- **Request an upload** — register a pending asset and hand back a short-lived upload link. A holder of `media:write` registers a library file; a holder of an item's write permission registers one for that item. Any org user registers a member file, which must be an image.
- **Confirm an upload** — once the client has uploaded, read the stored object's size and content type from storage and mark the asset ready. The content type is the one stored with the object; the bytes are not inspected. The media class is derived again from it. A member file is first copied to a location its upload link does not reach, and its size and content type are read from that copy, so the upload cannot be replaced between the check and the move. A member file whose stored content type is not an image, or whose size is over the configured limit, is discarded instead, the upload and the copy both, and the caller is told why. Only the uploader confirms a member file; whoever a library file is served to confirms it. Only a pending asset is confirmed; confirming a ready one changes nothing, and two confirms of the same upload at once leave one ready file.
- **Sign file links** — once the domain that owns the thing has decided the caller may see it, hand back a signed storage link to each ready file it asks for: a plain link to display it, or a download link that saves under a given name. Every link lives for the same set time from when it is signed. A library file carries its links when holders of `media:read`, or holders of the write permission of the item it was uploaded for, read it; a member file carries its link with what it is attached to, and for its uploader when they finalize it.
- **Publish public images** — given an owner (an org user, an item or a space) and the images it should show, possibly none, make the owner's public copies exactly those: remove any other copy under the owner, and copy each ready image there if it is not yet. The domain that owns the thing calls it after every change that can change the image or who may see it: a new photo, publishing, unpublishing, canceling, removing or deleting. A storage failure is logged and does not fail the change.
- **Browse the library** — list and read assets, scoped to the org. A holder of `media:read` sees the whole library; a holder of an item's write permission sees the files uploaded for that item. The list is the library unless `source=member` is asked for.
- **Remove an asset** — delete the registry entry, then the stored object and any public copy of it. An asset still referenced by content, a post, a message or a profile cannot be removed: the references refuse the delete, a profile photo through identity's read of the files it uses, and storage is not touched. Nothing that removes the referencing record removes the asset. Deleting the organization deletes its assets and clears any profile photo that was one of them.
- **Remove own upload** — the uploader removes their own member file while nothing references it. A holder of `media:delete` may remove it too, under the same rule.
- **Sweep unattached uploads** — an hourly job removes member files older than an hour that nothing references. Content, discussion and identity each say which of those files they use, in one read each. The hour is the assets domain's rule. A file attached while the sweep runs is kept. An upload link keeps working until it expires, even after its upload is confirmed or refused, so the sweep also removes any object in the org's member upload location that no asset holds and that was last written longer ago than an upload link lives, and any public copy whose asset no longer exists.

## Boundaries

1. **assets → organizations** — every asset is scoped to an org and `uploaded_by` is an org user; an operation resolves the caller's active org before touching anything, and one org cannot see another's assets.
2. **assets ↔ content** — an activity references the assets it uses; a download lists its files; a course and a community reference a thumbnail; a space references a cover, a background and an icon. Assets owns the objects; content owns the structure. A read of the item carries a signed link per file, after content has checked that the caller may see the item. The thumbnail of a published item, and the images of a space in a published community, are public images, published and withdrawn by content.
3. **assets ↔ discussion** — a post references its cover and a message references its attachments. Both must be member images the author uploaded. A read of the post or message carries a signed link per file, for a reader who can open the post, takes part in the chat, or holds `communities:moderate` on the community while the message is flagged. The cover of a published post is a public image, published and withdrawn by discussion.
4. **assets ↔ identity** — a profile references its photo, which must be a member image the person uploaded. A profile is global and a photo belongs to an org, so the reference names the org as well as the asset. The photo is a public image under the org user it belongs to, published and withdrawn by identity, and shown only inside that org.
5. **assets ↔ the queries that return files** — a query that returns a course, an activity, a download, an event, a post, a message or a person carries each file's public link, or a link signed by assets, and only for an item its access rule lets the caller see.
6. **assets ↔ the scheduler** — the hourly sweep is a job assets defines and the scheduler runs, not a system automation; no org can switch it off.
7. **assets ↔ entitlements** — assets never decides who may fetch a file. A member is handed a file only after entitlements has confirmed access to the content that uses it.

## Tables

Assets writes one table:

- `assets` — the registry of stored files, both sources.

## Events

- `asset.created` — an upload was requested and its asset registered as pending.
- `asset.ready` — an upload was confirmed and its asset is ready.
- `asset.deleted` — an asset was removed: by a person, by the hourly sweep, or because a member file failed its check when confirmed.

## Build state

Built and **persisted**, including both sources, the member upload path, file links on every read that returns a file, the deletion rule and the sweep.
