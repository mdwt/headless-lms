// reporting/member — read model. Reuses the content domain's Course/Module
// entities (identical wire shape); adds the enrollment reference the service
// resolves against the content service.
import type { Permission } from '../../types/index.js';

export type {
  ActivityView,
  CourseView,
  DownloadFile,
  DownloadView,
  Module,
} from '../../content/index.js';

/** Per-course progress for the student surface. Derived on read against the
 *  current published structure — never stored. */
export interface DirectoryRow {
  orgUserId: string;
  displayName: string | null;
  headline: string | null;
  bio: string | null;
  imageAssetId: string | null;
}

export interface DirectoryQuery {
  page: number;
  pageSize: number;
  search?: string;
}

export interface DirectoryEntry extends DirectoryRow {
  imageUrl: string | null;
  team: boolean;
  roleName: string | null;
  opensEverySpace: boolean;
}

export interface MemberViewer {
  orgUserId: string;
  orgRole: { key: string; name: string };
  permissions: Permission[];
  orgPermissions: Permission[];
}

export interface CourseProgressView {
  /** Keyed by activity id; absent key = not started. */
  activities: Record<string, 'in-progress' | 'completed'>;
  /** Integer 0–100: completed ÷ current published activities, rounded. */
  percent: number;
  /** The course target's own record says so. */
  completed: boolean;
  /** Per-activity reported state (the record's position map); absent key = none reported. */
  positions: Record<string, unknown>;
}
