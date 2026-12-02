import { describe, expect, it } from 'vitest';
import { fakeContainer, listTools, toolContext } from '../test-support.js';
import { TOOLS } from './index.js';

const NAMES = [
  'list_courses',
  'list_modules',
  'create_course',
  'update_course',
  'create_module',
  'rename_module',
  'reorder_modules',
  'delete_course',
  'delete_module',
  'list_downloads',
  'get_download',
  'create_download',
  'update_download',
  'add_download_file',
  'rename_download_file',
  'reorder_download_files',
  'remove_download_file',
  'delete_download',
  'list_bundles',
  'create_bundle',
  'rename_bundle',
  'add_bundle_item',
  'remove_bundle_item',
  'delete_bundle',
  'list_assets',
  'list_events',
  'get_event',
  'create_event',
  'update_event',
  'cancel_event',
  'delete_event',
  'list_event_attendees',
  'get_event_analytics',
  'add_event_file',
  'rename_event_file',
  'reorder_event_files',
  'remove_event_file',
  'list_access',
  'grant_access',
  'revoke_access',
  'get_overview',
  'get_enrollment_trend',
  'get_course_analytics',
  'list_course_learners',
  'get_person_progress',
  'update_organization',
  'list_roles',
  'get_role',
  'update_role',
  'create_role',
  'reset_role',
  'delete_role',
  'list_people',
  'get_person',
  'list_role_holders',
  'set_org_role',
  'assign_role',
  'unassign_role',
  'invite_person',
  'resend_invite',
  'cancel_invite',
  'remove_person',
  'list_apps',
  'create_app',
  'update_app',
  'delete_app',
  'list_automation_triggers',
  'list_automation_actions',
  'list_automations',
  'get_automation',
  'list_webhooks',
  'get_webhook',
  'list_automation_runs',
  'get_automation_run',
  'create_automation',
  'update_automation',
  'rerun_automation_run',
  'delete_automation',
  'update_webhook',
  'delete_webhook',
  'list_comments',
  'create_activity_comment',
  'create_post_comment',
  'approve_comment',
  'restore_comment',
  'remove_comment',
  'dismiss_comment_flags',
  'list_communities',
  'get_community',
  'list_spaces',
  'get_space',
  'create_community',
  'update_community',
  'create_space',
  'update_space',
  'reorder_spaces',
  'set_space_topics',
  'add_space_link',
  'reorder_space_links',
  'remove_space_link',
  'delete_space',
  'delete_community',
  'get_community_analytics',
  'list_community_members',
  'list_space_members',
  'add_space_member',
  'invite_space_member',
  'approve_space_request',
  'decline_space_request',
  'remove_space_member',
  'list_flags',
  'list_posts',
  'get_post',
  'approve_post',
  'dismiss_post_flags',
  'remove_post',
  'restore_post',
  'dismiss_message_flags',
  'lock_chat',
  'unlock_chat',
];

describe('tool registry', () => {
  it('is exactly the designed tools, in order', () => {
    expect(TOOLS.map((tool) => tool.name)).toEqual(NAMES);
  });

  it('lists every tool with an object input schema, its output schema and explicit hints', async () => {
    const listed = await listTools(toolContext(fakeContainer()), TOOLS);
    expect(listed.map((tool) => tool.name)).toEqual(NAMES);
    for (const tool of listed) {
      expect(tool.inputSchema.type, tool.name).toBe('object');
      const declared = TOOLS.find((entry) => entry.name === tool.name)?.output;
      if (declared) {
        expect(tool.outputSchema?.type, tool.name).toBe('object');
        expect(Object.keys(tool.outputSchema?.properties ?? {}).length, tool.name).toBeGreaterThan(
          0,
        );
      } else {
        expect(tool.outputSchema, tool.name).toBeUndefined();
      }
      expect(Object.keys(tool.annotations ?? {}).sort(), tool.name).toEqual(
        ['destructiveHint', 'idempotentHint', 'openWorldHint', 'readOnlyHint', 'title'].sort(),
      );
    }
  });

  it('says in each description who may call the tool', () => {
    const who =
      /[a-z_]+:(read|write|delete|moderate)|caller (sees|does not see)|For a member|Needs to see/;
    for (const tool of TOOLS) {
      expect(tool.description, tool.name).toMatch(who);
    }
  });
});
