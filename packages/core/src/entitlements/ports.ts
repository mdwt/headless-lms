// entitlements context — ports.
import type {
  AdminEventAttendee,
  ContentType,
  CourseLearner,
  CourseLearnersQuery,
  Entitlement,
  EntitlementListItem,
  EventAttendeePerson,
  EventAttendeesQuery,
  MemberEventAttendeesQuery,
  EntitlementsQuery,
  GrantEntitlementInput,
  GrantSource,
  Page,
  MemberSpaceMemberSort,
  SpaceMember,
  SpaceMemberSort,
  SpaceMemberSource,
  SpaceMemberStatus,
} from './model.js';
import type { OutboxAppender, UnitOfWork } from '../shared/ports.js';
import type { CommunityWithBundles, ContentServicePort, Event, Space } from '../content/index.js';
import type { ReadScope, RoleKeys } from '../organizations/index.js';
import type { Actor } from '../shared/actor.js';
import type { EventAttendee, OrgUserProfile, Permission, Person } from '../types/index.js';

export interface GrantTarget {
  contentId: string | null;
  bundleId: string | null;
}

export type SpaceAccessRule = 'all_members' | 'by_request' | 'by_invite';

export interface OpenableSpace {
  id: string;
  communityId: string;
  accessRule: SpaceAccessRule;
}

export interface CommunityAccessReader {
  isCommunityMember(communityId: string, actor: Actor): Promise<boolean>;
  canOpenSpace(spaceId: string, actor: Actor): Promise<boolean>;
  canOpen(space: OpenableSpace, actor: Actor): Promise<boolean>;
  openSpaceIds(communityId: string, actor: Actor): Promise<string[]>;
  openSpacesFor(communityId: string, actor: Actor): Promise<Space[]>;
  spaceStandings(communityId: string, actor: Actor): Promise<Record<string, SpaceMember['status']>>;
  communityMembersAmong(
    orgId: string,
    communityId: string,
    orgUserIds: string[],
  ): Promise<string[]>;
  spaceOpenersAmong(orgId: string, spaceId: string, orgUserIds: string[]): Promise<string[]>;
  spaceOpeners(orgId: string, spaceId: string): Promise<string[]>;
}

export type EntitlementNotice =
  | { kind: 'expired'; entitlementId: string; expiresAt: Date }
  | { kind: 'ending_soon'; entitlementId: string; communityId: string; expiresAt: Date };

export interface EndingGrant {
  grant: Entitlement;
  communityId: string;
}

export interface EndingGrantKey {
  entitlementId: string;
  communityId: string;
}

export interface AccessFacts {
  orgUserId: string;
  granted: boolean;
  activeInSpace: boolean;
}

export interface PermissionHolders {
  holders(orgId: string, permission: Permission, on?: string): Promise<string[]>;
  roleKeysGranting<P extends Permission>(
    orgId: string,
    type: ContentType,
    permissions: readonly P[],
  ): Promise<Record<P, RoleKeys>>;
  systemActor(orgId: string): Actor;
}

export interface ContentReader extends Pick<
  ContentServicePort,
  'contentTypeOf' | 'listContentTitles' | 'findBundleItems' | 'listCommunitiesWithBundles'
> {
  getSpace(spaceId: string, actor: Actor): Promise<Space | null>;
  listSpaces(communityId: string, actor: Actor): Promise<Space[]>;
  getEvent(eventId: string, actor: Actor): Promise<Event>;
}

export type GrantsQuery = EntitlementsQuery & { people: boolean; readable: ReadScope };

export interface GrantListRow extends Entitlement {
  target: { type: ContentType | 'bundle'; id: string; title: string };
  profile: OrgUserProfile;
}

export interface SpaceOpenerRoles {
  readers: RoleKeys;
  moderators: RoleKeys;
}

export interface AttendeesPageQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  searchBy: 'admin' | 'shownName';
  sort: { field: 'grantedAt' | 'name' | 'email' | 'shownName'; direction: 'asc' | 'desc' };
}

export interface RevokeGrantInput {
  orgUserId: string;
  contentId?: string | null;
  bundleId?: string | null;
  contentType?: ContentType;
}

export interface GrantKey {
  orgUserId: string;
  contentId?: string | null;
  bundleId?: string | null;
}

export interface SpaceMembersQuery {
  page: number;
  pageSize: number;
  communityId: string;
  statuses?: SpaceMemberStatus[] | undefined;
  openers: SpaceOpenerRoles;
  search?: string | undefined;
  searchBy: 'admin' | 'names';
  sort: { field: 'createdAt' | 'status' | 'name' | 'email'; direction: 'asc' | 'desc' };
}

