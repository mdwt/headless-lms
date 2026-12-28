import { sql } from "drizzle-orm";
import type { ReportingQueries } from "@headless-lms/core/reporting";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { CommunityScope, QueryScope } from "@headless-lms/core/shared/queries";
import type { OrgRoleSet } from "@headless-lms/core/organizations";
import type { CommunityAnalytics, Overview } from "@headless-lms/core/types";
import {
  communityMember,
  grantIsActive,
  peopleStanding,
  grantOpensItem,
  grantStatus,
  holdsActiveGrant,
  openItems,
  viewerStanding,
} from "./access.js";
import type { QueryDb } from "./db.js";
import { translateDbErrors } from "../sql/pg-errors.js";

export interface ReportingQueryPorts {
  roles: OrgRoleSet;
}

type OverviewRecord = {
  published_courses: number;
  draft_courses: number;
  people_with_access: number;
  grants_expiring_soon: number;
  upcoming_events: number;
};

type CommunityAnalyticsRecord = {
  found: boolean;
  member_count: number;
  active_members: number;
  messages_sent: number;
  flags_raised: number;
  flags_resolved: number;
  lapsed_grant_holders: number;
  renewed_grant_holders: number;
};

export class DrizzleReportingQueries implements ReportingQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: ReportingQueryPorts,
  ) {}

  async getOverview(scope: QueryScope): Promise<Overview> {
    const orgId = sql`${scope.orgId}`;
    const result = await this.db.execute<OverviewRecord>(sql`
      select
        (
          select count(*)::int from courses c
          where c.org_id = ${orgId} and c.status = 'published'
        ) as published_courses,
        (
          select count(*)::int from courses c
          where c.org_id = ${orgId} and c.status = 'draft'
        ) as draft_courses,
        (
          select count(distinct oi.org_user_id)::int from ${openItems(orgId)} oi
        ) as people_with_access,
        (
          select count(*)::int from entitlements e
          where e.org_id = ${orgId}
            and ${grantIsActive(sql`e`)}
            and e.expires_at <= now() + interval '14 days'
        ) as grants_expiring_soon,
        (
          select count(*)::int from events ev
          where ev.org_id = ${orgId} and ev.status = 'published' and ev.ends_at > now()
        ) as upcoming_events
    `);
    const [row] = result.rows;
    return {
      publishedCourses: row?.published_courses ?? 0,
      draftCourses: row?.draft_courses ?? 0,
      peopleWithAccess: row?.people_with_access ?? 0,
      grantsExpiringSoon: row?.grants_expiring_soon ?? 0,
      upcomingEvents: row?.upcoming_events ?? 0,
    };
  }

  async getCommunityAnalytics(
    communityId: string,
    scope: CommunityScope,
  ): Promise<CommunityAnalytics> {
    const orgId = sql`${scope.orgId}`;
    const community = sql`${communityId}`;
    const result = await this.db.execute<CommunityAnalyticsRecord>(sql`
      with lapsed as (
        select distinct e.org_user_id
        from entitlements e
        where e.org_id = ${orgId}
          and ${grantStatus(sql`e`)} = 'expired'
          and e.expires_at > now() - interval '30 days'
          and ${grantOpensItem(orgId, sql`e`, community)}
      ),
      author as (
        select p.org_user_id from posts p
        where p.org_id = ${orgId}
          and p.community_id = ${community}
          and p.created_at >= now() - interval '30 days'
        union
        select c.org_user_id from comments c
        where c.org_id = ${orgId}
          and c.community_id = ${community}
          and c.created_at >= now() - interval '30 days'
        union
        select m.org_user_id from messages m
        where m.org_id = ${orgId}
          and m.community_id = ${community}
          and m.created_at >= now() - interval '30 days'
      ),
      flag as (
        select f.resolved_at
        from post_flags f
        join posts p on p.org_id = f.org_id and p.id = f.post_id
        where f.org_id = ${orgId} and p.community_id = ${community}
        union all
        select f.resolved_at
        from comment_flags f
        join comments c on c.org_id = f.org_id and c.id = f.comment_id
        where f.org_id = ${orgId} and c.community_id = ${community}
        union all
        select f.resolved_at
        from message_flags f
        where f.org_id = ${orgId} and f.community_id = ${community}
      )
      select
        exists (
          select 1 from communities found
          where found.org_id = ${orgId}
            and found.id = ${community}
            and ${viewerStanding(scope).at(sql`found.id`).moderates}
        ) as found,
        (
          select count(*)::int from org_users ou
          where ou.org_id = ${orgId}
            and ${communityMember(peopleStanding(this.ports.roles.defaults, orgId, sql`ou.id`), community)}
        ) as member_count,
        (select count(author.org_user_id)::int from author) as active_members,
        (
          select count(*)::int from messages m
          where m.org_id = ${orgId} and m.community_id = ${community}
        ) as messages_sent,
        (select count(*)::int from flag) as flags_raised,
        (select count(*)::int from flag where flag.resolved_at is not null) as flags_resolved,
        (select count(*)::int from lapsed) as lapsed_grant_holders,
        (
          select count(*)::int
          from lapsed l
          where ${holdsActiveGrant(orgId, sql`l.org_user_id`, community)}
        ) as renewed_grant_holders
    `);
    const [row] = result.rows;
    if (!row?.found) {
      throw new NotFoundError("Community", communityId);
    }
    return {
      communityId,
      memberCount: row.member_count,
      activeMembers: row.active_members,
      messagesSent: row.messages_sent,
      flagsRaised: row.flags_raised,
      flagsResolved: row.flags_resolved,
      lapsedGrantHolders: row.lapsed_grant_holders,
      renewedGrantHolders: row.renewed_grant_holders,
    };
  }
}

translateDbErrors(DrizzleReportingQueries);
