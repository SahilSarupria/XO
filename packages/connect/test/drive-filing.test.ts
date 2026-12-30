// G2g: filing documents into a person's own Google Drive or OneDrive, in folders XO makes, each read back; over fake drives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import {
  DriveFilingError,
  fileIntoDrive,
  MICROSOFT_SIMPLE_UPLOAD_MAX,
  MICROSOFT_UPLOAD_PART,
  oneDriveName,
  quickXorHash,
  type DriveFilingHttp,
  type DriveFilingRequest,
  type DriveFilingResponse,
} from '../src/index.js';

const md5 = (b: Uint8Array) => createHash('md5').update(b).digest('hex');
const pdf = (s: string) => new TextEncoder().encode(`%PDF-1.4\n% ${s}\n%%EOF\n`);
const json = (status: number, body: unknown, headers: Record<string, string> = {}): DriveFilingResponse => ({ status, headers, body });

interface GFile {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  bytes?: Uint8Array;
  trashed?: boolean;
}

/** A fake Google Drive holding only what the app made (drive.file), with resumable uploads. */
function fakeGoogle(o: { corrupt?: boolean; loseAnswer?: boolean; refuseWith?: { status: number; reason: string } } = {}) {
  const files = new Map<string, GFile>();
  const sessions = new Map<string, { name: string; parents: string[]; type: string; length: number }>();
  const calls: DriveFilingRequest[] = [];
  let n = 0;
  const view = (f: GFile) => ({
    id: f.id,
    name: f.name,
    parents: f.parents,
    trashed: f.trashed === true,
    ...(f.bytes !== undefined ? { size: String(f.bytes.length), md5Checksum: md5(f.bytes) } : {}),
    webViewLink: `https://drive.google.com/file/d/${f.id}/view`,
  });
  const http: DriveFilingHttp = {
    async send(r) {
      calls.push(r);
      const u = new URL(r.url);
      if (u.hostname !== 'www.googleapis.com') throw new Error(`not a Google host: ${u.hostname}`);
      if (r.method === 'GET' && u.pathname === '/drive/v3/files') {
        const q = u.searchParams.get('q') ?? '';
        const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1]?.replace(/\\(.)/g, '$1');
        const parent = /'([^']+)' in parents/.exec(q)?.[1];
        const folderOnly = q.includes("mimeType = 'application/vnd.google-apps.folder'");
        return json(200, {
          files: [...files.values()]
            .filter((f) => f.name === name && f.parents.includes(parent!) && f.trashed !== true)
            .filter((f) => !folderOnly || f.mimeType === 'application/vnd.google-apps.folder')
            .map(view),
        });
      }
      if (r.method === 'POST' && u.pathname === '/drive/v3/files') {
        const b = r.json as { name: string; mimeType: string; parents: string[] };
        const id = `fld${++n}`;
        files.set(id, { id, name: b.name, mimeType: b.mimeType, parents: b.parents });
        return json(200, { id });
      }
      if (r.method === 'POST' && u.pathname === '/upload/drive/v3/files') {
        assert.equal(u.searchParams.get('uploadType'), 'resumable');
        if (o.refuseWith !== undefined)
          return json(o.refuseWith.status, {
            error: { code: o.refuseWith.status, message: 'no', errors: [{ reason: o.refuseWith.reason }] },
          });
        const b = r.json as { name: string; parents: string[] };
        const sid = `s${++n}`;
        sessions.set(sid, {
          name: b.name,
          parents: b.parents,
          type: r.headers?.['x-upload-content-type'] ?? '',
          length: Number(r.headers?.['x-upload-content-length']),
        });
        return json(200, undefined, { Location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${sid}` });
      }
      if (r.method === 'PUT' && u.pathname === '/upload/drive/v3/files') {
        const s = sessions.get(u.searchParams.get('upload_id') ?? '');
        if (s === undefined) return json(404, {});
        assert.equal(r.bytes!.length, s.length, 'the length said at the start');
        const id = `file${++n}`;
        const bytes = o.corrupt === true ? r.bytes!.subarray(1) : r.bytes!;
        files.set(id, { id, name: s.name, mimeType: s.type, parents: s.parents, bytes });
        if (o.loseAnswer === true) {
          o.loseAnswer = false;
          throw new Error('socket hang up');
        }
        return json(200, view(files.get(id)!));
      }
      const m = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
      if (r.method === 'GET' && m !== null) {
        const f = files.get(m[1]!);
        return f === undefined ? json(404, { error: { code: 404, errors: [{ reason: 'notFound' }] } }) : json(200, view(f));
      }
      return json(400, {});
    },
    async sendUnauthorised() {
      throw new Error('Google has no unauthorised uploads');
    },
  };
  return { http, files, calls };
}

test('Google Drive: the folders are made once, the file is sent and read back by name, size, MD5 and folder', async () => {
  const g = fakeGoogle();
  const bytes = pdf('asha');
  const a = await fileIntoDrive('google', g.http, {
    folder: ['Claims', "C-104 O'Brien"],
    name: 'Asha Rao.pdf',
    bytes,
    mediaType: 'application/pdf',
  });
  assert.equal(a.how, 'sent');
  assert.equal(a.name, 'Asha Rao.pdf');
  assert.equal(a.size, bytes.length);
  assert.equal(a.folder, "Claims/C-104 O'Brien");
  assert.equal(a.checked, 'name, size, MD5 and folder');
  assert.match(a.link ?? '', /^https:\/\/drive\.google\.com\//);
  const folders = [...g.files.values()].filter((f) => f.mimeType === 'application/vnd.google-apps.folder');
  assert.deepEqual(
    folders.map((f) => [f.name, f.parents[0]]),
    [
      ['Claims', 'root'],
      ["C-104 O'Brien", folders[0]!.id],
    ],
  );
  // a second file into the same folder: the folders are found, not made again
  await fileIntoDrive('google', g.http, {
    folder: ['Claims', "C-104 O'Brien"],
    name: 'Bill.pdf',
    bytes: pdf('bill'),
    mediaType: 'application/pdf',
  });
  assert.equal([...g.files.values()].filter((f) => f.mimeType === 'application/vnd.google-apps.folder').length, 2);
  const put = g.calls.find((c) => c.method === 'PUT')!;
  assert.equal(put.contentType, 'application/pdf');
});

test('Google Drive: sent once only; an answer lost after sending finds the file there and sends nothing again', async () => {
  const g = fakeGoogle({ loseAnswer: true });
  const f = { folder: ['Claims'], name: 'Asha Rao.pdf', bytes: pdf('asha'), mediaType: 'application/pdf' };
  await assert.rejects(
    fileIntoDrive('google', g.http, f),
    (e: unknown) => e instanceof DriveFilingError && e.code === 'unavailable' && e.maybeFiled,
  );
  const again = await fileIntoDrive('google', g.http, f);
  assert.equal(again.how, 'found', 'taken as filed');
  assert.equal([...g.files.values()].filter((x) => x.bytes !== undefined).length, 1, 'one file in the drive');
  assert.equal(g.calls.filter((c) => c.method === 'PUT').length, 1, 'sent once');
});

test('Google Drive: what reads back differently is reported, never assumed filed; a refusal says why', async () => {
  const g = fakeGoogle({ corrupt: true });
  await assert.rejects(
    fileIntoDrive('google', g.http, { folder: [], name: 'x.pdf', bytes: pdf('x'), mediaType: 'application/pdf' }),
    (e: unknown) => e instanceof DriveFilingError && e.code === 'mismatch' && e.maybeFiled && /MD5 differs/.test(e.message),
  );
  const full = fakeGoogle({ refuseWith: { status: 403, reason: 'storageQuotaExceeded' } });
  await assert.rejects(
    fileIntoDrive('google', full.http, { folder: [], name: 'x.pdf', bytes: pdf('x'), mediaType: 'application/pdf' }),
    (e: unknown) => e instanceof DriveFilingError && e.code === 'refused' && !e.maybeFiled,
  );
  const signedOut = fakeGoogle({ refuseWith: { status: 401, reason: 'authError' } });
  await assert.rejects(
    fileIntoDrive('google', signedOut.http, { folder: [], name: 'x.pdf', bytes: pdf('x'), mediaType: 'application/pdf' }),
    (e: unknown) => e instanceof DriveFilingError && e.code === 'credential',
  );
});

interface MItem {
  id: string;
  name: string;
  path: string;
  folder?: boolean;
  bytes?: Uint8Array;
}

/** A fake OneDrive for work or school: path addressing, QuickXorHash only, upload sessions on a SharePoint host. */
function fakeOneDrive(o: { personal?: boolean; corrupt?: boolean } = {}) {
  const items = new Map<string, MItem>();
  const calls: { method: string; url: string; auth: boolean; range?: string }[] = [];
  const sessions = new Map<string, { path: string; name: string; got: Uint8Array[] }>();
  let n = 0;
  const key = (path: string, name: string) => `${path}/${name}`.toLowerCase();
  const find = (path: string, name: string) => [...items.values()].find((i) => key(i.path, i.name) === key(path, name));
  const view = (i: MItem) => ({
    id: i.id,
    name: i.name,
    ...(i.bytes !== undefined
      ? {
          size: i.bytes.length,
          file: {
            hashes: o.personal
              ? { sha1Hash: createHash('sha1').update(i.bytes).digest('hex').toUpperCase() }
              : { quickXorHash: quickXorHash(i.bytes) },
          },
        }
      : { folder: { childCount: 0 } }),
    parentReference: { path: `/drive/root:${i.path === '' ? '' : `/${encodeURI(i.path)}`}` },
    webUrl: `https://contoso-my.sharepoint.com/personal/x/${i.id}`,
  });
  const store = (path: string, name: string, bytes: Uint8Array): MItem => {
    let finalName = name;
    for (let k = 1; find(path, finalName) !== undefined; k++) finalName = name.replace(/(\.[^.]*)?$/, ` ${k}$1`);
    const it = { id: `itm${++n}`, name: finalName, path, bytes: o.corrupt === true ? bytes.subarray(1) : bytes };
    items.set(it.id, it);
    return it;
  };
  const split = (p: string) => {
    const parts = decodeURIComponent(p)
      .split('/')
      .filter((x) => x !== '');
    return { path: parts.slice(0, -1).join('/'), name: parts.at(-1) ?? '' };
  };
  const http: DriveFilingHttp = {
    async send(r) {
      calls.push({ method: r.method, url: r.url, auth: true });
      const u = new URL(r.url);
      assert.equal(u.hostname, 'graph.microsoft.com');
      const p = u.pathname;
      let m = /^\/v1\.0\/me\/drive\/items\/([^/]+)$/.exec(p);
      if (m !== null) {
        const it = items.get(decodeURIComponent(m[1]!));
        return it === undefined ? json(404, { error: { code: 'itemNotFound' } }) : json(200, view(it));
      }
      if (r.method === 'POST' && (p === '/v1.0/me/drive/root/children' || p.endsWith(':/children'))) {
        const parent = p === '/v1.0/me/drive/root/children' ? '' : decodeURIComponent(/root:\/(.*):\/children$/.exec(p)![1]!);
        const b = r.json as { name: string };
        if (find(parent, b.name) !== undefined) return json(409, { error: { code: 'nameAlreadyExists' } });
        const it = { id: `fld${++n}`, name: b.name, path: parent, folder: true };
        items.set(it.id, it);
        return json(201, view(it));
      }
      m = /^\/v1\.0\/me\/drive\/root:\/(.+):\/content$/.exec(p);
      if (r.method === 'PUT' && m !== null) {
        assert.equal(u.searchParams.get('@microsoft.graph.conflictBehavior'), 'rename');
        assert.ok(r.bytes!.length <= MICROSOFT_SIMPLE_UPLOAD_MAX);
        const { path, name } = split(m[1]!);
        return json(201, view(store(path, name, r.bytes!)));
      }
      m = /^\/v1\.0\/me\/drive\/root:\/(.+):\/createUploadSession$/.exec(p);
      if (r.method === 'POST' && m !== null) {
        const { path, name } = split(m[1]!);
        const sid = `up${++n}`;
        sessions.set(sid, { path, name, got: [] });
        return json(200, { uploadUrl: `https://contoso-my.sharepoint.com/personal/x/_api/v2.0/drive/upload/${sid}` });
      }
      m = /^\/v1\.0\/me\/drive\/root:\/(.+)$/.exec(p);
      if (r.method === 'GET' && m !== null) {
        const { path, name } = split(m[1]!);
        const it = find(path, name);
        return it === undefined ? json(404, { error: { code: 'itemNotFound' } }) : json(200, view(it));
      }
      return json(400, {});
    },
    async sendUnauthorised(r) {
      calls.push({ method: 'PUT', url: r.url, auth: false, range: r.headers['content-range'] });
      const sid = r.url.split('/').at(-1)!;
      const s = sessions.get(sid)!;
      s.got.push(r.bytes);
      const total = Number(/\/(\d+)$/.exec(r.headers['content-range']!)![1]);
      const have = s.got.reduce((a, b) => a + b.length, 0);
      if (have < total) return json(202, { nextExpectedRanges: [`${have}-`] });
      return json(201, view(store(s.path, s.name, Buffer.concat(s.got))));
    },
  };
  return { http, items, calls };
}

