import type { Actor, EffectivePermissions } from './actor.js';
import type { Permission } from '../types/index.js';

export type PermissionReach = ReturnType<EffectivePermissions['where']>;

export interface QueryScope {
  orgId: string;
  viewerId: string;
}

export interface ContentReach {
  reads: PermissionReach;
  moderates: PermissionReach;
}

export interface CommunityScope extends QueryScope {
  communities: ContentReach;
}

export function scopeOf(actor: Actor): QueryScope {
  return { orgId: actor.orgId, viewerId: actor.id };
}

export function reachOf(actor: Actor, ...permissions: Permission[]): PermissionReach {
  const wheres = permissions.map((permission) => actor.permissions.where(permission));
  return {
    org: wheres.some((where) => where.org),
    content: [...new Set(wheres.flatMap((where) => where.content))],
  };
}

export function contentReach(actor: Actor, reads: Permission, moderates: Permission): ContentReach {
  return { reads: reachOf(actor, reads), moderates: reachOf(actor, moderates) };
}

export function communityScope(actor: Actor): CommunityScope {
  return {
    ...scopeOf(actor),
    communities: contentReach(actor, 'communities:read', 'communities:moderate'),
  };
}

type Leading<Args extends readonly unknown[]> = Args extends readonly [...infer Rest, unknown]
  ? Rest
  : never;

type Trailing<Args extends readonly unknown[]> = Args extends readonly [...unknown[], infer Last]
  ? Last
  : never;

export type QueryAccess<Q> = {
  [K in keyof Q]: Q[K] extends (...args: infer Args) => Promise<unknown>
    ? Trailing<Args> extends QueryScope
      ? (actor: Actor, ...args: Leading<Args>) => Trailing<Args>
      : never
    : never;
};

export type GuardedQueries<Q> = {
  [K in keyof Q]: Q[K] extends (...args: infer Args) => Promise<infer Result>
    ? Trailing<Args> extends QueryScope
      ? (...args: [...Leading<Args>, actor: Actor]) => Promise<Result>
      : never
    : never;
};

type AnyQuery = (...args: unknown[]) => Promise<unknown>;
type AnyAccess = (actor: Actor, ...args: unknown[]) => QueryScope;

export function guardQueries<Q extends object>(port: Q, access: QueryAccess<Q>): GuardedQueries<Q> {
  const queries = port as Record<string, AnyQuery>;
  const guarded: Record<string, AnyQuery> = {};
  for (const [name, scopeOf] of Object.entries(access) as [string, AnyAccess][]) {
    guarded[name] = async (...args) => {
      const actor = args[args.length - 1] as Actor;
      const rest = args.slice(0, -1);
      return queries[name]!(...rest, scopeOf(actor, ...rest));
    };
  }
  return guarded as unknown as GuardedQueries<Q>;
}
