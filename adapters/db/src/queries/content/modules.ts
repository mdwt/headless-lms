import { sql } from "drizzle-orm";
import type { ReadScope } from "@headless-lms/core/content";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  ActivityDetail,
  ActivityFile,
  ActivityListItem,
  JsonValue,
  ModuleActivity,
  ModuleListItem,
} from "@headless-lms/core/types";
import { covers } from "../access.js";
import type { QueryDb } from "../db.js";
import { isLibraryVideo, nullWhenRefused, type StoredFile } from "../file-links.js";
import { toDate } from "../../sql/values.js";
import { seesItem } from "./catalog.js";
import { activityIsPublished } from "../progress/sql.js";
import type { ContentQueryPorts } from "../content.js";

type ModuleRecord = {
  org_id: string | null;
  id: string | null;
  course_id: string;
  title: string;
  seq: number;
  created_at: Date | string;
  updated_at: Date | string;
  activities: ModuleActivity[];
};

export async function listModules(
  db: QueryDb,
  courseId: string,
  scope: ReadScope,
): Promise<ModuleListItem[]> {
  const published = activityIsPublished(sql`a`);
  const result = await db.execute<ModuleRecord>(sql`
    select m.org_id, m.id, m.course_id, m.title, m.seq, m.created_at, m.updated_at,
      coalesce(held.activities, '[]'::json) as activities
    from courses c
    left join modules m on m.org_id = c.org_id and m.course_id = c.id
    left join lateral (
      select json_agg(json_build_object(
          'id', a.id,
          'seq', a.seq,
          'title', nullif(btrim(a.settings ->> 'title'), ''),
          'type', a.settings #>> '{content,type}',
          'published', ${published})
        order by a.seq, a.id) as activities
      from activities a
      where a.org_id = m.org_id
        and a.module_id = m.id
        and (${covers(scope.reads, sql`c.id`)} or ${published})
    ) held on true
    where c.org_id = ${scope.orgId} and c.id = ${courseId} and ${seesItem(scope, sql`c`)}
    order by m.seq, m.id
  `);
  if (result.rows.length === 0) {
    throw new NotFoundError("Course", courseId);
  }
  return result.rows.flatMap((row) =>
    row.org_id === null || row.id === null
      ? []
      : [
          {
            orgId: row.org_id,
            id: row.id,
            courseId: row.course_id,
            title: row.title,
            seq: row.seq,
            createdAt: toDate(row.created_at),
            updatedAt: toDate(row.updated_at),
            activities: row.activities,
          },
        ],
  );
}

type LinkedFile = Omit<ActivityFile, "url" | "delivery"> & StoredFile;

type ActivityRecord = {
  org_id: string | null;
  id: string | null;
  module_id: string;
  course_id: string;
  seq: number;
  settings: JsonValue | null;
  created_at: Date | string;
  updated_at: Date | string;
  files: LinkedFile[];
};

type PlayedAs = Pick<ActivityFile, "url" | "delivery">;

const NOT_PLAYED: PlayedAs = { url: null, delivery: null };

async function playedAs(ports: ContentQueryPorts, file: LinkedFile): Promise<PlayedAs | null> {
  if (file.status !== "ready") {
    return NOT_PLAYED;
  }
  if (!isLibraryVideo(file)) {
    return { url: await ports.links.sign(file.key, file.filename), delivery: "file" };
  }
  return nullWhenRefused(async () => {
    const { url, delivery } = await ports.links.video(
      { id: file.assetId, host: file.host, key: file.key },
      file.filename,
    );
    return { url, delivery };
  });
}

function signedOnce(ports: ContentQueryPorts) {
  const signed = new Map<string, Promise<PlayedAs | null>>();
  return async (file: LinkedFile): Promise<ActivityFile | null> => {
    const signing = signed.get(file.assetId) ?? playedAs(ports, file);
    signed.set(file.assetId, signing);
    const played = await signing;
    return (
      played && {
        assetId: file.assetId,
        seq: file.seq,
        filename: file.filename,
        contentType: file.contentType,
        size: file.size,
        kind: file.kind,
        status: file.status,
        ...played,
      }
    );
  };
}

type ActivityTarget = { courseId: string } | { activityId: string };

async function readActivities(
  db: QueryDb,
  ports: ContentQueryPorts,
  target: ActivityTarget,
  scope: ReadScope,
): Promise<ActivityListItem[]> {
  const activityId = "activityId" in target ? target.activityId : undefined;
  const courseId =
    "courseId" in target
      ? sql`${target.courseId}`
      : sql`(select one.course_id from activities one where one.org_id = ${scope.orgId} and one.id = ${target.activityId})`;
  const result = await db.execute<ActivityRecord>(sql`
    select a.org_id, a.id, a.module_id, a.course_id, a.seq, a.settings,
      a.created_at, a.updated_at,
      coalesce(linked.files, '[]'::json) as files
    from courses c
    left join activities a
      on a.org_id = c.org_id
      and a.course_id = c.id
      and (${covers(scope.reads, sql`c.id`)} or ${activityIsPublished(sql`a`)})
      ${activityId === undefined ? sql`` : sql`and a.id = ${activityId}`}
    left join modules m on m.org_id = a.org_id and m.id = a.module_id
    left join lateral (
      select json_agg(json_build_object(
          'assetId', f.id,
          'seq', aa.seq,
          'key', f.key,
          'filename', f.filename,
          'contentType', f.content_type,
          'size', f.size,
          'kind', f.kind,
          'status', f.status,
          'host', f.host,
          'source', f.source)
        order by aa.seq, aa.id) as files
      from activity_assets aa
      join assets f on f.org_id = aa.org_id and f.id = aa.asset_id and f.status <> 'pending'
      where aa.org_id = a.org_id and aa.activity_id = a.id
    ) linked on true
    where c.org_id = ${scope.orgId} and c.id = ${courseId} and ${seesItem(scope, sql`c`)}
    order by m.seq, a.seq, a.id
  `);
  if (result.rows.length === 0) {
    throw "courseId" in target
      ? new NotFoundError("Course", target.courseId)
      : new NotFoundError("Activity", target.activityId);
  }
  const activities = result.rows.flatMap((row) =>
    row.org_id === null || row.id === null ? [] : [{ ...row, org_id: row.org_id, id: row.id }],
  );
  const toFile = signedOnce(ports);
  return Promise.all(
    activities.map(async (row) => ({
      orgId: row.org_id,
      id: row.id,
      moduleId: row.module_id,
      courseId: row.course_id,
      seq: row.seq,
      settings: row.settings,
      createdAt: toDate(row.created_at),
      updatedAt: toDate(row.updated_at),
      files: (await Promise.all(row.files.map(toFile))).filter((file) => file !== null),
    })),
  );
}

export function listActivities(
  db: QueryDb,
  ports: ContentQueryPorts,
  courseId: string,
  scope: ReadScope,
): Promise<ActivityListItem[]> {
  return readActivities(db, ports, { courseId }, scope);
}

export async function getActivity(
  db: QueryDb,
  ports: ContentQueryPorts,
  activityId: string,
  scope: ReadScope,
): Promise<ActivityDetail> {
  const [activity] = await readActivities(db, ports, { activityId }, scope);
  if (!activity) {
    throw new NotFoundError("Activity", activityId);
  }
  return activity;
}