export interface SpaceMemberWithProfile extends SpaceMember {
  profile: OrgUserProfile;
}

export interface SpaceMemberListQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: SpaceMemberSort | undefined;
  status?: SpaceMemberStatus | undefined;
}

export type MemberSpaceMemberListQuery = Omit<SpaceMemberListQuery, 'sort'> & {
  sort?: MemberSpaceMemberSort | undefined;
};

export type SpaceMemberPerson = Person;

export interface SpaceMemberRow extends SpaceMember {
  person: SpaceMemberPerson;
}

export interface MemberSpaceMemberRow extends SpaceMember {
  person: Omit<SpaceMemberPerson, 'email'>;
}

export type SpaceMemberCounts = Record<SpaceMemberStatus, number>;

export interface SpaceSummary {
  members: SpaceMemberCounts;
}

export type InsertGrantInput = Omit<GrantEntitlementInput, 'contentType'> & {
  source: GrantSource;
};

export interface InsertSpaceMemberInput {
  communityId: string;
  spaceId: string;
  orgUserId: string;
  status: SpaceMemberStatus;
  source: SpaceMemberSource;
}

// Inbound port (use cases the service exposes).
export interface EntitlementsService extends CommunityAccessReader {
  list(query: EntitlementsQuery, actor: Actor): Promise<Page<EntitlementListItem>>;
  listCourseLearners(
    courseId: string,
    query: CourseLearnersQuery,
    actor: Actor,
  ): Promise<Page<CourseLearner>>;
  listEventAttendees(
    eventId: string,
    query: EventAttendeesQuery,
    actor: Actor,
  ): Promise<Page<AdminEventAttendee>>;
  listMemberEventAttendees(
    eventId: string,
    query: MemberEventAttendeesQuery,
    actor: Actor,
  ): Promise<Page<EventAttendee>>;
  grant(input: GrantEntitlementInput, actor: Actor): Promise<Entitlement>;
  revoke(input: RevokeGrantInput, actor: Actor): Promise<Entitlement>;
  /** Whether this org user can open the content right now, through a grant to
   *  it or to a bundle holding it. The only access check — nothing else may
   *  derive access from grants. */
  hasAccess(orgId: string, orgUserId: string, contentId: string): Promise<boolean>;
  /** Ids of the content this org user can open right now, optionally of one type. */
  listAccessibleContent(orgId: string, orgUserId: string, type?: ContentType): Promise<string[]>;
  holdsAnyGrant(orgId: string, orgUserId: string): Promise<boolean>;
  /** `communities:read` on the community, or a member of it holding `communities:moderate` on it. */
  opensEverySpace(actor: Actor, communityId: string): Promise<boolean>;
  requestJoin(communityId: string, spaceId: string, actor: Actor): Promise<SpaceMember>;
  invite(
    communityId: string,
    spaceId: string,
    orgUserId: string,
    actor: Actor,
  ): Promise<SpaceMember>;
  addSpaceMember(
    communityId: string,
    spaceId: string,
    orgUserId: string,
    actor: Actor,
  ): Promise<SpaceMember>;
  accept(communityId: string, spaceId: string, actor: Actor): Promise<SpaceMember>;
  approve(
    communityId: string,
    spaceId: string,
    orgUserId: string,
    actor: Actor,
  ): Promise<SpaceMember>;
  decline(
    communityId: string,
    spaceId: string,
    orgUserId: string,
    actor: Actor,
  ): Promise<SpaceMember>;
  refuse(communityId: string, spaceId: string, actor: Actor): Promise<SpaceMember>;
  leave(communityId: string, spaceId: string, actor: Actor): Promise<SpaceMember>;
  remove(
    communityId: string,
    spaceId: string,
    orgUserId: string,
    actor: Actor,
  ): Promise<SpaceMember>;
  listSpaceMembers(
    communityId: string,
    spaceId: string,
    query: SpaceMemberListQuery,
    actor: Actor,
  ): Promise<Page<SpaceMemberRow>>;
  listMemberSpaceMembers(
    communityId: string,
    spaceId: string,
    query: MemberSpaceMemberListQuery,
    actor: Actor,
  ): Promise<Page<MemberSpaceMemberRow>>;
  spaceSummary(communityId: string, spaceId: string, actor: Actor): Promise<SpaceSummary>;
  expireDueGrants(now: Date): Promise<void>;
  communitiesOpenedBy(orgId: string, grant: GrantTarget): Promise<string[]>;
  communityModeratorIds(orgId: string, communityId: string): Promise<string[]>;
  communityIdsOpenedFor(orgId: string, orgUserId: string): Promise<string[]>;
  openCommunityIds(actor: Actor): Promise<string[]>;
  communityMemberIds(orgId: string, communityId: string): Promise<string[]>;
  countCommunityMembers(communityId: string, actor: Actor): Promise<number>;
  grantedOrgUserIds(orgId: string, contentId: string): Promise<string[]>;
  countActiveSpaceMembers(orgId: string, spaceId: string): Promise<number>;
  /** Org users who open every space of the community, so hold no place in its spaces. */
  everySpaceOpeners(orgId: string, communityId: string): Promise<string[]>;
}

