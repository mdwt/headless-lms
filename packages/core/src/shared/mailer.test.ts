import { describe, it, expect } from 'vitest';
import {
  emailAddress,
  emailFrom,
  EmailRenderError,
  isEmailRenderError,
  Mailer,
  type MailerSources,
} from './mailer.js';
import type {
  EmailContent,
  EmailMessage,
  EmailTemplateId,
  TemplateContext,
  TemplateRenderer,
} from './ports.js';

function fakes() {
  const rendered: { id: EmailTemplateId; ctx: TemplateContext; payload: unknown }[] = [];
  const sent: EmailMessage[] = [];
  const templates: TemplateRenderer = {
    async render(id, ctx, payload): Promise<EmailContent> {
      rendered.push({ id, ctx, payload });
      return { subject: `subject:${id}`, html: `<p>${id}</p>`, text: `text:${id}` };
    },
  };
  const email = {
    async send(message: EmailMessage) {
      sent.push(message);
    },
  };
  return { rendered, sent, templates, email };
}

const BRANDING = { brandName: 'Acme LMS', baseUrl: 'http://localhost:8001' };

const CTX: TemplateContext = {
  ...BRANDING,
  organization: null,
  courseApp: null,
  communityApp: null,
  requestedApp: null,
  recipient: { email: 's@e.com', id: null, firstName: null, lastName: null },
};

const ACME = { id: 'org_acme', name: 'Acme', slug: 'acme', metadata: { customer: 'cus_7' } };
const LEARN = { id: 'app_learn', name: 'Acme Academy', slug: 'academy' };
const CLUB = { id: 'app_club', name: 'Acme Club', slug: 'club' };
const APPS = [
  { ...LEARN, domain: 'https://learn.acme.test', courses: true, community: false },
  { ...CLUB, domain: 'https://club.acme.test', courses: false, community: true },
];

function sources(apps = APPS) {
  const asked: string[] = [];
  const identityAsked: string[] = [];
  const mailerSources: MailerSources = {
    organization: async (orgId) => {
      asked.push(orgId);
      return orgId === ACME.id ? { organization: ACME, apps } : null;
    },
    recipient: async (email) => {
      identityAsked.push(email);
      return email === 'sarah@example.com' || email === 'new@example.com'
        ? { id: 'usr_sarah', firstName: 'Sarah', lastName: 'Lee' }
        : null;
    },
    orgUser: async (orgId, orgUserId) => {
      if (orgId !== ACME.id) {
        return null;
      }
      if (orgUserId === 'ou_sarah') {
        return { id: 'ou_sarah', firstName: 'Sarah', lastName: 'Lee' };
      }
      return orgUserId === 'ou_invited'
        ? { id: 'ou_invited', firstName: null, lastName: null }
        : null;
    },
  };
  return { asked, identityAsked, mailerSources };
}

describe('emailFrom', () => {
  it('keeps the configured sender when no display name is given', () => {
    expect(emailFrom('LMS <noreply@example.com>')).toBe('LMS <noreply@example.com>');
    expect(emailFrom('noreply@example.com', '  ')).toBe('noreply@example.com');
  });

  it('names the installation address with the given display name', () => {
    expect(emailAddress('LMS <noreply@example.com>')).toBe('noreply@example.com');
    expect(emailFrom('LMS <noreply@example.com>', 'Acme')).toBe('Acme <noreply@example.com>');
    expect(emailFrom('noreply@example.com', 'Acme')).toBe('Acme <noreply@example.com>');
    expect(emailFrom('LMS <noreply@example.com>', 'Acme, Inc.')).toBe(
      '"Acme, Inc." <noreply@example.com>',
    );
    expect(emailFrom('LMS <noreply@example.com>', 'Say "hi"')).toBe(
      '"Say \\"hi\\"" <noreply@example.com>',
    );
  });

  it('flattens a display name that contains a line break', () => {
    expect(emailFrom('LMS <noreply@example.com>', 'Acme\nAcademy')).toBe(
      'Acme Academy <noreply@example.com>',
    );
    expect(emailFrom('LMS <noreply@example.com>', 'Acme\r\nAcademy')).toBe(
      'Acme Academy <noreply@example.com>',
    );
    expect(emailFrom('LMS <noreply@example.com>', '\n')).toBe('LMS <noreply@example.com>');
  });
});

