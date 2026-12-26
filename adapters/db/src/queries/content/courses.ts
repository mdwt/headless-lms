import { sql, type SQL } from "drizzle-orm";
import { CONTENT_SETTINGS_NAMESPACE } from "@headless-lms/core/content";
import type { ReadScope } from "@headless-lms/core/content";
import { courseSettingsDefaults } from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  CourseDetail,
  CourseListItem,
  CourseProgressState,
  CourseSettings,
  CourseStatus,
  ListCoursesQuery,
  Page,
} from "@headless-lms/core/types";
import { contains } from "../../sql/contains.js";
import { covers } from "../access.js";
import type { QueryDb } from "../db.js";
import { textArray, toDate } from "../../sql/values.js";
import { pagedSelect, toPage, type Counted, type PageRequest } from "../page.js";
import { opensByGrant, seesItem, sortOf } from "./catalog.js";
import { courseProgressOf } from "../progress/sql.js";
import { imageUrl } from "./images.js";
import type { ContentQueryPorts } from "../content.js";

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
  progress_completed_at: Date | string | null;
  last_activity_at: Date | string | null;
};

const SORTS: Record<string, SQL> = {
  title: sql`lower(m.title)`,
  slug: sql`m.slug`,
  status: sql`m.status`,
  category: sql`lower(m.category)`,
  createdAt: sql`m.created_at`,
  updatedAt: sql`m.updated_at`,
  progress: sql`case when m.granted then m.percent end`,
  lastActivityAt: sql`case when m.granted then m.last_activity_at end`,
};

const PROGRESS_SORTS = ["progress", "lastActivityAt"];

const PROGRESS_STATES: Record<CourseProgressState, SQL> = {
  completed: sql`mine.progress >= 100`,
  not_started: sql`(mine.progress < 100 and mine.completed_activities = 0 and mine.started_activities = 0)`,
  in_progress: sql`(mine.progress < 100 and (mine.completed_activities > 0 or mine.started_activities > 0))`,
};

interface CourseFilter extends Omit<ListCoursesQuery, "page" | "pageSize"> {
  id?: string;
}

function conditionsOf(scope: ReadScope, filter: CourseFilter): SQL[] {
  const course = sql`c`;
  const conditions: SQL[] = [sql`c.org_id = ${scope.orgId}`, seesItem(scope, course)];
  const search = filter.search?.trim();
  if (filter.id !== undefined) {
    conditions.push(sql`c.id = ${filter.id}`);
  }
  if (filter.status?.length) {
    conditions.push(sql`c.status = any(${textArray(filter.status)})`);
  }
  if (filter.category?.length) {
    conditions.push(sql`c.category = any(${textArray(filter.category)})`);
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
  if (filter.permitted !== undefined) {
    const permitted = covers(scope.reads, sql`c.id`);
    conditions.push(filter.permitted ? permitted : sql`not ${permitted}`);
  }
  if (filter.progress !== undefined) {
    conditions.push(opensByGrant(scope, course), PROGRESS_STATES[filter.progress]);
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
    thumbnailUrl: await imageUrl(ports, {
      orgId: row.org_id,
      ownerId: row.id,
      assetId: row.thumbnail_asset_id,
      key: row.thumbnail_key,
      shownPublicly: row.status === "published",
    }),
    lessonCount: row.lesson_count,
    progress: row.granted
      ? {
          percent: row.percent,
          completedLessons: row.completed_lessons,
          startedLessons: row.started_lessons,
          completedAt: toDate(row.progress_completed_at),
          lastActivityAt: toDate(row.last_activity_at),
        }
      : null,
  };
}

async function readCourses(
  db: QueryDb,
  ports: ContentQueryPorts,
  scope: ReadScope,
  filter: CourseFilter,
  request: PageRequest,
): Promise<Page<CourseListItem>> {
  const { key, way } = sortOf(filter.sort, "-createdAt");
  const viewer = sql`${scope.viewerId}`;
  const picksByProgress = filter.progress !== undefined || PROGRESS_SORTS.includes(key);
  const progress = sql`mine.total_activities as lesson_count,
        mine.completed_activities as completed_lessons,
        mine.started_activities as started_lessons,
        mine.progress as percent,
        mine.completed_at as progress_completed_at,
        mine.last_activity_at`;
  const progressJoin = sql`left join lateral ${courseProgressOf(sql`c.org_id`, viewer, sql`c.id`)} mine on true`;
  const result = await db.execute<CourseRecord>(sql`
    with matched as (
      select c.*,
        ${opensByGrant(scope, sql`c`)} as granted
        ${picksByProgress ? sql`, ${progress}` : sql``}
      from courses c
      ${picksByProgress ? progressJoin : sql``}
      where ${sql.join(conditionsOf(scope, filter), sql` and `)}
    ),
    ${pagedSelect({
      from: sql`matched`,
      orderBy: sql`${SORTS[key] ?? sql`m.created_at`} ${way} nulls last, m.id`,
      request,
      columns: sql`c.org_id, c.id, c.title, c.slug, c.description, c.status, c.category,
        c.thumbnail_asset_id, c.created_at, c.updated_at,
        stored.value as settings,
        cover.key as thumbnail_key,
        c.granted,
        ${
          picksByProgress
            ? sql`c.lesson_count, c.completed_lessons, c.started_lessons, c.percent,
              c.progress_completed_at, c.last_activity_at`
            : progress
        }`,
      joins: sql`left join matched c on c.id = paged.id
        left join settings stored
          on stored.org_id = c.org_id
          and stored.namespace = ${CONTENT_SETTINGS_NAMESPACE}
          and stored.scope_id = c.id
        left join assets cover
          on cover.org_id = c.org_id and cover.id = c.thumbnail_asset_id and cover.status = 'ready'
        ${picksByProgress ? sql`` : progressJoin}`,
    })}
  `);
  const page = toPage(result.rows, request, (row) => row);
  return { ...page, rows: await Promise.all(page.rows.map((row) => toCourse(ports, row))) };
}

export function listCourses(
  db: QueryDb,
  ports: ContentQueryPorts,
  query: ListCoursesQuery,
  scope: ReadScope,
): Promise<Page<CourseListItem>> {
  const { page, pageSize, ...filter } = query;
  return readCourses(db, ports, scope, filter, { page, pageSize });
}

export async function getCourse(
  db: QueryDb,
  ports: ContentQueryPorts,
  courseId: string,
  scope: ReadScope,
): Promise<CourseDetail> {
  const found = await readCourses(db, ports, scope, { id: courseId }, { page: 1, pageSize: 1 });
  const [course] = found.rows;
  if (!course) {
    throw new NotFoundError("Course", courseId);
  }
  return course;
}
