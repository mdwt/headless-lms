// reporting/admin — ports.
import type { Actor, EffectivePermissions } from '../../shared/actor.js';
import type { OrganizationService } from '../../organizations/index.js';
import type {
  CommunityMember,
  CommunityMembersQuery,
  Page,
  SpaceRosterPage,
  SpaceRosterQuery,
  SpaceRosterRow,
} from './model.js';

export interface AdminReportService {
  communityMembers(
    communityId: string,
    query: CommunityMembersQuery,
    actor: Actor,
  ): Promise<Page<CommunityMember>>;
  spaceRoster(
    communityId: string,
    spaceId: string,
    query: SpaceRosterQuery,
    actor: Actor,
  ): Promise<SpaceRosterPage>;
}

export interface PermissionsReader {
  permissionsOfMany(
    orgId: string,
    orgUserIds: string[],
  ): Promise<Map<string, EffectivePermissions>>;
}

export type PeopleReader = Pick<OrganizationService, 'getOrgUserProfilesByIds' | 'listOrgUserIds'>;

export interface SpaceOpenersReader {
  everySpaceOpeners(orgId: string, communityId: string): Promise<string[]>;
}

export interface AdminReportRepository {
  communityMembers(
    orgId: string,
    communityId: string,
    query: CommunityMembersQuery & { excluding?: string[]; people: string[] },
  ): Promise<Page<string> | null>;
  spaceRoster(
    orgId: string,
    communityId: string,
    spaceId: string,
    query: SpaceRosterQuery & { excluding: string[]; people?: string[] },
  ): Promise<SpaceRosterPage<SpaceRosterRow> | null>;
}