describe('Mailer', () => {
  it('renders the template and sends the result', async () => {
    const { rendered, sent, templates, email } = fakes();
    const mailer = new Mailer(templates, email, BRANDING);

    await mailer.send('s@e.com', 'magicLink', { url: 'http://x/y' });

    expect(rendered).toEqual([{ id: 'magicLink', ctx: CTX, payload: { url: 'http://x/y' } }]);
    expect(sent).toEqual([
      {
        to: 's@e.com',
        subject: 'subject:magicLink',
        text: 'text:magicLink',
        html: '<p>magicLink</p>',
      },
    ]);
  });

  it('names a template that failed to render, and sends nothing', async () => {
    const { sent, email } = fakes();
    const templates: TemplateRenderer = {
      async render() {
        throw new Error('digest.posts is not an array');
      },
    };
    const mailer = new Mailer(templates, email, BRANDING);

    const failure = await mailer
      .send('s@e.com', 'magicLink', { url: 'http://x/y' })
      .catch((e) => e);

    expect(failure).toBeInstanceOf(EmailRenderError);
    expect(isEmailRenderError(failure)).toBe(true);
    expect((failure as Error).message).toBe(
      'email template magicLink failed to render: digest.posts is not an array',
    );
    expect(sent).toEqual([]);
  });

  it('gives a template the organization, its apps and the org user as the organization sees them', async () => {
    const { rendered, sent, templates, email } = fakes();
    const { asked, identityAsked, mailerSources } = sources();
    const mailer = new Mailer(templates, email, BRANDING, mailerSources);

    await mailer.send(
      { email: 'sarah@example.com', orgUserId: 'ou_sarah' },
      'courseCompleted',
      { courseTitle: 'Spanish' },
      ACME.id,
    );
    await mailer.send('s@e.com', 'magicLink', { url: 'http://x/y' });

    expect(asked).toEqual([ACME.id]);
    expect(identityAsked).toEqual(['s@e.com']);
    expect(rendered[0]?.ctx).toEqual({
      ...BRANDING,
      organization: ACME,
      courseApp: { ...LEARN, domain: 'https://learn.acme.test' },
      communityApp: { ...CLUB, domain: 'https://club.acme.test' },
      requestedApp: null,
      recipient: {
        email: 'sarah@example.com',
        id: 'ou_sarah',
        firstName: 'Sarah',
        lastName: 'Lee',
      },
    });
    expect(rendered[1]?.ctx).toEqual(CTX);
    expect(sent[0]?.fromName).toBe('Acme');
    expect(sent[1]?.fromName).toBeUndefined();
  });

  it('names no invited org user, even when identity knows the address', async () => {
    const { rendered, sent, templates, email } = fakes();
    const { identityAsked, mailerSources } = sources();
    const mailer = new Mailer(templates, email, BRANDING, mailerSources);

    await mailer.send(
      { email: 'new@example.com', orgUserId: 'ou_invited' },
      'studentInvite',
      { inviteUrl: 'http://x/welcome', studentName: 'new@example.com' },
      ACME.id,
    );
    await mailer.send(
      { email: 'gone@example.com', orgUserId: null },
      'courseCompleted',
      { courseTitle: 'Spanish' },
      ACME.id,
    );

    expect(identityAsked).toEqual([]);
    expect(rendered[0]?.ctx.recipient).toEqual({
      email: 'new@example.com',
      id: 'ou_invited',
      firstName: null,
      lastName: null,
    });
    expect(rendered[1]?.ctx.recipient).toEqual({
      email: 'gone@example.com',
      id: null,
      firstName: null,
      lastName: null,
    });
    expect(sent.map((message) => message.to)).toEqual(['new@example.com', 'gone@example.com']);
  });

  it('names the person from their own account for mail about it', async () => {
    const { rendered, templates, email } = fakes();
    const mailer = new Mailer(templates, email, BRANDING, sources().mailerSources);

    await mailer.send(
      'sarah@example.com',
      'passwordReset',
      { resetUrl: 'http://x/r' },
      ACME.id,
      LEARN.id,
    );

    expect(rendered[0]?.ctx.recipient).toEqual({
      email: 'sarah@example.com',
      id: 'usr_sarah',
      firstName: 'Sarah',
      lastName: 'Lee',
    });
  });

  it('gives a template the app the email was requested on', async () => {
    const { rendered, templates, email } = fakes();
    const mailer = new Mailer(templates, email, BRANDING, sources().mailerSources);

    await mailer.send('s@e.com', 'magicLink', { url: 'http://x/y' }, ACME.id, CLUB.id);
    await mailer.send('s@e.com', 'magicLink', { url: 'http://x/y' }, ACME.id, 'app_gone');

    expect(rendered[0]?.ctx.requestedApp).toEqual({ ...CLUB, domain: 'https://club.acme.test' });
    expect(rendered[1]?.ctx.requestedApp).toBeNull();
  });

  it('gives one app as both when it serves courses and the community, and none when there is none', async () => {
    const { rendered, templates, email } = fakes();
    const both = { ...LEARN, domain: 'https://acme.platform.test', courses: true, community: true };
    await new Mailer(templates, email, BRANDING, sources([both]).mailerSources).send(
      's@e.com',
      'courseCompleted',
      { courseTitle: 'Spanish' },
      ACME.id,
    );
    await new Mailer(templates, email, BRANDING, sources([APPS[0]!]).mailerSources).send(
      's@e.com',
      'courseCompleted',
      { courseTitle: 'Spanish' },
      ACME.id,
    );

    const app = { ...LEARN, domain: 'https://acme.platform.test' };
    expect(rendered[0]?.ctx).toMatchObject({ courseApp: app, communityApp: app });
    expect(rendered[1]?.ctx.communityApp).toBeNull();
  });

  it('gives a template no organization when the organization is gone', async () => {
    const { rendered, sent, templates, email } = fakes();
    const mailer = new Mailer(templates, email, BRANDING, sources().mailerSources);

    await mailer.send('s@e.com', 'courseCompleted', { courseTitle: 'Spanish' }, 'org_gone');

    expect(rendered[0]?.ctx).toEqual(CTX);
    expect(sent[0]?.fromName).toBeUndefined();
  });
});
