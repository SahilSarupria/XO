/**
 * G2g end to end: a plan built from a goal files its documents into a person's own Google Drive, through a sign-in that may file
 * there (`files.write`: drive.file, nothing broader), only after a person approves exactly which documents go into which folder;
 * each file is read back; a document filed before is not filed again; a sign-in revoked after the approval files nothing; the
 * audit trail carries counts, never a name. The Drive is a fake that holds only what the app made, as drive.file does.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import type { EgressDeps, EgressResponse, VettedRequest } from '@xo/connectors';
import type { CredentialsConfig } from '../src/credentials/credentials.js';
import { driveFilingHttp } from '../src/source-connections/drive-filing.js';
import type { WorkspaceDataConfig } from '../src/workspace/workspace-context.js';
import type { WorkspaceRecord } from '../src/workspace/workspace.js';
import { TestServer, withTempDir } from './test-helpers.js';

const DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file';
const idToken = (claims: Record<string, unknown>): string => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
const PDF = (s: string) => `%PDF-1.4\n% ${s}\n%%EOF\n`;
const MEMBERS = 'Member,Email\nAsha Rao,asha@mail.example\nBen Ortiz,ben@mail.example\n';

interface DFile {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  bytes?: Buffer;
}

/** A fake Google: OAuth for drive.file, and a Drive holding only what the app made, with resumable uploads. */
function fakeGoogle(files: Map<string, DFile>, seen: { method: string; url: string; auth?: string }[]): EgressDeps {
  let n = 0;
  const sessions = new Map<string, { name: string; parents: string[]; type: string }>();
  const j = (status: number, body: unknown, headers: Record<string, string> = {}): EgressResponse => ({
    status,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? '' : JSON.stringify(body),
  });
  const view = (f: DFile) => ({
    id: f.id,
    name: f.name,
    parents: f.parents,
    trashed: false,
    ...(f.bytes !== undefined ? { size: String(f.bytes.length), md5Checksum: createHash('md5').update(f.bytes).digest('hex') } : {}),
    webViewLink: `https://drive.google.com/file/d/${f.id}/view`,
  });
  return {
    resolve: async () => ['142.250.80.10'],
    transport: async (req: VettedRequest): Promise<EgressResponse> => {
      seen.push({
        method: req.method,
        url: req.url.toString(),
        ...(req.headers['authorization'] !== undefined ? { auth: req.headers['authorization'] } : {}),
      });
      if (req.url.hostname === 'oauth2.googleapis.com')
        return j(200, {
          access_token: 'ya29.FILING-ACCESS-SECRET',
          refresh_token: '1//FILING-REFRESH-SECRET',
          expires_in: 3599,
          token_type: 'Bearer',
          scope: `openid https://www.googleapis.com/auth/userinfo.email ${DRIVE_FILE}`,
          id_token: idToken({ iss: 'https://accounts.google.com', aud: 'cid.apps', sub: '1098', email: 'ops@acme.example' }),
        });
      if (req.headers['authorization'] !== 'Bearer ya29.FILING-ACCESS-SECRET') return j(401, { error: { code: 401 } });
      const u = req.url;
      if (req.method === 'GET' && u.pathname === '/drive/v3/files') {
        const q = u.searchParams.get('q') ?? '';
        const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1]?.replace(/\\(.)/g, '$1');
        const parent = /'([^']+)' in parents/.exec(q)?.[1];
        const folder = q.includes('vnd.google-apps.folder');
        return j(200, {
          files: [...files.values()]
            .filter((f) => f.name === name && f.parents.includes(parent!) && (!folder || f.mimeType.endsWith('folder')))
            .map(view),
        });
      }
      if (req.method === 'POST' && u.pathname === '/drive/v3/files') {
        const b = JSON.parse(String(req.body)) as { name: string; mimeType: string; parents: string[] };
        const id = `fld${++n}`;
        files.set(id, { id, name: b.name, mimeType: b.mimeType, parents: b.parents });
        return j(200, { id });
      }
      if (req.method === 'POST' && u.pathname === '/upload/drive/v3/files') {
        const b = JSON.parse(String(req.body)) as { name: string; parents: string[] };
        const sid = `up${++n}`;
        sessions.set(sid, { ...b, type: req.headers['x-upload-content-type'] ?? '' });
        return j(200, undefined, { location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${sid}` });
      }
      if (req.method === 'PUT' && u.pathname === '/upload/drive/v3/files') {
        const s = sessions.get(u.searchParams.get('upload_id') ?? '');
        if (s === undefined) return j(404, {});
        const id = `file${++n}`;
        files.set(id, { id, name: s.name, mimeType: s.type, parents: s.parents, bytes: Buffer.from(req.body as Uint8Array) });
        return j(200, view(files.get(id)!));
      }
      const m = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
      if (req.method === 'GET' && m !== null) {
        const f = files.get(m[1]!);
        return f === undefined ? j(404, { error: { code: 404, errors: [{ reason: 'notFound' }] } }) : j(200, view(f));
      }
      return j(404, {});
    },
  };
}

type Run = {
  runId: string;
  state: string;
  waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[];
  outputs?: Record<string, unknown>;
};

async function withFilingDrive(
  fn: (c: {
    server: TestServer;
    base: string;
    files: Map<string, DFile>;
    seen: { method: string; url: string; auth?: string }[];
  }) => Promise<void>,
) {
  await withTempDir('xo-g2g-', async (dataDir) => {
    const files = new Map<string, DFile>();
    const seen: { method: string; url: string; auth?: string }[] = [];
    const credentials: CredentialsConfig = {
      masterKey: randomBytes(32),
      clients: { google: { clientId: 'cid.apps', clientSecret: 'client-secret' }, microsoft: undefined },
      redirectUri: 'https://xo.acme.example/oauth/callback',
      oauth: fakeGoogle(files, seen),
    };
    const server = await TestServer.start({ workspaceDataDir: dataDir, credentials });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const start = await server.request('POST', `${base}/credentials/oauth`, { provider: 'google', capabilities: ['files.write'] });
      assert.equal(start.status, 201, start.bodyText);
      const consent = start.json<{ authorizationUrl: string; scopes: string[] }>();
      assert.deepEqual(consent.scopes, ['openid', 'email', DRIVE_FILE], 'only the files XO makes: nothing else in the drive');
      const state = new URL(consent.authorizationUrl).searchParams.get('state')!;
      const cb = await server.request('GET', `/oauth/callback?state=${state}&code=4%2Fabc`, undefined, { authorization: '' });
      assert.equal(cb.status, 200, cb.bodyText);
      for (const [name, body] of [
        ['members.csv', MEMBERS],
        ['Asha Rao certificate.pdf', PDF('asha')],
        ['Ben Ortiz certificate.pdf', PDF('ben')],
        ['Asha Rao ID proof.pdf', PDF('asha id')],
      ] as const)
        assert.equal((await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(body))).status, 201);
      await fn({ server, base, files, seen });
    } finally {
      await server.stop();
    }
  });
}

const design = async (server: TestServer, base: string, goal: string) => {
  const made = await server.request('POST', `${base}/workflow-designs`, { goal });
  assert.equal(made.status, 201, made.bodyText);
  return made.json<{
    designs: {
      designId: string;
      digest: string;
      trace: { steps: string[]; evidence: string[]; plan?: { filing?: { folder: string; drive?: { name: string } } } };
    }[];
  }>().designs[0]!;
};

test('G2g: certificates filed into a folder of the person’s Google Drive after approval, each read back, never twice', async () => {
  await withFilingDrive(async ({ server, base, files, seen }) => {
    const d = await design(server, base, 'File each member’s certificate into the Certificates folder in our Google Drive');
    const filing = d.trace.plan?.filing as { folder: string; drive?: { id: string; name: string; provider: string } } | undefined;
    assert.equal(filing?.folder, 'Certificates');
    assert.deepEqual([filing?.drive?.name, filing?.drive?.provider], ['Google Drive of ops@acme.example', 'google']);
    assert.ok(
      d.trace.steps.some((s) =>
        s.startsWith('File each row’s documents into the folder “Certificates” in “Google Drive of ops@acme.example”'),
      ),
      d.trace.steps.join(' | '),
    );
    assert.ok(d.trace.steps.some((s) => s.includes('each document filed into “Google Drive of ops@acme.example”')));
    const wf = (
      await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
    ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
    const W = `${base}/constructed-workflows/${wf}`;

    const run1 = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
    assert.equal(run1.state, 'waiting', JSON.stringify(run1));
    const a = run1.waitingFor[0]!;
    assert.match(a.summary, /File these\? 2 documents into Google Drive of ops@acme\.example: Certificates \(2\)/);
    assert.equal(seen.filter((x) => x.url.includes('/upload/')).length, 0, 'nothing leaves before the approval');

    const done = (
      await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest })
    ).json<{ run: Run }>().run;
    assert.equal(done.state, 'completed', JSON.stringify(done));
    const folder = [...files.values()].find((f) => f.mimeType.endsWith('folder'))!;
    assert.deepEqual([folder.name, folder.parents], ['Certificates', ['root']], 'a folder XO made at the top of the drive');
    const filed = [...files.values()].filter((f) => f.bytes !== undefined);
    assert.deepEqual(filed.map((f) => f.name).sort(), ['Asha Rao certificate.pdf', 'Ben Ortiz certificate.pdf']);
    assert.ok(filed.every((f) => f.parents[0] === folder.id && f.mimeType === 'application/pdf'));
    assert.equal(filed.find((f) => f.name.startsWith('Asha'))!.bytes!.toString(), PDF('asha'), 'the bytes as sent');
    // every request went to Google's own API host, with the sign-in's token only in the header
    assert.ok(
      seen.filter((x) => x.url.startsWith('https://www.googleapis.com/')).every((x) => x.auth === 'Bearer ya29.FILING-ACCESS-SECRET'),
    );

    const view = (await server.request('GET', `${W}/runs/${a.runId}/messages`)).json<{
      messages: {
        filing?: {
          drive: string;
          summary?: string;
          files: { name: string; folder: string; status: string; checked?: string; link?: string }[];
        };
      };
    }>().messages.filing!;
    assert.equal(view.drive, 'Google Drive of ops@acme.example');
    assert.ok(
      view.files.every((f) => f.status === 'filed' && f.checked === 'name, size, MD5 and folder' && f.link?.startsWith('https://')),
    );
    assert.match(view.summary ?? '', /2 documents filed into Google Drive of ops@acme\.example, each read back/);

    // the same documents again: filed before, so nothing is prepared, nothing asked, nothing sent
    const run2 = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
    assert.equal(run2.state, 'completed', JSON.stringify(run2));
    assert.equal([...files.values()].filter((f) => f.bytes !== undefined).length, 2, 'never twice');

    // counts and ids in the audit trail, never a document's name or a folder
    const audit = (await server.request('GET', `${base}/audit/events?event=constructed_workflow.documents_filed`)).bodyText;
    assert.match(audit, /"filed":2/);
    assert.ok(!audit.includes('certificate') && !audit.includes('Certificates'));
  });
});

test('G2g: a sign-in revoked after the approval files nothing, and says why', async () => {
  await withFilingDrive(async ({ server, base, files }) => {
    const d = await design(server, base, 'File each member’s certificate into the Certificates folder in Google Drive');
    const wf = (
      await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
    ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
    const W = `${base}/constructed-workflows/${wf}`;
    const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
    const a = run.waitingFor[0]!;
    const cred = (await server.request('GET', `${base}/credentials`)).json<{ credentials: { credentialId: string }[] }>().credentials[0]!;
    assert.equal((await server.request('POST', `${base}/credentials/${cred.credentialId}/revoke`, {})).status, 200);
    const done = (
      await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest })
    ).json<{ run: Run }>().run;
    assert.equal(done.state, 'completed', JSON.stringify(done));
    assert.equal([...files.values()].filter((f) => f.bytes !== undefined).length, 0, 'nothing reached the drive');
    const view = (await server.request('GET', `${W}/runs/${a.runId}/messages`)).json<{
      messages: { filing?: { files: { status: string; why?: string }[] } };
    }>().messages.filing!;
    assert.ok(
      view.files.every((f) => f.status === 'failed' && /cannot be used/.test(f.why ?? '')),
      JSON.stringify(view),
    );
    // a document that did not go is set aside, for a person
    const exceptions = (await server.request('GET', `${base}/exceptions?days=7`)).bodyText;
    assert.match(exceptions, /cannot be used/);
  });
});

test('G2g: without a drive that may be filed into, the plan files in XO and says what it would take', async () => {
  await withTempDir('xo-g2g-none-', async (dataDir) => {
    const server = await TestServer.start({ workspaceDataDir: dataDir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      await server.request('POST', `${base}/sources?filename=members.csv`, Buffer.from(MEMBERS));
      await server.request('POST', `${base}/sources?filename=${encodeURIComponent('Asha Rao certificate.pdf')}`, Buffer.from(PDF('a')));
      const made = await server.request('POST', `${base}/workflow-designs`, {
        goal: 'File each member’s certificate into the Certificates folder in Google Drive',
      });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{
        designs: { trace: { plan?: { filing?: unknown }; notPossible?: { needs: string }[]; warnings: string[] } }[];
      }>().designs[0]!;
      assert.deepEqual(d.trace.plan?.filing, { folder: 'Certificates' }, 'a folder in XO');
      assert.match(JSON.stringify(d.trace), /filing into Google Drive needs a sign-in that may file there/);
    } finally {
      await server.stop();
    }
  });
});

test('G2g: OneDrive filing goes to Microsoft’s own hosts; an upload address carries no token and is only Microsoft storage', async () => {
  await withTempDir('xo-g2g-ms-', async (dataDir) => {
    const seen: { url: string; auth?: string }[] = [];
    const deps: EgressDeps = {
      resolve: async () => ['20.190.160.1'],
      transport: async (req) => {
        seen.push({
          url: req.url.toString(),
          ...(req.headers['authorization'] !== undefined ? { auth: req.headers['authorization'] } : {}),
        });
        if (req.url.hostname === 'login.microsoftonline.com')
          return {
            status: 200,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              access_token: 'MS-ACCESS',
              refresh_token: 'MS-REFRESH',
              expires_in: 3600,
              token_type: 'Bearer',
              scope: 'openid email offline_access Files.ReadWrite',
              id_token: idToken({
                iss: 'https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0',
                aud: 'ms-cid',
                tid: '9188040d-6c67-4c5b-b112-36a304b66dad',
                sub: 'x',
                email: 'ops@contoso.example',
              }),
            }),
          };
        return { status: 200, headers: { 'content-type': 'application/json' }, body: '{"id":"x"}' };
      },
    };
    const credentials: CredentialsConfig = {
      masterKey: randomBytes(32),
      clients: { google: undefined, microsoft: { clientId: 'ms-cid', clientSecret: 'ms-secret' } },
      redirectUri: 'https://xo.acme.example/oauth/callback',
      oauth: deps,
    };
    const server = await TestServer.start({ workspaceDataDir: dataDir, credentials });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const start = await server.request('POST', `${base}/credentials/oauth`, { provider: 'microsoft', capabilities: ['files.write'] });
      assert.equal(start.status, 201, start.bodyText);
      assert.deepEqual(start.json<{ scopes: string[] }>().scopes, ['openid', 'email', 'offline_access', 'Files.ReadWrite']);
      const state = new URL(start.json<{ authorizationUrl: string }>().authorizationUrl).searchParams.get('state')!;
      assert.equal((await server.request('GET', `/oauth/callback?state=${state}&code=abc`, undefined, { authorization: '' })).status, 200);
      const cred = (await server.request('GET', `${base}/credentials`)).json<{ credentials: { credentialId: string }[] }>().credentials[0]!;
      const http = await driveFilingHttp(
        {
          workspace: { workspaceId: ws, identityId: 'idn_x' } as WorkspaceRecord,
          dataConfig: { dataRootDir: dataDir, credentials: async () => credentials } as unknown as WorkspaceDataConfig,
          env: {},
        },
        cred.credentialId,
        'microsoft',
      );
      await http.send({ method: 'GET', url: 'https://graph.microsoft.com/v1.0/me/drive/root:/Claims' });
      assert.equal(seen.at(-1)!.auth, 'Bearer MS-ACCESS');
      await http.sendUnauthorised({
        url: 'https://contoso-my.sharepoint.com/personal/x/upload/1',
        bytes: new Uint8Array([1, 2, 3]),
        headers: { 'content-range': 'bytes 0-2/3' },
      });
      assert.equal(seen.at(-1)!.auth, undefined, 'the upload address carries its own authorisation');
      await assert.rejects(http.send({ method: 'GET', url: 'https://example.com/x' }), /not on the allowlist/);
      await assert.rejects(
        http.sendUnauthorised({ url: 'https://evil.example/upload', bytes: new Uint8Array([1]), headers: {} }),
        /not on the allowlist/,
      );
    } finally {
      await server.stop();
    }
  });
});
