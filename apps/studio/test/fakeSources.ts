/**
 * A fake of the workspace source-connection API (docs/SOURCE_CONNECTIONS.md) and the slice of the credentials API Studio uses, for
 * Studio tests. It answers in the platform's JSON; anything else goes to the wrapped fetch.
 */
type Json = Record<string, unknown>;

export class FakeSources {
  connections: Json[] = [];
  accounts: Json[] = [];
  calls: Array<{ method: string; path: string; body?: Json }> = [];
  options: Json = {
    localFolder: { available: false },
    drives: [
      {
        provider: 'microsoft',
        kind: 'microsoft_drive',
        displayName: 'OneDrive or SharePoint',
        available: false,
        reason: 'provider_not_configured',
      },
      { provider: 'google', kind: 'google_drive', displayName: 'Google Drive', available: true },
    ],
    agent: { available: true, serverAddress: 'https://xo.acme.example' },
    mailboxes: [
      { protocol: 'imap', displayName: 'Any mailbox (IMAP)', available: true },
      { protocol: 'pop3', displayName: 'Mailbox that offers only POP3', available: true },
      {
        protocol: 'microsoft_graph',
        provider: 'microsoft',
        kind: 'mailbox',
        displayName: 'Outlook, Hotmail or Microsoft 365',
        available: false,
        reason: 'provider_not_configured',
      },
      { protocol: 'gmail_api', provider: 'google', kind: 'mailbox', displayName: 'Gmail', available: true },
    ],
    calendars: [
      {
        protocol: 'microsoft_graph',
        provider: 'microsoft',
        kind: 'calendar',
        displayName: 'Outlook or Microsoft 365 calendar',
        available: false,
        reason: 'provider_not_configured',
      },
      { protocol: 'google_calendar', provider: 'google', kind: 'calendar', displayName: 'Google calendar', available: true },
    ],
  };
  /** K2: what the fake's mail and calendars show once read; `signalsAbsent` makes the routes 404 (an older server). */
  signals: Json[] = [];
  signalsAbsent = false;
  scanned: Json | undefined = undefined;
  found: Json[] = [
    {
      signalId: 'sig_rec1',
      kind: 'recurring',
      statement: '“Renewal pipeline review” repeats every week on Monday.',
      details: { what: 'Renewal pipeline review', every: 'every week on Monday' },
      evidence: [
        {
          sourceId: 'src_e1',
          filename: '2026-11-02 Renewal pipeline review.ics',
          quote: 'RRULE:FREQ=WEEKLY;BYDAY=MO',
          at: '2026-11-01T00:00:00.000Z',
        },
      ],
    },
    {
      signalId: 'sig_dl1',
      kind: 'deadline',
      statement: 'Due 2026-12-15: “Please send the signed agreement by 15 December 2026.” (Priya Menon, “Agreement for the new year”).',
      details: { due: '2026-12-15' },
      evidence: [
        {
          sourceId: 'src_m1',
          filename: 'agreement.eml',
          quote: 'Please send the signed agreement by 15 December 2026.',
          at: '2026-12-01T05:30:00.000Z',
        },
      ],
    },
    {
      signalId: 'sig_cm1',
      kind: 'commitment',
      statement: 'Acme Accounts said: “We will send the revised quote by Friday.” (by 2026-12-11).',
      details: { due: '2026-12-11' },
      evidence: [{ sourceId: 'src_m2', filename: 'reply.eml', quote: 'We will send the revised quote by Friday.' }],
    },
    {
      signalId: 'sig_pt1',
      kind: 'party',
      statement: 'brightlabs.example is an organisation the team works with: 2 messages and 1 meeting (it repeats), with Priya Menon.',
      details: { party: 'brightlabs.example' },
      evidence: [{ sourceId: 'src_m1', filename: 'agreement.eml', quote: 'From: Priya Menon <priya@brightlabs.example>' }],
    },
  ];
  /** Phase 1.1: the XO Connect directory the fake answers. */
  directory: Json[] = [
    {
      id: 'mail_in.pop3',
      name: 'Mailbox that offers only POP3',
      category: 'mail_in',
      direction: 'reads',
      does: 'Reads the messages and attachments of the inbox, leaving every message on the server.',
      never: 'Deletes a message.',
      examples: ['free Rediffmail'],
      available: true,
      connected: 0,
    },
    {
      id: 'mail_in.microsoft',
      name: 'Outlook, Hotmail or Microsoft 365 mailbox',
      category: 'mail_in',
      direction: 'reads',
      does: 'Reads the messages of the folders you choose.',
      never: 'Sends, flags, moves or deletes a message.',
      available: false,
      missingText: ['Microsoft sign-in is not set up on this XO yet.'],
    },
    {
      id: 'actions.webhook',
      name: 'A webhook',
      category: 'actions',
      direction: 'acts',
      does: 'Posts a signed notice.',
      never: 'Posts to an address off the allowlist.',
      available: true,
    },
  ];
  /** Set to make every source-connection route answer 404 (a server without source connections). */
  absent = false;
  private n = 0;
  private codes = 0;

