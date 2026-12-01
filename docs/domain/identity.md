# Identity — Domain Spec

Identity owns the **person** and the authentication of the account.

## Model

The identity model is about the person and authentication - it defines what the auth adapter needs to provide
and is where the user profile lives. Identity owns the auth use cases like
authentication, session management, reset password flows.

A user identity on its own is not linked to an organization, a person can belong to many organizations in
different roles.

## Profile

The profile is what other members see of a person: a display name, a headline, a bio, a photo, and application-defined fields that are not files. It is global like the user: one profile per person, so it carries no org.

The photo is an asset, and an asset belongs to an org. The profile therefore names both the org and the asset. The photo must be a member image the person uploaded in that org. It is shown only inside that org, as a public image anyone with the link may load; a new photo is a new link. In another org the person has no photo until they upload one there. Unsetting the photo does not delete the file; the person deletes their own upload through assets once nothing references it.

## People for other contexts

Identity's service returns a set of people by id, each with their name, email, display name, headline, bio and photo. Organizations calls it for its commands and applies its rule in "People in an organization" to what it returns. A query that shows people, such as a member list or the authors of posts, joins identity's tables in its SQL under the same rule. Identity's own queries return only the caller's own profile, devices and notification settings.

## Notification settings and devices

A notification setting is a person's own choice about one category of notification on one channel: in the app, by email or by push, on or off. A person sets it for a community, for one space in a community when the category allows it, or for the org. Where the person has made no choice, the category's default applies. Identity keeps only the choices the person made. A person reads their own settings for a community or for the org: each category with its channels, what each is set to and what it would be without their own choice, and, for a category set per space, each space they can open. A community's settings also carry its digest schedule.

A device is one app install's push address: an iPhone app, an Android app or a browser. It records the provider, the token and keys the provider needs, and when the app last checked in. A person can have several devices, one per install, in each org they sign in to. A device the app has not checked in from for 30 days receives nothing until it checks in again, and a device the provider reports as gone is removed.

The notifications themselves, and their delivery by email and push, are automations' record of what it sent.

## Boundaries

- **identity ↔ organizations** - organizations owns the org user: which people belong to which organization, the roles they hold there and what those roles permit. Organizations reads people from identity for its commands, and its rule in "People in an organization" sets what an organization sees of a person, in commands and queries alike. Identity keeps notification settings and devices by person; organizations names the org users they belong to.
- **identity ↔ assets** - assets owns the photo file and the rule that only the uploader may attach it. Identity checks that rule before storing the reference, then has assets publish the new photo as a public image under the org user and withdraw the old one.
- **identity ↔ automations** - automations determines who an event concerns from the owning contexts' data, and stores and delivers notifications using categories and settings; identity keeps settings and devices.
- **identity ↔ discussion** - discussion owns follows and mutes on posts, spaces and chats; automations reads them for notifications.

## Tables

Identity writes these tables:

- `users` — the person: name, email and the id of their account in the auth provider.
- `user_profiles` — the profile other members see.
- `notification_settings` — the choices a person made about each category and channel.
- `devices` — each app install's push address.

Only Better Auth writes the auth provider's `ba_` tables, which hold accounts, sessions, organizations, memberships, API keys and connected apps, and it writes them through the auth adapter. Identity and organizations call Better Auth to change them, and no repository and no query reads them.

## Events

- `identity.user.created` — a person is created.
- `identity.user.updated` — a person's details change.
- `identity.profile.updated` — a person changed their profile.
- `identity.notification_settings.updated` — a person changed their notification settings, with the choices they made.
- `identity.device.registered`, `identity.devices.removed` — an app install registered for push, without its token, or devices were removed, by the person or because the provider reported them gone.

The settings and device events are a person's own state and have no public form: they are not automation triggers or webhook events.

`identity.user.deleted` is declared, and nothing emits it.