// Outbound port (persistence contract the repository fulfils).
export interface EntitlementsRepository {
  list(orgId: string, query: GrantsQuery): Promise<Page<GrantListRow>>;
  courseLearners(
    orgId: string,
    courseId: string,
    query: CourseLearnersQuery,
  ): Promise<Page<CourseLearner> | null>;
  eventAttendees(
    orgId: string,
    eventId: string,
    query: AttendeesPageQuery,
  ): Promise<Page<EventAttendeePerson> | null>;
  insert(orgId: string, input: InsertGrantInput): Promise<Entitlement>;
  lockGrant(orgId: string, key: GrantKey): Promise<Entitlement | null>;
  revoke(orgId: string, id: string): Promise<Entitlement | null>;
  listGrantTargets(orgId: string, orgUserId: string): Promise<GrantTarget[]>;
  holdsAnyGrant(orgId: string, orgUserId: string): Promise<boolean>;
  accessAmong(
    orgId: string,
    targetIds: string[],
    spaceId: string | null,
    orgUserIds: string[],
  ): Promise<AccessFacts[]>;
  findSpaceMember(orgId: string, spaceId: string, orgUserId: string): Promise<SpaceMember | null>;
  listSpaceMembersFor(
    orgId: string,
    orgUserId: string,
    communityId: string,
  ): Promise<SpaceMember[]>;
  lockSpaceMember(orgId: string, spaceId: string, orgUserId: string): Promise<SpaceMember | null>;
  listSpaceMembers(
    orgId: string,
    spaceId: string,
    query: SpaceMembersQuery,
  ): Promise<Page<SpaceMemberWithProfile>>;
  spaceMemberCounts(
    orgId: string,
    spaceId: string,
    excluding: string[],
  ): Promise<SpaceMemberCounts>;
  insertSpaceMember(orgId: string, input: InsertSpaceMemberInput): Promise<SpaceMember>;
  updateSpaceMemberStatus(
    orgId: string,
    id: string,
    status: SpaceMemberStatus,
  ): Promise<SpaceMember | null>;
  deleteSpaceMember(orgId: string, id: string): Promise<void>;
  countActiveSpaceMembers(
    orgId: string,
    spaceId: string,
    targetIds: string[],
    excluding: string[],
  ): Promise<number>;
  activeSpaceIds(orgId: string, orgUserId: string, communityId: string): Promise<string[]>;
  /** Expired grants with no expiry notice, in id order, after `afterId` when given. */
  listGrantsExpiredBy(
    orgId: string,
    now: Date,
    limit: number,
    afterId?: string,
  ): Promise<Entitlement[]>;
  /** Grants ending in the window with no notice, in (grant id, community id) order, after `afterKey`. */
  listGrantsEndingBetween(
    orgId: string,
    communities: Pick<CommunityWithBundles, 'id' | 'bundleIds'>[],
    after: Date,
    until: Date,
    limit: number,
    afterKey?: EndingGrantKey,
  ): Promise<EndingGrant[]>;
  orgIdsWithGrantsEndingBetween(after: Date, until: Date): Promise<string[]>;
  orgIdsWithDueNotices(
    now: Date,
    until: Date,
    communities: Pick<CommunityWithBundles, 'orgId' | 'id' | 'bundleIds'>[],
  ): Promise<string[]>;
  claimNotice(orgId: string, notice: EntitlementNotice, now: Date): Promise<boolean>;
  communityMemberIds(orgId: string, targetIds: string[], readerIds: string[]): Promise<string[]>;
  countGrantHolders(orgId: string, targetIds: string[]): Promise<number>;
  grantedOrgUserIds(orgId: string, targetIds: string[]): Promise<string[]>;
  lockCapacity(orgId: string, id: string): Promise<void>;
}

/** Tx-scoped port bundle for this context's mutating use cases — every member
 *  is bound to the UnitOfWork's transaction, so the write and the event append
 *  commit or roll back as one. */
export interface EntitlementsTxScope {
  entitlements: EntitlementsRepository;
  outbox: OutboxAppender;
}

export type EntitlementsUnitOfWork = UnitOfWork<EntitlementsTxScope>;
