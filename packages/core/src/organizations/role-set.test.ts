import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLES } from './default-roles.js';
import type { StoredOrgRole } from './org-roles.js';
import { orgRoleSet } from './role-set.js';

const stored = (
  role: Partial<StoredOrgRole> & Pick<StoredOrgRole, 'key' | 'base'>,
): StoredOrgRole => ({
  name: null,
  description: null,
  levels: null,
  permissions: {},
  team: null,
  ...role,
});

describe('orgRoleSet', () => {
  const roles = orgRoleSet();

  it("lists the deployment's roles in their order", () => {
    expect(roles.defaults).toEqual(DEFAULT_ROLES.map(({ key, name }) => ({ key, name })));
  });

  it('marks every role givable except the owner', () => {
    expect(roles.detail('owner', undefined, 1)).toMatchObject({ givable: false, holders: 1 });
    expect(roles.detail('member', undefined, 4)).toMatchObject({ givable: true, holders: 4 });
    expect(
      roles.detail('owner', stored({ key: 'owner', base: 'owner', name: 'Founder' }), 1),
    ).toMatchObject({ name: 'Founder', givable: false, customized: true });
  });

  it('resolves a role the organization added from the role it started from', () => {
    const assistant = roles.detail(
      'role_ta',
      stored({
        key: 'role_ta',
        base: 'instructor',
        name: 'Teaching assistant',
        levels: ['course'],
        permissions: { 'courses:write': false },
      }),
      2,
    );

    expect(assistant).toMatchObject({
      key: 'role_ta',
      name: 'Teaching assistant',
      base: 'instructor',
      levels: ['course'],
      permissions: ['courses:read', 'courses:moderate', 'progress:read'],
      added: true,
      customized: true,
      system: false,
      holders: 2,
      givable: true,
    });
  });

  it('has no detail for a key the role set does not hold', () => {
    expect(roles.detail('role_missing', undefined, 0)).toBeNull();
    expect(roles.detail('role_x', stored({ key: 'role_x', base: 'retired' }), 0)).toBeNull();
  });

  it('says whether assignments hold a permission on an item', () => {
    const onCohort = {
      roleKey: 'moderator',
      contentId: 'cmy_1',
      contentType: 'community' as const,
    };
    const admin = { roleKey: 'admin', contentId: null, contentType: null };
    const reads = stored({
      key: 'moderator',
      base: 'moderator',
      permissions: { 'communities:read': true },
    });

    expect(roles.holds('communities:moderate', 'cmy_1', [onCohort], [])).toBe(true);
    expect(roles.holds('communities:read', 'cmy_1', [onCohort], [])).toBe(false);
    expect(roles.holds('communities:read', 'cmy_1', [onCohort], [reads])).toBe(true);
    expect(roles.holds('communities:read', 'cmy_2', [onCohort], [reads])).toBe(false);
    expect(roles.holds('communities:read', 'cmy_2', [admin, onCohort], [])).toBe(true);
  });
});