test('OneDrive: folders made where missing, a small file sent in one request and read back with its QuickXorHash', async () => {
  const d = fakeOneDrive();
  const bytes = pdf('asha');
  const a = await fileIntoDrive('microsoft', d.http, {
    folder: ['Claims', 'C 104'],
    name: 'Asha: Rao?.pdf',
    bytes,
    mediaType: 'application/pdf',
  });
  assert.equal(a.how, 'sent');
  assert.equal(a.name, 'Asha- Rao-.pdf', 'a name OneDrive allows');
  assert.equal(a.folder, 'Claims/C 104');
  assert.equal(a.checked, 'name, size, QuickXorHash and folder');
  assert.deepEqual(
    [...d.items.values()].filter((i) => i.folder).map((i) => `${i.path}|${i.name}`),
    ['|Claims', 'Claims|C 104'],
  );
  // the same again: found there, nothing sent
  const again = await fileIntoDrive('microsoft', d.http, {
    folder: ['Claims', 'C 104'],
    name: 'Asha: Rao?.pdf',
    bytes,
    mediaType: 'application/pdf',
  });
  assert.equal(again.how, 'found');
  assert.equal(d.calls.filter((c) => c.method === 'PUT').length, 1);
  // a different file of the same name is kept beside it, under the name OneDrive gives it
  const other = await fileIntoDrive('microsoft', d.http, {
    folder: ['Claims', 'C 104'],
    name: 'Asha: Rao?.pdf',
    bytes: pdf('other'),
    mediaType: 'application/pdf',
  });
  assert.equal(other.name, 'Asha- Rao- 1.pdf');
  assert.equal(other.how, 'sent');
});

