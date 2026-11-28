import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { IdentityServiceImpl } from "@headless-lms/core/identity";
import { OrgApps, OrganizationServiceImpl } from "@headless-lms/core/organizations";
import { EntitlementsServiceImpl } from "@headless-lms/core/entitlements";
import { createFileUrls } from "@headless-lms/core/assets";
import { AdminReportServiceImpl } from "@headless-lms/core/reporting/admin";
import type { Mailer } from "@headless-lms/core/shared/mailer";
import { DrizzleUnitOfWork } from "../unit-of-work.js";
import { DrizzleAdminRepository } from "./admin.js";
import { DrizzleContentRepository } from "./content.js";
import { DrizzleEntitlementsRepository } from "./entitlements.js";
import { DrizzleIdentityRepository } from "./identity.js";
import { DrizzleOrganizationsRepository } from "./organizations.js";
import { DrizzleOutboxAppender } from "./outbox.js";

export const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);

export function organizationsOn(
  db: NodePgDatabase,
  isCommunityMember: () => Promise<boolean> = async () => true,
): OrganizationServiceImpl {
  const identity = new IdentityServiceImpl({
    repo: new DrizzleIdentityRepository(db),
    mailer: { send: async () => {} } as unknown as Mailer,
    uow: new DrizzleUnitOfWork(db, (tx) => ({
      identity: new DrizzleIdentityRepository(tx),
      outbox: new DrizzleOutboxAppender(tx),
    })),
    images: { ownsImage: async () => true, syncPublicImages: async () => {} },
    fileUrls,
    sessions: () => ({ confirmEmail: async () => {} }),
  });
  const repo = new DrizzleOrganizationsRepository(db);
  const content = new DrizzleContentRepository(db);
  const unused = () => {
    throw new Error("not used");
  };
  return new OrganizationServiceImpl({
    repo,
    apps: new OrgApps({ repo, reservedDomains: [] }),
    people: identity,
    content: () => ({
      contentTypeOf: (orgId, contentId) => content.contentTypeOf(orgId, contentId),
    }),
    images: { syncPublicImages: async () => {} },
    fileUrls,
    uow: new DrizzleUnitOfWork(db, (tx) => ({
      organizations: new DrizzleOrganizationsRepository(tx),
      outbox: new DrizzleOutboxAppender(tx),
    })),
    orgAdmin: unused,
    sessions: unused,
    grants: () => ({ holdsAnyGrant: async () => false, isCommunityMember }),
  });
}

export function entitlementsOn(
  db: NodePgDatabase,
  organizations: OrganizationServiceImpl,
): EntitlementsServiceImpl {
  const content = new DrizzleContentRepository(db);
  const unused = () => {
    throw new Error("not used");
  };
  return new EntitlementsServiceImpl({
    repo: new DrizzleEntitlementsRepository(db),
    content: {
      contentTypeOf: (orgId, contentId) => content.contentTypeOf(orgId, contentId),
      listContentTitles: (orgId, query) => content.listContentTitles(orgId, query),
      findBundleItems: (orgId, query) => content.findBundleItems(orgId, query),
      listCommunitiesWithBundles: (orgIds, query) =>
        content.listCommunitiesWithBundles(orgIds, query),
      getSpace: unused,
      listSpaces: unused,
      getEvent: unused,
    },
    permissions: organizations,
    fileUrls,
    uow: new DrizzleUnitOfWork(db, (tx) => ({
      entitlements: new DrizzleEntitlementsRepository(tx),
      outbox: new DrizzleOutboxAppender(tx),
    })),
  });
}

export function adminReportsOn(db: NodePgDatabase): {
  admin: AdminReportServiceImpl;
  organizations: OrganizationServiceImpl;
  grants: EntitlementsServiceImpl;
} {
  const organizations = organizationsOn(db);
  const admin = new AdminReportServiceImpl({
    repo: new DrizzleAdminRepository(db),
    comments: {
      commentCounts: async () => ({ pending: 0, published: 0, removed: 0, reported: 0 }),
    },
    moderation: { moderationCounts: async () => null },
    events: { findEvent: async () => null },
    files: { fileLinks: async () => ({}) },
  });
  return { admin, organizations, grants: entitlementsOn(db, organizations) };
}
