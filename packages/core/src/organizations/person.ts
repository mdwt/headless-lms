import type { OrgUserProfile, Person } from '../types/index.js';

export function personOf(id: string, profile: OrgUserProfile | undefined): Person {
  return {
    id,
    firstName: profile?.firstName ?? null,
    lastName: profile?.lastName ?? null,
    email: profile?.email ?? null,
    image: profile?.image ?? null,
  };
}
