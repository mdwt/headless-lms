import { sql, type SQL } from "drizzle-orm";
import { CONTENT_SETTINGS_NAMESPACE } from "@headless-lms/core/content";
import type { ReadScope } from "@headless-lms/core/content";
import { UNNAMED_MEMBER } from "@headless-lms/core/identity";
import { eventSettingsDefaults } from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  EventCalendarEntry,
  EventDetail,
  EventFile,
  EventListItem,
  EventLocation,
  EventRecording,
  EventSort,
  EventStatus,
  EventType,
  EventsQuery,
  Page,
} from "@headless-lms/core/types";
import { contains } from "../../sql/contains.js";
import { covers, holdsActiveGrant, openItems } from "../access.js";
import type { QueryDb } from "../db.js";
import { eventSeen, eventTypeOf } from "../event-sight.js";
import { personBadge } from "../organizations/sql.js";
import { toDate } from "../../sql/values.js";
import { pageBounds, toPage, type Counted, type PageRequest } from "../page.js";
import { imageUrl } from "./images.js";
import type { ContentQueryPorts } from "../content.js";

const EVENT_FACES = 10;

interface FaceRecord {
  orgUserId: string;
  name: string | null;
  imageAssetId: string | null;
}

interface FileRecord {
  orgId: string;
  id: string;
  eventId: string;
  assetId: string;
  seq: number;
  displayName: string | null;
  createdAt: string;
  updatedAt: string;
  filename: string;
  contentType: string;
  size: number;
  key: string;
}

type EventRecord = Counted & {
  org_id: string;
  id: string;
  title: string;
  description: string;
  thumbnail_asset_id: string | null;
  thumbnail_key: string | null;
  status: EventStatus;
  starts_at: Date | string;
  ends_at: Date | string;
  time_zone: string;
  location: EventLocation | null;
  recording: EventRecording | null;
  settings_type: EventType;
  settings_capacity: number | null;
  settings_notifications: boolean;
  settings_replay: boolean;
  created_at: Date | string;
  updated_at: Date | string;
  attendee_count: number;
  places_left: number | null;
  faces: FaceRecord[];
  attending: boolean;
  files: FileRecord[];
  app_domain: string | null;
};

interface EventsFilter extends Omit<EventsQuery, "page" | "pageSize"> {
  id?: string;
}

function orderingOf(sort: EventSort | undefined): SQL {
  const direction = sort?.startsWith("-") ? sql`desc` : sql`asc`;
  const column = sort?.replace(/^-/, "") === "title" ? sql`lower(m.title)` : sql`m.starts_at`;
  return sql`${column} ${direction}, m.id ${direction}`;
}

function conditionsOf(filter: EventsFilter): SQL[] {
  const conditions: SQL[] = [
    eventSeen(sql`s.status`, sql`s.settings_type`, sql`s.reads`, sql`s.attending`),
  ];
  const search = filter.search?.trim();
  if (filter.id !== undefined) {
    conditions.push(sql`s.id = ${filter.id}`);
  }
  if (search) {
    conditions.push(contains(sql`s.title`, search));
  }
  if (filter.status) {
    conditions.push(sql`s.status = ${filter.status}`);
  }
  if (filter.from) {
    conditions.push(sql`s.ends_at > ${filter.from.toISOString()}::timestamptz`);
  }
  if (filter.to) {
    conditions.push(sql`s.starts_at < ${filter.to.toISOString()}::timestamptz`);
  }
  if (filter.when === "upcoming") {
    conditions.push(sql`s.ends_at > now()`);
  }
  if (filter.when === "past") {
    conditions.push(sql`s.ends_at <= now()`);
  }
  if (filter.attending !== undefined) {
    conditions.push(filter.attending ? sql`s.attending` : sql`not s.attending`);
  }
  if (filter.permitted !== undefined) {
    conditions.push(filter.permitted ? sql`s.reads` : sql`not s.reads`);
  }
  return conditions;
}