  constructor(private readonly inner: (input: string, init?: RequestInit) => Promise<Response>) {}

  /** What the agent does on the computer once it pairs and sends the folder. */
  agentPairs(connectionId: string, label = 'office-pc'): void {
    const c = this.find(connectionId)!;
    c['displayName'] = 'Renewals';
    c['agent'] = { paired: true, label, platform: 'darwin', pairedAt: '2026-11-17T09:00:00Z', lastSeenAt: '2026-11-17T09:00:05Z' };
    c['items'] = [{ key: 'clients.csv', name: 'clients.csv', extension: '.csv', sizeBytes: 120, modifiedAt: '2026-11-16T10:00:00Z' }];
    c['lastSync'] = this.report({ added: 1, skipped: { hidden: 1 } });
    c['freshness'] = { state: 'current', asOf: '2026-11-17T09:00:05Z' };
    this.bump(c);
  }

  /** K2: the person allowed read-only access to a calendar at the provider. */
  calendarConsentCompletes(provider: 'google' | 'microsoft'): void {
    this.accounts.push({
      credentialId: `crd_${'c'.repeat(23)}${this.accounts.length}`,
      kind: 'oauth',
      provider,
      capabilities: ['calendar.read'],
      scopes: ['openid', 'email'],
      accountLabel: 'ops@acme.example',
      state: 'active',
      createdAt: '2026-11-17T09:00:00Z',
    });
  }

  /** The person allowed access at the provider. */
  consentCompletes(provider: 'google' | 'microsoft'): void {
    this.accounts.push({
      credentialId: `crd_${'a'.repeat(23)}${this.accounts.length}`,
      kind: 'oauth',
      provider,
      capabilities: ['files.read'],
      scopes: ['openid', 'email'],
      accountLabel: 'ops@acme.example',
      state: 'active',
      createdAt: '2026-11-17T09:00:00Z',
    });
  }

  private find(id: string): Json | undefined {
    return this.connections.find((c) => c['connectionId'] === id);
  }
  private bump(c: Json): void {
    c['revision'] = (c['revision'] as number) + 1;
  }
  private report(o: Partial<{ added: number; changed: number; removed: number; skipped: Json }> = {}): Json {
    return {
      at: '2026-11-17T09:00:05Z',
      outcome: 'complete',
      added: 0,
      changed: 0,
      unchanged: 0,
      removed: 0,
      failed: {},
      skipped: {},
      ...o,
    };
  }
  private detail(c: Json): Json {
    return { ...c, files: (c['items'] as unknown[]).length };
  }
  private create(kind: string, displayName: string, extra: Json = {}): Json {
    const c: Json = {
      connectionId: `scn_${(++this.n).toString(16).padStart(24, '0')}`,
      kind,
      displayName,
      sync: { mode: 'manual' },
      paused: false,
      freshness: { state: 'never_synced' },
      createdAt: '2026-11-17T09:00:00Z',
      createdBy: 'sally',
      revision: 1,
      updatedAt: '2026-11-17T09:00:00Z',
      items: [],
      retired: [],
      proposals: [],
      ...extra,
    };
    this.connections.push(c);
    return c;
  }
  private pairing(c: Json): Json {
    const code = `ABCD-EFGH-JKMN-PQ${(++this.codes).toString().padStart(2, '2')}`;
    const expiresAt = '2026-11-17T09:15:00Z';
    c['agent'] = { paired: false, pairingExpiresAt: expiresAt };
    return {
      code,
      expiresAt,
      command: `xo agent pair --server https://xo.acme.example --code ${code} --folder <the folder on your computer>`,
    };
  }

  fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? 'GET';
    const full = input.replace(/^\/api/, '');
    const path = full.split('?')[0]!;
    const query = new URLSearchParams(full.includes('?') ? full.slice(full.indexOf('?') + 1) : '');
    const body = typeof init?.body === 'string' && init.body.length > 0 ? (JSON.parse(init.body) as Json) : {};
    const reply = (status: number, data: unknown) => Promise.resolve(new Response(JSON.stringify(data), { status }));
    const err = (status: number, code: string, message: string) => reply(status, { error: { code, message } });
    let m: RegExpMatchArray | null;

    if ((m = path.match(/^\/workspaces\/[^/]+\/credentials(\/.*)?$/))) {
      this.calls.push({ method, path, ...(method !== 'GET' ? { body } : {}) });
      if (method === 'GET' && m[1] === undefined) return reply(200, { credentials: this.accounts });
      if (method === 'POST' && m[1] === '/basic') {
        const credentialId = `crd_${'b'.repeat(23)}${this.accounts.length}`;
        const cred = {
          credentialId,
          kind: 'basic',
          provider: body['provider'],
          capabilities: body['capabilities'],
          scopes: [],
          username: body['username'],
          host: body['host'],
          state: 'active',
          createdAt: '2026-11-17T09:00:00Z',
        };
        this.accounts.push(cred);
        return reply(201, { credential: cred });
      }
      if (method === 'POST' && m[1] === '/oauth') {
        const host =
          body['provider'] === 'microsoft'
            ? 'login.microsoftonline.com/common/oauth2/v2.0/authorize'
            : 'accounts.google.com/o/oauth2/v2/auth';
        return reply(201, {
          authorizationUrl: `https://${host}?state=s1&scope=openid`,
          provider: body['provider'],
          scopes: ['openid', 'email'],
          expiresAt: '2026-11-17T09:10:00Z',
        });
      }
    }
    if (/^\/workspaces\/[^/]+\/connect\/directory$/.test(path) && method === 'GET') {
      this.calls.push({ method, path });
      if (this.absent) return err(404, 'XO_NOT_FOUND', `no route ${method} ${path}`);
      return reply(200, { entries: this.directory });
    }
    if ((m = path.match(/^\/workspaces\/[^/]+\/work-signals(\/.*)?$/))) {
      this.calls.push({ method, path, ...(method !== 'GET' ? { body } : {}) });
      if (this.signalsAbsent) return err(404, 'XO_NOT_FOUND', `no route ${method} ${path}`);
      const view = () => ({
        ...(this.scanned ?? {}),
        ownDomains: this.scanned === undefined ? [] : ['acme.example'],
        signals: this.signals,
      });
      if (method === 'GET' && m[1] === undefined) return reply(200, view());
      if (method === 'POST' && m[1] === '/scan') {
        const known = new Map(this.signals.map((x) => [x['signalId'], x]));
        this.signals = this.found.map(
          (f) => known.get(f['signalId']) ?? { ...f, status: 'proposed', firstSeen: '2026-12-26T10:00:00.000Z' },
        );
        this.scanned = {
          scannedAt: '2026-12-26T10:00:00.000Z',
          window: { from: body['from'] ?? '2026-11-25', to: body['to'] ?? '2026-12-26' },
          read: { messages: 6, events: 2, skipped: 0 },
        };
        return reply(200, view());
      }
      const d = m[1]?.match(/^\/([^/]+)\/decision$/);
      if (method === 'POST' && d) {
        const i = this.signals.findIndex((x) => x['signalId'] === decodeURIComponent(d[1]!));
        if (i < 0) return err(404, 'XO_NOT_FOUND', 'no such proposal');
        const decision = body['decision'];
        const { decidedBy: _b, decidedAt: _a, note: _n, ...rest } = this.signals[i]!;
        this.signals[i] =
          decision === 'reopen'
            ? { ...rest, status: 'proposed' }
            : {
                ...rest,
                status: decision === 'accept' ? 'accepted' : 'dismissed',
                decidedBy: 'sally',
                decidedAt: '2026-12-26T10:05:00.000Z',
              };
        return reply(200, { signal: this.signals[i] });
      }
      return err(404, 'XO_NOT_FOUND', 'no such route');
    }
    if (!(m = path.match(/^\/workspaces\/[^/]+\/source-connections(\/.*)?$/))) return this.inner(input, init);
    this.calls.push({ method, path, ...(method !== 'GET' ? { body } : {}) });
    if (this.absent) return err(404, 'XO_NOT_FOUND', `no route ${method} ${path}`);
    const rest = m[1] ?? '';

