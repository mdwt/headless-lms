import { describe, expect, it, vi } from 'vitest';
import type { Actor } from './actor.js';
import { ForbiddenError } from './errors.js';
import { guardQueries, type GuardedQueries, type QueryAccess, type QueryScope } from './queries.js';

interface CourseScope extends QueryScope {
  readable: 'all' | string[];
}

interface CourseQueries {
  listCourses(query: { search?: string }, scope: CourseScope): Promise<string[]>;
  getCourse(id: string, scope: QueryScope): Promise<string>;
  countCourses(scope: QueryScope): Promise<number>;
}

function actorOf(held: string[]): Actor {
  const has = (permission: string) => held.includes(permission);
  return {
    id: 'ou_sarah',
    orgId: 'org_acme',
    permissions: {
      has,
      require: (permission) => {
        if (!has(permission)) {
          throw new ForbiddenError(`You need ${permission}`);
        }
      },
      anywhere: has,
      where: (permission) => ({ org: has(permission), content: [] }),
      roleOn: () => ({ key: 'member', name: 'Member', team: false }),
      isOwner: () => false,
      isToken: () => false,
    },
  };
}

const scopeOf = (actor: Actor): QueryScope => ({ orgId: actor.orgId, viewerId: actor.id });

const access: QueryAccess<CourseQueries> = {
  listCourses: (actor) => {
    const readable = actor.permissions.where('courses:read');
    return { ...scopeOf(actor), readable: readable.org ? 'all' : readable.content };
  },
  getCourse: (actor, id) => {
    actor.permissions.require('courses:read', id);
    return scopeOf(actor);
  },
  countCourses: (actor) => {
    actor.permissions.require('courses:read');
    return scopeOf(actor);
  },
};

class FakeCourseQueries implements CourseQueries {
  readonly titles = ['Spanish Basics'];
  readonly listCourses = vi.fn(async (_query: { search?: string }, _scope: CourseScope) => [
    ...this.titles,
  ]);
  readonly getCourse = vi.fn(async (id: string, _scope: QueryScope) => `course ${id}`);

  async countCourses(_scope: QueryScope): Promise<number> {
    return this.titles.length;
  }
}

describe('guardQueries', () => {
  it('calls the port with the scope its access entry returns for the actor', async () => {
    const port = new FakeCourseQueries();
    const queries = guardQueries<CourseQueries>(port, access);

    const rows = await queries.listCourses({ search: 'span' }, actorOf(['courses:read']));

    expect(rows).toEqual(['Spanish Basics']);
    expect(port.listCourses).toHaveBeenCalledWith(
      { search: 'span' },
      { orgId: 'org_acme', viewerId: 'ou_sarah', readable: 'all' },
    );
  });

  it('passes the other arguments to the access entry', async () => {
    const entry = vi.fn(access.getCourse);
    const queries = guardQueries<CourseQueries>(new FakeCourseQueries(), {
      ...access,
      getCourse: entry,
    });
    const actor = actorOf(['courses:read']);

    await expect(queries.getCourse('c1', actor)).resolves.toBe('course c1');

    expect(entry).toHaveBeenCalledWith(actor, 'c1');
  });

  it('rejects without calling the port when the access entry refuses', async () => {
    const port = new FakeCourseQueries();
    const queries = guardQueries<CourseQueries>(port, access);

    await expect(queries.getCourse('c1', actorOf([]))).rejects.toBeInstanceOf(ForbiddenError);

    expect(port.getCourse).not.toHaveBeenCalled();
  });

  it('keeps the port as the receiver of a method declared on its class', async () => {
    const queries = guardQueries<CourseQueries>(new FakeCourseQueries(), access);

    await expect(queries.countCourses(actorOf(['courses:read']))).resolves.toBe(1);
  });

  it('exposes only the methods that have an access entry', () => {
    const queries = guardQueries<CourseQueries>(new FakeCourseQueries(), access);

    expect(Object.keys(queries).sort()).toEqual(['countCourses', 'getCourse', 'listCourses']);
  });
});

describe('query types', () => {
  it('needs an access entry for every port method', () => {
    // @ts-expect-error countCourses has no access entry
    const missing: QueryAccess<CourseQueries> = {
      listCourses: access.listCourses,
      getCourse: access.getCourse,
    };

    expect(Object.keys(missing)).toHaveLength(2);
  });

  it('needs the scope the port method takes', () => {
    const narrow: QueryAccess<CourseQueries> = {
      ...access,
      // @ts-expect-error listCourses takes a CourseScope, which also names what is readable
      listCourses: (actor) => scopeOf(actor),
    };

    expect(Object.keys(narrow)).toHaveLength(3);
  });

  it('takes the actor where the port takes the scope', () => {
    const port = new FakeCourseQueries();
    const guarded: GuardedQueries<CourseQueries> = guardQueries<CourseQueries>(port, access);
    // @ts-expect-error an unguarded port takes a scope, not an actor
    const unguarded: GuardedQueries<CourseQueries> = port;
    const scope: QueryScope = { orgId: 'org_acme', viewerId: 'ou_sarah' };

    // @ts-expect-error a guarded query takes the actor, not a scope
    const call = () => guarded.getCourse('c1', scope);

    expect(unguarded).toBe(port);
    expect(call).toBeTypeOf('function');
  });
});
