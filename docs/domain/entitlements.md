# Entitlements — Domain Spec

Owns access truth: the student↔content access grant, its validity, and its lifecycle. The grant is **generic over content types** (course, download, community and event; podcast, … later): it references content by its identity, whatever the type, so one grant concept serves all content. A grant can also target a **bundle**, and then it is access to every item in it. Distinct from completion. This context absorbed the former `enrollments` surface. A person's place in a by-request or by-invite community space is a **space member**, owned here and not a grant.

## Scope

- Owns the **access grant**: a student↔content grant, its status, and its source.
- Owns the **space member**: a person's place in one by-request or by-invite community space. Not a grant.
- Owns granting access, listing grants, and revoking them.
- Owns who attends an event: an attendee is a person with an active grant to it, directly or through a bundle. Registering, adding and removing attendees, and the event's capacity check, are grants here.
- The grant references content by its identity, or a bundle by its identity (see the content domain spec).
- Access ≠ completion: a grant and progress move independently.
- Does **not** own money, content, or completion (progress).

## Capabilities

- Grant access — entitle a student to a piece of content or a bundle, with an optional expiry. Granting again makes a revoked or expired grant active. Granting to someone who already holds the grant sets the new expiry, and changes nothing when the expiry is the same.
- List grants — browse and filter grants by person, content item, bundle, content type, status or source, and search them by the holder's name or email or the title of what they open.
- Revoke a person's grant — revoke the direct grant one person holds to one content item or one bundle. For an event the person may revoke their own; anyone else needs to be able to manage its attendees.
- Register for an event — a member grants a `public` event to themselves.
- Resolve access — answer what a student can open right now (see Access resolution).
- Space membership — request, invite, approve, accept, decline, leave and remove a person's place in a by-request or by-invite space, and enforce that space's capacity.

## Model

- **Entitlement** — the access grant: the student it is for, a reference to the content it grants (identity, type, and display name), its status, its source, when it was granted, and when it expires (nullable = lifetime). Completion is not held here — it belongs to progress.
- **Status** — stored as `active | revoked`. The resolved status a reader returns is `active | expired | revoked`. `expired` is not a transition anyone performs and is not stored — it follows from `expires_at` having passed. Anything that is not `revoked` and not past `expires_at` resolves as active.
- **Source** — free text (`manual`, `self`, `automation`, `import`, integration ids, …). How the grant originated; defaults to `manual`. `self` is a member who registered for an event; `automation` is the Grant access action. There is no `purchase` source — entitlements has no billing footprint.
- **Target** — exactly one of a content item or a bundle. A grant to a bundle gives access to every item in the bundle for as long as the grant is active. The items are read from content when access is resolved, never copied onto the grant, so changing what's in the bundle changes what the grant opens.
- **Uniqueness** — one grant per student per piece of content or bundle, within an org. Identical for every content type.

Entitlement semantics are uniform across all content types: same lifecycle, same expiry rule, same uniqueness. The only per-type variation is which content type the grant points at. A community grant is that same grant. `requested` and `invited` are not grant statuses.

- **Grant to an event** — the same grant, decided with the event's status, times, type and capacity, which entitlements reads from content. A member registers for a `public` event that is published, hasn't started and isn't full, and that they don't already attend; a `private` event is never registered for. Staff, an API client or an automation grants an event to someone else while it is published and hasn't ended, and while it isn't full. Every grant to the event counts against its capacity, on either type: the count is taken and the grant written under a lock held on the event, so two grants can't take the last place at once. Lowering the capacity revokes nothing. A grant to a bundle that holds the event isn't checked against the event's capacity; the person attends from then on. Revoking a registration frees the place, and registering again brings the same grant back.

- **Space member** — one person's place in one by-request or by-invite space, on top of a grant to the community. Status `requested | invited | active | revoked`. A request is `requested` and approval sets `active`. An invitation is `invited` and acceptance sets `active`. Declining, refusing and leaving delete the row. Removal sets `revoked`. An all-members space has no space members. The row carries the community id. Capacity is enforced on approval and acceptance: entitlements reads the space's access rule and capacity from content first, then takes its own lock on the space for the length of the transaction and counts active rows.

## Access resolution

Entitlements holds the rule for whether a student can open a piece of content. Every other context's service calls entitlements for it, and none reads grants itself to make a decision. A query that returns only what a person can open filters with the same rule, written once as a condition in SQL that every such query uses.

A student can open a piece of content when they hold an active grant to it, or an active grant to a bundle that currently holds it. Active is one rule everywhere: not revoked and not past its expiry.

A bundle grant is resolved against the bundle's current items each time access is asked, never copied into one grant per item:

