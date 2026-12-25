import { describe, expect, it } from 'vitest';
import { OWNER, runCase, toolSpecs, type ToolCase } from '../test-support.js';
import { automationTools } from './automations.js';

const workflow = {
  name: 'Welcome',
  triggers: ['student.invited'],
  actions: [{ type: 'sendEmail', input: { subject: 'Hi' } }],
};

const NOW = new Date('2026-11-11T10:00:00.000Z');
const AUTOMATION = {
  orgId: 'org_1',
  id: 'aut_1',
  name: 'Welcome',
  description: null,
  triggers: ['student.invited'],
  actions: [{ type: 'sendEmail', input: { subject: 'Hi' } }],
  enabled: true,
  filter: null,
  createdAt: NOW,
  updatedAt: NOW,
};
const WEBHOOK = {
  orgId: 'org_1',
  id: 'aut_2',
  url: 'https://hooks.example.com/lms',
  events: ['entitlement.created'],
  description: 'CRM sync',
  enabled: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const RUN = {
  orgId: 'org_1',
  id: 'run_1',
  automationId: 'aut_1',
  trigger: 'student.invited',
  eventId: 'evt_1',
  event: {
    type: 'student.invited',
    version: 1,
    id: 'evt_1',
    orgId: 'org_1',
    occurredAt: '2026-11-11T10:00:00.000Z',
    data: { email: 'james@acme.test' },
  },
  status: 'completed',
  actionResults: [{ index: 0, type: 'sendEmail', status: 'completed', recipients: ['ou_9'] }],
  startedAt: NOW,
  finishedAt: NOW,
  createdAt: NOW,
  updatedAt: NOW,
};
const TRIGGER = {
  type: 'entitlement.created',
  label: 'Access granted',
  category: 'Access',
  description: 'A person was given access.',
  emailTemplates: ['accessGranted'],
};
const ACTION = {
  type: 'sendEmail',
  description: 'Send an email.',
  inputSchema: { type: 'object' },
  source: 'system',
};
const getAutomation = {
  service: 'queries.automations.getAutomation',
  expected: ['aut_1', OWNER],
  returns: AUTOMATION,
};
const getWebhook = {
  service: 'queries.automations.getWebhook',
  expected: ['aut_2', OWNER],
  returns: WEBHOOK,
};

const cases: ToolCase[] = [
  {
    tool: 'list_automation_triggers',
    args: {},
    service: 'automations.availableTriggers',
    expected: [OWNER],
    returns: { triggers: [TRIGGER] },
  },
  {
    tool: 'list_automation_actions',
    args: {},
    service: 'automations.availableActions',
    expected: [OWNER],
    returns: [ACTION],
    shown: { actions: [ACTION] },
  },
  {
    tool: 'list_automations',
    args: { search: 'welcome', enabled: true, trigger: ['entitlement.created'], sort: 'name' },
    service: 'queries.automations.listAutomations',
    expected: [
      {
        page: 1,
        pageSize: 20,
        search: 'welcome',
        enabled: true,
        trigger: ['entitlement.created'],
        sort: 'name',
      },
      OWNER,
    ],
    returns: { rows: [AUTOMATION], total: 1, page: 1, pageSize: 20 },
  },
  {
    tool: 'get_automation',
    args: { automationId: 'aut_1' },
    service: 'queries.automations.getAutomation',
    expected: ['aut_1', OWNER],
    returns: AUTOMATION,
  },
  {
    tool: 'list_webhooks',
    args: {},
    service: 'queries.automations.listWebhooks',
    expected: [{ page: 1, pageSize: 20 }, OWNER],
    returns: { rows: [WEBHOOK], total: 1, page: 1, pageSize: 20 },
  },
  {
    tool: 'get_webhook',
    args: { webhookId: 'aut_2' },
    service: 'queries.automations.getWebhook',
    expected: ['aut_2', OWNER],
    returns: WEBHOOK,
  },
  {
    tool: 'list_automation_runs',
    args: { automationId: 'aut_1', status: 'completed', sort: '-finishedAt' },
    service: 'queries.automations.listAutomationRuns',
    expected: [
      'aut_1',
      { page: 1, pageSize: 20, status: ['completed'], sort: '-finishedAt' },
      OWNER,
    ],
    returns: { rows: [RUN], total: 1, page: 1, pageSize: 20 },
  },
  {
    tool: 'create_automation',
    args: workflow,
    service: 'automations.create',
    expected: [workflow, OWNER],
    returns: { id: 'aut_1' },
    reads: getAutomation,
  },
  {
    tool: 'update_automation',
    args: { automationId: 'aut_1', enabled: false },
    service: 'automations.update',
    expected: ['aut_1', { enabled: false }, OWNER],
    reads: getAutomation,
  },
  {
    tool: 'get_automation_run',
    args: { runId: 'run_1' },
    service: 'queries.automations.getAutomationRun',
    expected: ['run_1', OWNER],
    returns: RUN,
  },
  {
    tool: 'rerun_automation_run',
    args: { runId: 'run_1' },
    service: 'automations.rerun',
    expected: ['run_1', OWNER],
    reads: {
      service: 'queries.automations.getAutomationRun',
      expected: ['run_1', OWNER],
      returns: RUN,
    },
  },
  {
    tool: 'delete_automation',
    args: { automationId: 'aut_1' },
    service: 'automations.delete',
    expected: ['aut_1', OWNER],
    returns: true,
  },
  {
    tool: 'update_webhook',
    args: { webhookId: 'aut_2', enabled: false },
    service: 'automations.updateWebhook',
    expected: ['aut_2', { enabled: false }, OWNER],
    returns: undefined,
    reads: getWebhook,
  },
  {
    tool: 'delete_webhook',
    args: { webhookId: 'aut_2' },
    service: 'automations.deleteWebhook',
    expected: ['aut_2', OWNER],
    returns: true,
  },
];

describe('workflow and webhook tools', () => {
  it('declare their operation and hints', () => {
    expect(toolSpecs(automationTools)).toEqual([
      ['list_automation_triggers', 'read', true, false],
      ['list_automation_actions', 'read', true, false],
      ['list_automations', 'read', true, false],
      ['get_automation', 'read', true, false],
      ['list_webhooks', 'read', true, false],
      ['get_webhook', 'read', true, false],
      ['list_automation_runs', 'read', true, false],
      ['get_automation_run', 'read', true, false],
      ['create_automation', 'write', false, false],
      ['update_automation', 'write', true, false],
      ['rerun_automation_run', 'write', false, true],
      ['delete_automation', 'destructive', true, false],
      ['update_webhook', 'write', true, false],
      ['delete_webhook', 'destructive', true, false],
    ]);
  });

  it.each(cases)('$tool calls $service once', (c) => runCase(automationTools, c));
});
