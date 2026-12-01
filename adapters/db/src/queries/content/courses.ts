import { sql, type SQL } from "drizzle-orm";
import type { ItemReadScope } from "@headless-lms/core/content";
import { courseSettingsDefaults } from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  CourseDetail,
  CourseListItem,
  CourseSettings,
  CourseStatus,
  ListCoursesQuery,
  Page,
} from "@headless-lms/core/types";
import { contains } from "../../repositories/contains.js";
import { holdsActiveGrant } from "../access.js";
import type { QueryDb } from "../db.js";
import { toDate } from "../organizations/sql.js";
import { pageBounds, toPage, type Counted, type PageRequest } from "../page.js";
import {
  CONTENT_SETTINGS,
  activityIsPublished,
  opensByGrant,
  percentOf,
  seesItem,
  sortOf,
  thumbnailUrl,
  type ContentQueryPorts,
} from "./catalog.js";

type CourseRecord = Counted & {
  org_id: string;
  id: string;
  title: string;
  slug: string;
  description: string;
  status: CourseStatus;
  category: string;
  thumbnail_asset_id: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  settings: Partial<CourseSettings> | null;
  thumbnail_key: string | null;
  lesson_count: number;
  granted: boolean;
  completed_lessons: number;
  started_lessons: number;
  percent: number;
  completed_at: Date | string | null;
};

const SORTS: Record<string, SQL> = {
  title: sql`lower(m.title)`,
  slug: sql`m.slug`,
  status: sql`m.status`,
  category: sql`lower(m.category)`,
  createdAt: sql`m.created_at`,
  updatedAt: sql`m.updated_at`,
};

interface CourseFilter extends Omit<ListCoursesQuery, "page" | "pageSize"> {
  id?: string;
}

function conditionsOf(scope: ItemReadScope, filter: CourseFilter): SQL[] {
  const course = sql`c`;
  const conditions: SQL[] = [sql`c.org_id = ${scope.orgId}`, seesItem(scope, course)];
  const search = filter.search?.trim();
  if (filter.id !== undefined) {
    conditions.push(sql`c.id = ${filter.id}`);
  }
  if (filter.status) {
    conditions.push(sql`c.status = ${filter.status}`);
  }
  if (filter.category) {
    conditions.push(sql`c.category = ${filter.category}`);
  }
  if (search) {
    conditions.push(
      sql`(${contains(sql`c.title`, search)} or ${contains(sql`c.category`, search)})`,
    );
  }
  if (filter.granted !== undefined) {
    const granted = opensByGrant(scope, course);
    conditions.push(filter.granted ? granted : sql`not ${granted}`);
  }
  return conditions;
}

async function toCourse(ports: ContentQueryPorts, row: CourseRecord): Promise<CourseListItem> {
  return {
    orgId: row.org_id,
    id: row.id,
    type: "course",
    title: row.title,
    slug: row.slug,
    description: row.description,
    status: row.status,
    category: row.category,
    thumbnailAssetId: row.thumbnail_asset_id,
    settings: { ...courseSettingsDefaults, ...row.settings },
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
    thumbnailUrl: await thumbnailUrl(ports, {
      orgId: row.org_id,
      id: row.id,
      published: row.status === "published",
      assetId: row.thumbnail_asset_id,
      key: row.thumbnail_key,
    }),
    lessonCount: row.lesson_count,
    progress: row.granted
      ? {
          percent: row.percent,
          completedLessons: row.completed_lessons,
          startedLessons: row.started_lessons,
          completedAt: toDate(row.completed_at),
        }
      : null,
  };
}

async function readCourses(
  db: QueryDb,
  ports: ContentQueryPorts,
  scope: ItemReadScope,
  filter: CourseFilter,
  request: PageRequest,
): Promise<Page<CourseListItem>> {
  const { key, way } = sortOf(filter.sort, "-createdAt");
  const viewer = sql`${scope.viewerId}`;
  const result = await db.execute<CourseRecord>(sql`
    with matched as (
      select c.*
      from courses c
      where ${sql.join(conditionsOf(scope, filter), sql` and `)}
    ),
    paged as (
      select m.id,
        (row_number() over (order by ${SORTS[key] ?? sql`m.created_at`} ${way}, m.id))::int as ordinal
      from matched m
      order by ordinal
      ${pageBounds(request)}
    )
    select counted.total, paged.ordinal as position,
      c.org_id, c.id, c.title, c.slug, c.description, c.status, c.category,
      c.thumbnail_asset_id, c.created_at, c.updated_at,
      stored.value as settings,
      cover.key as thumbnail_key,
      lessons.total as lesson_count,
      ${holdsActiveGrant(sql`${scope.orgId}`, viewer, sql`c.id`)} as granted,
      mine.completed as completed_lessons,
      mine.started as started_lessons,
      ${percentOf(sql`mine.completed`, sql`lessons.total`)} as percent,
      finished.completed_at
    from (select count(*)::int as total from matched) counted
    left join paged on true
    left join matched c on c.id = paged.id
    left join settings stored
      on stored.org_id = c.org_id
      and stored.namespace = ${CONTENT_SETTINGS}
      and stored.scope_id = c.id
    left join assets cover
      on cover.org_id = c.org_id and cover.id = c.thumbnail_asset_id and cover.status = 'ready'
    left join lateral (
      select count(*)::int as total
      from activities a
      where a.org_id = c.org_id and a.course_id = c.id and ${activityIsPublished(sql`a`)}
    ) lessons on true
    left join lateral (
      select (count(*) filter (where pr.completed_at is not null))::int as completed,
        (count(*) filter (where pr.completed_at is null))::int as started
      from progress_records pr
      join activities a on a.org_id = pr.org_id and a.id = pr.target_id
      where pr.org_id = c.org_id
        and pr.org_user_id = ${viewer}
        and pr.target_type = 'activity'
        and a.course_id = c.id
        and ${activityIsPublished(sql`a`)}
    ) mine on true
    left join progress_records finished
      on finished.org_id = c.org_id
      and finished.org_user_id = ${viewer}
      and finished.target_type = 'course'
      and finished.target_id = c.id
    order by paged.ordinal
  `);
  const page = toPage(result.rows, request, (row) => row);
  return { ...page, rows: await Promise.all(page.rows.map((row) => toCourse(ports, row))) };
}

export function listCourses(
  db: QueryDb,
  ports: ContentQueryPorts,
  query: ListCoursesQuery,
  scope: ItemReadScope,
): Promise<Page<CourseListItem>> {
  const { page, pageSize, ...filter } = query;
  return readCourses(db, ports, scope, filter, { page, pageSize });
}

export async function getCourse(
  db: QueryDb,
  ports: ContentQueryPorts,
  courseId: string,
  scope: ItemReadScope,
): Promise<CourseDetail> {
  const found = await readCourses(db, ports, scope, { id: courseId }, { page: 1, pageSize: 1 });
  const [course] = found.rows;
  if (!course) {
    throw new NotFoundError("Course", courseId);
  }
  return course;
}