const filesOf = sql`left join lateral (
  select json_agg(json_build_object(
      'orgId', ea.org_id,
      'id', ea.id,
      'eventId', ea.event_id,
      'assetId', ea.asset_id,
      'seq', ea.seq,
      'displayName', ea.display_name,
      'createdAt', ea.created_at,
      'updatedAt', ea.updated_at,
      'filename', fa.filename,
      'contentType', fa.content_type,
      'size', fa.size,
      'key', fa.key)
    order by ea.seq, ea.id) as rows
  from event_assets ea
  join assets fa on fa.org_id = ea.org_id and fa.id = ea.asset_id and fa.status = 'ready'
  where ea.org_id = m.org_id and ea.event_id = m.id and (m.reads or m.attending)
) files on true`;

async function readEvents(
  db: QueryDb,
  ports: ContentQueryPorts,
  scope: ReadScope,
  filter: EventsFilter,
  request: PageRequest,
  withFiles: boolean,
): Promise<Page<EventRecord>> {
  const orgId = scope.orgId;
  const org = sql`${orgId}`;
  const result = await db.execute<EventRecord>(sql`
    with seen as (
      select ev.org_id, ev.id, ev.title, ev.description, ev.thumbnail_asset_id, ev.status,
        ev.starts_at, ev.ends_at, ev.time_zone, ev.location, ev.recording,
        ev.created_at, ev.updated_at,
        ${eventTypeOf(sql`st`)} as settings_type,
        (st.value ->> 'capacity')::int as settings_capacity,
        coalesce((st.value ->> 'notifications')::boolean, ${eventSettingsDefaults.notifications})
          as settings_notifications,
        coalesce((st.value ->> 'replay')::boolean, ${eventSettingsDefaults.replay})
          as settings_replay,
        ${covers(scope.reads, sql`ev.id`)} as reads,
        ${holdsActiveGrant(org, sql`${scope.viewerId}`, sql`ev.id`)} as attending
      from events ev
      left join settings st
        on st.org_id = ev.org_id and st.namespace = ${CONTENT_SETTINGS_NAMESPACE} and st.scope_id = ev.id
      where ev.org_id = ${orgId}
    ),
    matched as (
      select s.* from seen s
      where ${sql.join(conditionsOf(filter), sql` and `)}
    ),
    paged as (
      select m.id, (row_number() over (order by ${orderingOf(filter.sort)}))::int as ordinal
      from matched m
      order by ordinal
      ${pageBounds(request)}
    )
    select counted.total, paged.ordinal as position,
      m.org_id, m.id, m.title, m.description, m.thumbnail_asset_id,
      thumb.key as thumbnail_key,
      m.status, m.starts_at, m.ends_at, m.time_zone,
      case when m.reads or m.attending then m.location end as location,
      case when m.reads or (m.attending and m.ends_at <= now() and m.settings_replay)
        then m.recording end as recording,
      m.settings_type, m.settings_capacity,
      m.settings_notifications,
      m.settings_replay, m.created_at, m.updated_at,
      coalesce(attendance.total, 0) as attendee_count,
      case when m.settings_capacity is not null
        then greatest(m.settings_capacity - coalesce(attendance.total, 0), 0) end as places_left,
      coalesce(faces.rows, '[]'::json) as faces,
      coalesce(m.attending, false) as attending,
      ${withFiles ? sql`coalesce(files.rows, '[]'::json)` : sql`'[]'::json`} as files,
      app.domain as app_domain
    from (select count(*)::int as total from matched) counted
    left join paged on true
    left join matched m on m.id = paged.id
    left join assets thumb
      on thumb.org_id = m.org_id and thumb.id = m.thumbnail_asset_id and thumb.status = 'ready'
    left join lateral (
      select count(distinct a.org_user_id)::int as total
      from ${openItems(org)} a
      where a.content_id = paged.id
    ) attendance on true
    left join lateral (
      select json_agg(json_build_object(
          'orgUserId', top.org_user_id,
          'name', badge.display_name,
          'imageAssetId', badge.image_asset_id)
        order by top.granted_at, top.org_user_id) as rows
      from (
        select a.org_user_id,
          coalesce(min(a.granted_at) filter (where a.direct), min(a.granted_at)) as granted_at
        from ${openItems(org)} a
        where a.content_id = paged.id
        group by a.org_user_id
        order by 2, 1
        limit ${EVENT_FACES}
      ) top
      join lateral ${personBadge(ports.roles.defaults, org, sql`top.org_user_id`, sql`null`)} badge
        on true
    ) faces on true
    ${withFiles ? filesOf : sql``}
    left join apps app on app.org_id = m.org_id and app.community
    order by paged.ordinal
  `);
  return toPage(result.rows, request, (row) => row);
}