- A bundle's items change after it is granted. An item added reaches every holder at once, and an item removed leaves every holder at once, with nothing to backfill or clean up.
- Revoking or expiring the bundle grant ends access to everything it opened in one step.
- A student can hold a grant to a course and to a bundle containing it at the same time. Revoking one leaves the access the other gives.
- The grant keeps recording what was granted, the bundle, rather than a list of items.

Entitlements' service resolves access from its own records and the ids content gives it. Content returns which items a bundle holds, which bundles hold an item, and which communities are published and the bundles that hold them, each for a whole set of ids in one read; entitlements matches its grants against those ids. Its service never reads content's records itself.

Entitlements owns the grant and its access start. To resolve what a student can actually open right now, it composes its own grant state with the gating rules in **content** (drip relative to access start, unlock-on-completion) and the completion state in **progress**. The answer is composed by reading both; entitlements owns neither the rules nor the completion.

## What its queries return

Each list of people joins each person's name and photo by the rule in organizations' "People in an organization".

- **Grants** — every grant in the org, with its status as it reads now, its holder and the type and title of what it opens.
- **A course's learners** — one row per person a grant opens the course to, with the grant shown for them and their progress in the course.
- **An event's attendees** — the people an active grant opens the event to, with how they got their place and when.
- **A community's members** — the people an active grant opens the published community to, and the holders of `communities:read` on it, with whether each is team there.
- **A space's members** — the requests, invitations and places in a by-request or by-invite space.
- **Enrollment series** — the grants made per day over a window of days, for the org or for one item.
- **Event analytics** — an event's attendees now, how many came by each source, the direct grants now revoked, and the direct grants made per day up to the start.

## Boundaries

1. **entitlements ↔ organizations** — entitlements references the _org user_ it grants access to, not the person: a grant is access within one organization, and the same person entitled in two organizations holds two independent grants. Organizations owns that record. A grant list joins each holder's name, email and photo by the rule in "People in an organization", and searches and sorts holders by name or email.
2. **entitlements ↔ content** — entitlements references the content or bundle it grants, and reads a bundle's items, the bundles that hold an item, whether a community is published, and the content's gating rules through content during access resolution; content owns the content, the bundle and those rules. Deleting content or a bundle removes the grants to it. A space member references the space. Entitlements reads the space's access rule and capacity through content before it writes, and holds its own lock on the space while it checks capacity. Entitlements does not lock or write the space. For an event it reads the status, times, type and capacity through content, and never writes the event. A grant list joins the type and title of what each grant opens from content's tables, and searches, sorts and filters by them.
3. **entitlements ↔ progress** — entitlements reads completion during access resolution but never owns or stores it; progress owns completion.
4. **entitlements → automations** — automations reads who can open a space or a community, who holds a course or a community, who attends an event, and who moderates a community, to decide who a notification concerns. Entitlements answers; it sends nothing itself.

## Tables

Entitlements writes these tables:

- `entitlements` — the grants.
- `space_members` — the places in by-request and by-invite spaces.
- `entitlement_expiry_notices` and `entitlement_ending_soon_notices` — the expiry run's ledger of what it emitted.

## Events

- `entitlement.created` — a grant is made, or a revoked or expired one is made active again.
- `entitlement.updated` — a grant the person already holds gets another expiry.
- `entitlement.deleted`
- `entitlement.expired` — emitted by the expiry run. One event per grant whose `expires_at` has passed.
- `entitlement.ending_soon` — the same run, once per grant per community that grant opens, when the grant enters the seven days before `expires_at`. The data is the grant unchanged plus `communityId`.

The expiry run records every emission in its own ledger, one record per grant per term for an expiry and one per grant per community per term for a reminder. The term is the grant's expiry date at the time, so a renewed grant is expired and reminded again for its new term. That is what makes "once" true: within a term a grant is expired once and reminded once per community, however often the run fires and whatever happens to the outbox afterwards. Reminders go only for published communities. The grant row itself does not change.

- `entitlement.space_member.created`
- `entitlement.space_member.updated`
- `entitlement.space_member.deleted` — `metadata.previousStatus` is the status the row had. `requested` is a declined request, `invited` a refused invitation, `active` the member leaving.

Grant events carry the full entitlement snapshot; subscribers can tell content types apart from the content reference it carries. `entitlement.created`, `entitlement.updated` and `entitlement.deleted` name the person who made the change, except when the system made it. Space member events carry the space member row, including the community id.

## Relationship to progress

Access (entitlements) and completion (progress) move independently — a student can be granted access with zero progress, or have full progress after access has expired. Progress references that access exists; entitlements references completion for gating. Neither owns the other.

## Build state

Grants, space members, grants to events with their capacity lock, the expiry run with its notice ledger, `entitlement.ending_soon`, and the emission of `entitlement.expired` are built and **persisted**.