    if (method === 'GET' && rest === '/options') return reply(200, this.options);
    // choosing a folder on XO's own computer: one allowed folder with a subfolder
    if (method === 'GET' && rest === '/local-folders') {
      const at = query.get('path');
      if (at === null) return reply(200, { folders: [{ name: 'shared', path: '/srv/xo/shared' }], readableFiles: 0 });
      if (at === '/srv/xo/shared')
        return reply(200, { path: at, folders: [{ name: 'Claims', path: '/srv/xo/shared/Claims' }], readableFiles: 0 });
      return reply(200, { path: at, parent: '/srv/xo/shared', folders: [], readableFiles: 4 });
    }
    if (method === 'GET' && rest === '')
      return reply(200, { connections: this.connections.filter((c) => c['retiredAt'] === undefined).map((c) => this.detail(c)) });
    if (method === 'GET' && rest === '/drive-folders') {
      const parent = query.get('parent');
      if (parent === null) return reply(200, { folders: [{ ref: 'root', name: 'My Drive', kind: 'drive' }] });
      if (parent === 'root') return reply(200, { folders: [{ ref: 'fld1', name: 'Renewals', kind: 'folder' }] });
      return reply(200, { folders: [] });
    }
    if (method === 'GET' && rest === '/mail-folders') return reply(200, { folders: ['INBOX', 'Sent', 'Statements'] });
    if (method === 'GET' && rest === '/mail-provider') {
      const domain = (query.get('address') ?? '').split('@')[1] ?? '';
      if (domain === 'workspace-mail.example')
        return reply(200, {
          suggestion: {
            provider: 'Google Workspace',
            protocol: 'gmail_api',
            signIn: 'google',
            notes: ['Sign in with the company Google account.'],
            basis: 'mail_records',
          },
        });
      if (domain === 'rediffmail.com')
        return reply(200, {
          suggestion: {
            provider: 'Rediffmail',
            protocol: 'pop3',
            signIn: 'password',
            host: 'pop.rediffmail.com',
            port: 995,
            notes: ['Free Rediffmail allows POP3 only.'],
            basis: 'known',
          },
        });
      return reply(200, {
        suggestion: { provider: 'Your mail provider', protocol: 'imap', signIn: 'password', port: 993, notes: [], basis: 'unknown' },
      });
    }
    const probe = rest.match(/^\/([^/]+)\/probe$/);
    if (method === 'POST' && probe !== null)
      return reply(200, { probe: { ok: true, messages: 12, more: false, newest: '2026-11-29T10:00:00Z', elapsedMs: 840 } });
    if (method === 'POST' && rest === '') {
      const kind = body['kind'];
      if (kind === 'mailbox') {
        const mb = body['mailbox'] as Json;
        const address = String(mb['address']).toLowerCase();
        const folders = mb['folders'] as string[];
        const c = this.create('mailbox', `${address}${folders.length > 0 ? ` (${folders.join(', ')})` : ''}`, {
          mailbox: {
            protocol: mb['protocol'],
            credentialId: mb['credentialId'],
            address,
            folders,
            since: `${String(mb['since'])}T00:00:00.000Z`,
          },
          items: [
            {
              key: 'mail/uid-7-1',
              name: '2026-11-03 Commission credited.eml',
              extension: '.eml',
              sizeBytes: 900,
              modifiedAt: '2026-11-03T09:00:00.000Z',
            },
          ],
          lastSync: this.report({ added: 1 }),
          freshness: { state: 'current', asOf: '2026-11-17T09:00:05Z' },
        });
        return reply(201, { connection: this.detail(c) });
      }
      if (kind === 'calendar') {
        const cal = body['calendar'] as Json;
        const address = String(cal['address']).toLowerCase();
        const c = this.create('calendar', address, {
          calendar: {
            protocol: cal['protocol'],
            credentialId: cal['credentialId'],
            address,
            calendars: cal['calendars'],
            since: `${String(cal['since'])}T00:00:00.000Z`,
          },
          items: [
            {
              key: 'cal/primary/renewals1',
              name: '2026-11-02 Renewal pipeline review.ics',
              extension: '.ics',
              sizeBytes: 640,
              modifiedAt: '2026-11-01T00:00:00.000Z',
            },
          ],
          lastSync: this.report({ added: 1 }),
          freshness: { state: 'current', asOf: '2026-11-17T09:00:05Z' },
        });
        return reply(201, { connection: this.detail(c) });
      }
      if (kind === 'agent_folder') {
        const c = this.create('agent_folder', 'Folder on a computer (not paired yet)', {
          freshness: { state: 'needs_attention', problem: 'waiting for the agent on the computer to be paired' },
        });
        return reply(201, { connection: this.detail(c), pairing: this.pairing(c) });
      }
      if (kind === 'google_drive' || kind === 'microsoft_drive') {
        const c = this.create(kind, 'Renewals', {
          remote: { provider: kind === 'google_drive' ? 'google' : 'microsoft', credentialId: body['credentialId'] },
          items: [
            { key: 'clients.csv', name: 'clients.csv', extension: '.csv', sizeBytes: 120, modifiedAt: '2026-11-16T10:00:00Z' },
            {
              key: 'Certificates/Asha Rao.pdf',
              name: 'Asha Rao.pdf',
              extension: '.pdf',
              sizeBytes: 30,
              modifiedAt: '2026-11-16T10:00:00Z',
            },
          ],
          lastSync: this.report({ added: 2, skipped: { shortcut_not_followed: 1 } }),
          freshness: { state: 'current', asOf: '2026-11-17T09:00:05Z' },
          // C14: the provider tells XO of changes as they happen
          notifications: { state: 'live', until: '2026-11-23T09:00:05Z', lastNotifiedAt: '2026-11-17T09:00:04Z' },
          proposals: [
            {
              proposalId: 'rol_a',
              role: 'contact_list',
              label: 'a client list',
              basis: ['2 rows, each a client'],
              strength: 'strong',
              status: 'proposed',
            },
          ],
        });
        return reply(201, { connection: this.detail(c) });
      }
      if (kind === 'local_folder') {
        if (typeof body['root'] !== 'string' || !body['root'].startsWith('/srv/'))
          return err(412, 'XO_PRECONDITION_FAILED', 'the folder is not inside a folder this instance allows');
        const c = this.create('local_folder', String(body['root']).split('/').at(-1)!, {
          lastSync: this.report(),
          freshness: { state: 'current', asOf: '2026-11-17T09:00:05Z' },
        });
        return reply(201, { connection: this.detail(c) });
      }
      return err(400, 'XO_INVALID_ARGUMENT', 'bad kind');
    }
    const one = rest.match(/^\/(scn_[0-9a-f]{24})(\/.*)?$/);
    if (one === null) return err(404, 'XO_NOT_FOUND', 'no such route');
    const c = this.find(one[1]!);
    if (c === undefined) return err(404, 'XO_NOT_FOUND', 'no such connection');
    const action = one[2] ?? '';
    if (method === 'GET' && action === '') return reply(200, { connection: this.detail(c) });
    if (method === 'POST' && action === '/sync') {
      if (c['kind'] === 'agent_folder') {
        if ((c['agent'] as Json | undefined)?.['paired'] !== true)
          return err(412, 'XO_PRECONDITION_FAILED', 'the agent on the computer is not paired yet');
        c['agent'] = { ...(c['agent'] as Json), syncRequestedAt: '2026-11-17T09:30:00Z' };
        this.bump(c);
        return reply(202, { connection: this.detail(c) });
      }
      c['lastSync'] = this.report();
      this.bump(c);
      return reply(200, { connection: this.detail(c) });
    }
    if (method === 'POST' && (action === '/pause' || action === '/resume')) {
      c['paused'] = action === '/pause';
      c['freshness'] = action === '/pause' ? { state: 'paused' } : { state: 'current', asOf: '2026-11-17T09:00:05Z' };
      this.bump(c);
      return reply(200, { connection: this.detail(c) });
    }
    if (method === 'PUT' && action === '/schedule') {
      c['sync'] = body['sync'];
      this.bump(c);
      return reply(200, { connection: this.detail(c) });
    }
    if (method === 'POST' && action === '/retire') {
      c['retiredAt'] = '2026-11-17T10:00:00Z';
      c['freshness'] = { state: 'retired', at: '2026-11-17T10:00:00Z' };
      this.bump(c);
      return reply(200, { connection: this.detail(c) });
    }
    if (method === 'POST' && action === '/agent/pair') {
      const p = this.pairing(c);
      this.bump(c);
      return reply(200, { connection: this.detail(c), pairing: p });
    }
    if (method === 'POST' && (m = action.match(/^\/proposals\/([^/]+)\/decision$/))) {
      c['proposals'] = (c['proposals'] as Json[]).map((p) => (p['proposalId'] === m![1] ? { ...p, status: body['decision'] } : p));
      this.bump(c);
      return reply(200, { connection: this.detail(c) });
    }
    return err(404, 'XO_NOT_FOUND', 'no such route');
  };
}