async function toListItem(ports: ContentQueryPorts, row: EventRecord): Promise<EventListItem> {
  const thumbnailUrl = await imageUrl(ports, {
    orgId: row.org_id,
    ownerId: row.id,
    assetId: row.thumbnail_asset_id,
    key: row.thumbnail_key,
    shownPublicly: row.status !== "draft",
  });
  return {
    orgId: row.org_id,
    id: row.id,
    type: "event",
    title: row.title,
    description: row.description,
    thumbnailAssetId: row.thumbnail_asset_id,
    thumbnailUrl,
    status: row.status,
    startsAt: toDate(row.starts_at),
    endsAt: toDate(row.ends_at),
    timeZone: row.time_zone,
    location: row.location,
    recording: row.recording,
    settings: {
      type: row.settings_type,
      capacity: row.settings_capacity,
      notifications: row.settings_notifications,
      replay: row.settings_replay,
    },
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
    attendeeCount: row.attendee_count,
    placesLeft: row.places_left,
    attendees: row.faces.map((face) => ({
      orgUserId: face.orgUserId,
      name: face.name ?? UNNAMED_MEMBER,
      avatarUrl: face.imageAssetId
        ? ports.fileUrls.publicImage(row.org_id, face.orgUserId, face.imageAssetId)
        : null,
    })),
    attending: row.attending,
  };
}

async function toFile(ports: ContentQueryPorts, file: FileRecord): Promise<EventFile> {
  return {
    orgId: file.orgId,
    id: file.id,
    eventId: file.eventId,
    assetId: file.assetId,
    seq: file.seq,
    displayName: file.displayName,
    createdAt: toDate(file.createdAt),
    updatedAt: toDate(file.updatedAt),
    filename: file.filename,
    contentType: file.contentType,
    size: file.size,
    url: await ports.links.sign(file.key, file.displayName ?? file.filename),
  };
}

export async function listEvents(
  db: QueryDb,
  ports: ContentQueryPorts,
  query: EventsQuery,
  scope: ReadScope,
): Promise<Page<EventListItem>> {
  const { page, pageSize, ...filter } = query;
  const found = await readEvents(db, ports, scope, filter, { page, pageSize }, false);
  return { ...found, rows: await Promise.all(found.rows.map((row) => toListItem(ports, row))) };
}

async function readEvent(
  db: QueryDb,
  ports: ContentQueryPorts,
  eventId: string,
  scope: ReadScope,
  withFiles: boolean,
): Promise<EventRecord> {
  const found = await readEvents(
    db,
    ports,
    scope,
    { id: eventId },
    { page: 1, pageSize: 1 },
    withFiles,
  );
  const [row] = found.rows;
  if (!row) {
    throw new NotFoundError("Event", eventId);
  }
  return row;
}

export async function getEvent(
  db: QueryDb,
  ports: ContentQueryPorts,
  eventId: string,
  scope: ReadScope,
): Promise<EventDetail> {
  const row = await readEvent(db, ports, eventId, scope, true);
  const [event, files] = await Promise.all([
    toListItem(ports, row),
    Promise.all(row.files.map((file) => toFile(ports, file))),
  ]);
  return { ...event, files };
}

export async function getEventCalendarEntry(
  db: QueryDb,
  ports: ContentQueryPorts,
  eventId: string,
  scope: ReadScope,
): Promise<EventCalendarEntry> {
  const row = await readEvent(db, ports, eventId, scope, false);
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    startsAt: toDate(row.starts_at),
    endsAt: toDate(row.ends_at),
    location: row.location,
    appDomain: row.app_domain,
  };
}
