import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { IdentityServiceImpl } from "@headless-lms/core/identity";
import {
  OrgApps,
  OrganizationServiceImpl,
  type RoleDefinition,
} from "@headless-lms/core/organizations";
import { createFileUrls } from "@headless-lms/core/assets";
import type { Mailer } from "@headless-lms/core/shared/mailer";
import { DrizzleUnitOfWork } from "../unit-of-work.js";
import { DrizzleContentRepository } from "./content.js";
import { DrizzleIdentityRepository } from "./identity.js";
import { DrizzleOrganizationsRepository } from "./organizations.js";
import { DrizzleOutboxAppender } from "./outbox.js";

export const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);

export function organizationsOn(
  db: NodePgDatabase,
  defaultRoles?: readonly RoleDefinition[],
): OrganizationServiceImpl {
  const identity = new IdentityServiceImpl({
    repo: new DrizzleIdentityRepository(db),
    mailer: { send: async () => {} } as unknown as Mailer,
    uow: new DrizzleUnitOfWork(db, (tx) => ({
      identity: new DrizzleIdentityRepository(tx),
      outbox: new DrizzleOutboxAppender(tx),
    })),
    images: { ownsImage: async () => true, syncPublicImages: async () => {} },
    sessions: () => ({ confirmEmail: async () => {} }),
  });
  const repo = new DrizzleOrganizationsRepository(db);
  const content = new DrizzleContentRepository(db);
  const unused = () => {
    throw new Error("not used");
  };
  const uow = new DrizzleUnitOfWork(db, (tx) => ({
    organizations: new DrizzleOrganizationsRepository(tx),
    outbox: new DrizzleOutboxAppender(tx),
  }));
  return new OrganizationServiceImpl({
    repo,
    apps: new OrgApps({ repo, uow, reservedDomains: [] }),
    people: identity,
    content: () => ({
      contentTypeOf: (orgId, contentId) => content.contentTypeOf(orgId, contentId),
    }),
    images: { syncPublicImages: async () => {} },
    videos: { libraryVideos: async () => [], scheduleVideoRemoval: async () => {} },
    uow,
    orgAdmin: unused,
    sessions: unused,
    grants: () => ({ holdsAnyGrant: async () => false }),
    ...(defaultRoles && { defaultRoles }),
  });
}