test('OneDrive: a large file goes in an upload session, in parts, without the token; personal OneDrive checks SHA-1', async () => {
  const d = fakeOneDrive({ personal: true });
  const bytes = new Uint8Array(randomBytes(2 * MICROSOFT_UPLOAD_PART + 12345));
  assert.ok(bytes.length > MICROSOFT_SIMPLE_UPLOAD_MAX);
  const a = await fileIntoDrive('microsoft', d.http, { folder: ['Scans'], name: 'big.pdf', bytes, mediaType: 'application/pdf' });
  assert.equal(a.size, bytes.length);
  assert.equal(a.checked, 'name, size, SHA-1 and folder');
  const parts = d.calls.filter((c) => !c.auth);
  assert.deepEqual(
    parts.map((c) => c.range),
    [
      `bytes 0-${MICROSOFT_UPLOAD_PART - 1}/${bytes.length}`,
      `bytes ${MICROSOFT_UPLOAD_PART}-${2 * MICROSOFT_UPLOAD_PART - 1}/${bytes.length}`,
      `bytes ${2 * MICROSOFT_UPLOAD_PART}-${bytes.length - 1}/${bytes.length}`,
    ],
  );
  assert.ok(parts.every((c) => new URL(c.url).hostname.endsWith('.sharepoint.com')));
  assert.equal(MICROSOFT_UPLOAD_PART % (320 * 1024), 0, 'parts are multiples of 320 KiB');
});

