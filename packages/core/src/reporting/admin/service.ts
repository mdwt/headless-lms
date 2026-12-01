import type { Actor } from '../../shared/actor.js';
import { NotFoundError } from '../../shared/errors.js';
import type { OrgUserProfile } from '../../organizations/index.js';
import type { UserSort } from '../../identity/index.js';
import type {
  CommunityMember,
  CommunityMembersQuery,
  Page,
  SpaceRosterPage,
  SpaceRosterQuery,
} from './model.js';
import type {
  AdminReportRepository,
  AdminReportService,
  PeopleReader,
  PermissionsReader,
  SpaceOpenersReader,
} from './ports.js';
import { peopleById } from '../events/index.js';

export type AdminReportServiceParams = {
  repo: AdminReportRepository;
  permissions: PermissionsReader;
  people: PeopleReader;
  spaces: SpaceOpenersReader;
};

export class AdminReportServiceImpl implements AdminReportService {
  private readonly repo: AdminReportRepository;
  private readonly permissions: PermissionsReader;
  private readonly people: PeopleReader;
  private readonly spaces: SpaceOpenersReader;

  constructor(params: AdminReportServiceParams) {
    this.repo = params.repo;
    this.permissions = params.permissions;
    this.people = params.people;
    this.spaces = params.spaces;
  }

  async spaceRoster(
    communityId: string,
    spaceId: string,
    query: SpaceRosterQuery,
    actor: Actor,
  ): Promise<SpaceRosterPage> {
    actor.permissions.require('communities:moderate', communityId);
    const orgId = actor.orgId;
    const [excluding, people] = await Promise.all([
      this.spaces.everySpaceOpeners(orgId, communityId),
      this.matching(orgId, query.search, undefined),
    ]);
    const page = found(
      await this.repo.spaceRoster(orgId, communityId, spaceId, {
        ...query,
        excluding,
        ...(people && { people }),
      }),
      'Space',
      spaceId,
    );
    const persons = await peopleById(
      this.people,
      orgId,
      page.rows.map((row) => row.id),
    );
    return {
      ...page,
      rows: page.rows.map((row) => ({ ...row, ...profileOf(persons.get(row.id)) })),
    };
  }

  async communityMembers(
    communityId: string,
    query: CommunityMembersQuery,
    actor: Actor,
  ): Promise<Page<CommunityMember>> {
    actor.permissions.require('access:read');
    const orgId = actor.orgId;
    const [excluding, people] = await Promise.all([
      query.notInSpace ? this.spaces.everySpaceOpeners(orgId, communityId) : undefined,
      this.people.listOrgUserIds(orgId, { search: query.search?.trim(), sort: 'firstName' }),
    ]);
    const page = found(
      await this.repo.communityMembers(
        orgId,
        communityId,
        excluding ? { ...query, excluding, people } : { ...query, people },
      ),
      'Community',
      communityId,
    );
    const [held, openers, persons] = await Promise.all([
      this.permissions.permissionsOfMany(orgId, page.rows),
      excluding ?? this.spaces.everySpaceOpeners(orgId, communityId),
      peopleById(this.people, orgId, page.rows),
    ]);
    const opensEverySpace = new Set(openers);
    return {
      ...page,
      rows: page.rows.map((id) => {
        const permissions = held.get(id);
        const item = permissions?.roleOn(communityId);
        const org = permissions?.roleOn();
        const team = (item?.team ?? false) || (org?.team ?? false);
        const roleName = item?.team ? item.name : org?.team ? org.name : null;
        return {
          id,
          ...profileOf(persons.get(id)),
          team,
          roleName,
          opensEverySpace: opensEverySpace.has(id),
        };
      }),
    };
  }

  private async matching(
    orgId: string,
    search: string | undefined,
    sort: UserSort | undefined,
  ): Promise<string[] | undefined> {
    const needle = search?.trim();
    return needle || sort ? this.people.listOrgUserIds(orgId, { search: needle, sort }) : undefined;
  }
}

function profileOf(
  person: OrgUserProfile | undefined,
): Pick<OrgUserProfile, 'firstName' | 'lastName' | 'email' | 'image'> {
  return {
    firstName: person?.firstName ?? null,
    lastName: person?.lastName ?? null,
    email: person?.email ?? null,
    image: person?.image ?? null,
  };
}

function found<T>(value: T | null | undefined, what: string, id: string): T {
  if (value === null || value === undefined) {
    throw new NotFoundError(what, id);
  }
  return value;
}
