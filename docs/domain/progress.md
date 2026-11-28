# Progress — Domain Spec

Owns per-student progress through the lessons and assessments of a course — what's been started, how far into each item the student is, and what's complete — plus the percentage derived against the course's current structure. It owns the progress fact.

## Scope

- Owns **progress state**: for each student, a record per lesson or assessment they've started, holding their position within it and whether it's complete; a course record per course they've started, holding their last activity and how many lessons they've completed; plus the derived per-module and per-course percentage.
- Per-student, per-lesson/assessment — high-frequency and activity-driven.
- Records a start when a student opens an item, updates their position as the player reports it, and records completion when the item's rule is satisfied.
- References lessons and assessments (courses) and the org user (organizations).

## Capabilities

- **Record a start** — when a student opens a lesson or assessment, create its progress record. Access is gated by entitlements first (see boundaries); progress only records once the student is allowed in.
- **Record position** — update a student's position within a lesson or assessment as it is reported, so they can resume where they left off.
- **Evaluate and record completion** — apply the item's completion rule to the reported position and mark the record complete when satisfied (e.g. a video watched past its threshold, a lesson marked complete, an assessment finished). Cascades to module and course completion when the last item is done.
- **Report progress** — return a student's progress for a course (what's complete, the derived percentage, and which item to resume), or for a single item (its completion and the position to resume within it). Resume is relative to the scope asked: a course resolves which item; an item resolves the position within it.

## Model

### Entities (persisted)

- **Progress record** — one per student per lesson or assessment they've started: the student, what it refers to, when it was started, the student's **position** within it, and when it was completed (unset until finished). It records the student's progress through that item — the position to resume from and whether the completion rule has been met. The source of truth; everything else derives from these records.
- **Course record** — one per student per course, opened when they first touch any lesson of the course. It holds when they started, their **last activity** (their latest write on any lesson of the course), the number of **lessons completed** (completed lessons and assessments among the course's published ones), and when the course was completed (unset until every published lesson is). Progress keeps it in the same transaction as the lesson record, so admin lists can sort many learners by progress or last activity without reading every lesson record.
- **Module record** — created complete when the student completes the last published lesson of a module.

### Position is a typed payload

Position means different things per item type — a timestamp into a video, a page in a document, a scroll point in text — so it is stored as an opaque payload and interpreted by the service according to the item's type. The database holds a blob; the service is the only thing that understands its shape, both when updating it from a player report and when evaluating the completion rule against it. This mirrors how lesson content is itself a typed payload.

### Derived (not stored)

- **Progress percentage** — lessons completed ÷ the course's current published lessons and assessments, computed on read. Never a stored field — deriving it is what keeps progress correct when structure changes. Sorting learners by progress sorts by lessons completed.
- **Resume point** — relative to what's requested. Asked for a course, it resolves which item to return to (the most recently engaged record in that course) and that item's position. Asked for a single item, it resolves the position within that item (e.g. the timestamp to seek a video to). Same records, different granularity by scope — derived, not stored separately.

## Completion is relative to mutable structure

Progress is measured against the course's current published structure, so adding or removing lessons or assessments changes the denominator. Progress stores a record per started item and derives the percentage on read against the current structure — never a frozen percentage. Add a lesson and the denominator grows; every student's percentage adjusts on the next read without any backfill.

Lessons completed counts only published lessons, so it follows structure too. Progress listens for courses' lesson updated, lesson deleted and module deleted events and recounts the course records they affect, a lesson update only when it changed whether the lesson is published: a lesson that is unpublished or deleted stops counting for the students who completed it, and one that is published again counts again. A recount changes neither last activity nor completion.

A report and a recount of the same course never overlap. A report holds the course shared for its transaction and reads the course's lessons after taking it; a recount holds it alone and reads the lessons after taking it, so it waits for the reports under way and the reports that start meanwhile wait for it. Whichever finishes last counts against the lessons as they are then.

## Boundaries

1. **progress → courses** — progress references the lessons and assessments it tracks and reads the current structure to derive percentage; courses owns that structure and knows nothing of progress.
2. **progress → entitlements** — opening an item is gated: entitlements resolves access (active grant, unlocked by drip/unlock rules) before progress records a start. Entitlements also reads progress during access resolution to evaluate those unlock rules. Entitlements decides access; progress records activity.
3. **progress → organizations** — progress references the org user on each record; organizations owns the org user.

## Events

- `progress.started` — a student began a target.
- `progress.completed` — a target's completion rule was satisfied.

Both name the student and the target. One event pair covers every target type, so new content types don't add events. Module and course completions cascade as `progress.completed` with the container as target — a derived milestone against the structure as of that moment, not a durable fact. Opening the course record on the first lesson emits no event of its own; that lesson's `progress.started` marks it. Position updates are not evented.

## How progress accrues

A worked example for context. Take a course with one module holding a video lesson and an assessment — two completable things, so the denominator is two.

A student is enrolled (a grant in entitlements) and opens the course. They have no progress records yet, so the course reads 0%. They click the video: the open is gated first — entitlements confirms their grant is active and the video isn't locked by drip or an unlock rule — and once allowed, progress creates the lesson record and the course record, and emits `progress.started` with the lesson as target. As they watch, the player reports position every few seconds and progress updates the record, so leaving at ten minutes into a thirteen-minute video means they resume at ten minutes. Each report moves the course record's last activity. When the position passes the completion threshold, progress records completion, the course record counts one lesson completed, and the course reads 50% (`progress.completed`).

They move to the assessment. Same gate — entitlements may have it locked until the video is complete, which it now is, so access resolves. Progress records the start, then the completion when they finish, and the course reads 100% (`progress.completed` for the assessment, then cascading with the module and the course as targets).

Progress stores a record per lesson or assessment and a course record with the lessons completed, never a running percentage; the percentage is derived on read. If the author later adds a third one, the denominator becomes three and the same student reads two-thirds on the next read, with nothing to recompute.

## Relationship to entitlements

Progress and access (entitlements) move independently — a student can be enrolled with no progress, or have full progress after access has expired. Access comes from grants; progress comes from activity against structure.

## Build state

Built and **persisted**.