test('OneDrive: a file that reads back differently is reported', async () => {
  const d = fakeOneDrive({ corrupt: true });
  await assert.rejects(
    fileIntoDrive('microsoft', d.http, { folder: ['Claims'], name: 'x.pdf', bytes: pdf('x'), mediaType: 'application/pdf' }),
    (e: unknown) => e instanceof DriveFilingError && e.code === 'mismatch' && /checksum differs/.test(e.message),
  );
});

test('QuickXorHash matches the published example; OneDrive names', () => {
  assert.equal(quickXorHash(new Uint8Array()), 'AAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  // Microsoft's algorithm as the quickxorhash crate documents it for "hello world"
  assert.equal(quickXorHash(new TextEncoder().encode('hello world')), 'aCgDG9jwBhDc4Q1yawMZAAAAAAA=');
  // past one turn of the 160-bit block (worked with a separate implementation)
  assert.equal(quickXorHash(Uint8Array.from({ length: 1000 }, (_, i) => (i * 7 + 3) % 256)), 'dgD8j0n8sM0aPE5CUJ8tqmilX/E=');
  assert.equal(oneDriveName('  a/b\\c|d  '), 'a-b-c-d');
  assert.equal(oneDriveName('CON'), 'CON-');
  assert.equal(oneDriveName('con.txt'), 'con-.txt');
  assert.equal(oneDriveName('report.'), 'report');
  assert.equal(oneDriveName('~$draft.docx'), '~-draft.docx');
  assert.equal(oneDriveName('   '), 'file');
});
