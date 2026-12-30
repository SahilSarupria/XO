/**
 * G2g — filing a workflow's documents into a person's own drive: Google Drive and OneDrive, in folders XO makes there, each file
 * read back once it is sent.
 *
 * Least privilege: Google's `drive.file` reaches only the files and folders XO made, so XO files into folders it makes (a person
 * may move them anywhere in their drive afterwards; XO still reaches them). Microsoft's `Files.ReadWrite` reaches the person's own
 * OneDrive. Nothing here reads, moves, shares or deletes anything else.
 *
 * Once only: before sending a file, XO looks in the folder for one of the same name, size and checksum; if it is there (sent by an
 * earlier attempt whose answer was lost), it is taken as filed and nothing is sent again.
 *
 * Read back: after sending, XO asks the drive for the file it now holds and compares its name, size, checksum (Google's MD5;
 * Microsoft's QuickXorHash, or SHA-256 or SHA-1 where that is what the drive gives) and folder with what was sent. A file that does
 * not read back as sent is reported, never assumed filed.
 *
 * The HTTP is injected (`DriveFilingHttp`): the host gives authorised requests through the UW-9 credential broker over the pinned
 * egress transport, so the token never reaches this module and every request goes only to the provider's own hosts.
 */
import { createHash } from 'node:crypto';
import type { CloudDriveProvider } from './cloud-drives.js';

export interface DriveFilingResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  /** The answer read as JSON; undefined when it is empty or not JSON. */
  readonly body: unknown;
}

export interface DriveFilingRequest {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH';
  readonly url: string;
  /** Sent as JSON. */
  readonly json?: unknown;
  /** Sent as they are, with `contentType`. */
  readonly bytes?: Uint8Array;
  readonly contentType?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface DriveFilingHttp {
  /** An authorised request to the provider's API. A network failure throws. */
  send(req: DriveFilingRequest): Promise<DriveFilingResponse>;
  /** Microsoft's pre-authenticated upload address: a PUT WITHOUT the token, to Microsoft storage hosts only. */
  sendUnauthorised(req: {
    readonly url: string;
    readonly bytes: Uint8Array;
    readonly headers: Readonly<Record<string, string>>;
  }): Promise<DriveFilingResponse>;
}

export interface FileToDrive {
  /** The folders it goes in, from the top of the drive: each one XO finds (among those it made) or makes. */
  readonly folder: readonly string[];
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly mediaType: string;
}

export interface FiledInDrive {
  readonly id: string;
  /** The name it has in the drive (OneDrive renames a file that would replace another of the same name). */
  readonly name: string;
  readonly size: number;
  /** The folder it is in, as made. */
  readonly folder: string;
  /** Where a person opens it, when the drive says. */
  readonly link?: string;
  /** `sent` now, or `found` already there from an earlier attempt (the same name, size and checksum), so nothing was sent. */
  readonly how: 'sent' | 'found';
  /** What reading it back compared: "name, size, MD5 and folder". */
  readonly checked: string;
}

export type DriveFilingErrorCode =
  /** The drive refused it (no space, a name it does not allow…): nothing was filed. */
  | 'refused'
  /** The drive refused the connection's sign-in: reconnect it. Nothing was filed. */
  | 'credential'
  /** The drive could not be reached, or answered with a fault. */
  | 'unavailable'
  /** It was sent, but reading it back did not show what was sent. */
  | 'mismatch';

export class DriveFilingError extends Error {
  constructor(
    readonly code: DriveFilingErrorCode,
    message: string,
    /** Whether the file may be in the drive anyway (a send whose answer was lost, or one that read back wrong). */
    readonly maybeFiled: boolean,
  ) {
    super(message);
    this.name = 'DriveFilingError';
  }
}

/** Google's multipart and simple uploads stop at 5 MB; a resumable upload takes any size, in one request here. */
const GOOGLE_API = 'https://www.googleapis.com/drive/v3';
const GOOGLE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const GOOGLE_FOLDER = 'application/vnd.google-apps.folder';
const GRAPH = 'https://graph.microsoft.com/v1.0';
/** Microsoft: one request up to 4 MiB; above that an upload session, in parts that are multiples of 320 KiB. */
export const MICROSOFT_SIMPLE_UPLOAD_MAX = 4 * 1024 * 1024;
export const MICROSOFT_UPLOAD_PART = 32 * 320 * 1024;
const MAX_FOLDER_DEPTH = 8;

/** Files a document into the drive behind `http`. Throws `DriveFilingError`. */
export async function fileIntoDrive(provider: CloudDriveProvider, http: DriveFilingHttp, f: FileToDrive): Promise<FiledInDrive> {
  const folder = f.folder.map((p) => p.trim()).filter((p) => p !== '');
  if (folder.length > MAX_FOLDER_DEPTH) throw new DriveFilingError('refused', `a folder is at most ${MAX_FOLDER_DEPTH} levels deep`, false);
  if (f.name.trim() === '') throw new DriveFilingError('refused', 'a file needs a name', false);
  return provider === 'google' ? fileIntoGoogle(http, { ...f, folder }) : fileIntoMicrosoft(http, { ...f, folder });
}

// ------------------------------------------------------------------------------------------------------------------------------
// Google Drive

const googleQuoted = (s: string): string => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const GOOGLE_ID = /^[A-Za-z0-9_-]{1,200}$/;

async function fileIntoGoogle(http: DriveFilingHttp, f: FileToDrive): Promise<FiledInDrive> {
  const name = f.name.trim().slice(0, 255);
  const md5 = createHash('md5').update(f.bytes).digest('hex');
  let parent = 'root';
  for (const part of f.folder.map((p) => p.slice(0, 255))) {
    const found = await googleList(
      http,
      `name = '${googleQuoted(part)}' and mimeType = '${GOOGLE_FOLDER}' and '${parent}' in parents and trashed = false`,
      'files(id,name)',
    );
    const existing = found.find((x) => typeof x['id'] === 'string' && GOOGLE_ID.test(x['id']));
    if (existing !== undefined) {
      parent = existing['id'] as string;
      continue;
    }
    const made = await http.send({
      method: 'POST',
      url: `${GOOGLE_API}/files?supportsAllDrives=true&fields=id`,
      json: { name: part, mimeType: GOOGLE_FOLDER, parents: [parent] },
    });
    if (made.status !== 200) throw googleFailure(made, `making the folder “${part}”`, false);
    const id = obj(made.body)['id'];
    if (typeof id !== 'string' || !GOOGLE_ID.test(id))
      throw new DriveFilingError('unavailable', `Google made the folder “${part}” but gave no id`, false);
    parent = id;
  }
  const folderPath = f.folder.join('/');
  const fields = 'id,name,size,md5Checksum,parents,trashed,webViewLink';
  // sent by an earlier attempt whose answer was lost: the same name, size and checksum in this folder
  const same = (
    await googleList(http, `name = '${googleQuoted(name)}' and '${parent}' in parents and trashed = false`, `files(${fields})`)
  ).find((x) => Number(x['size']) === f.bytes.length && x['md5Checksum'] === md5 && typeof x['id'] === 'string');
  if (same !== undefined) return googleFiled(same, folderPath, 'found');

  const session = await http.send({
    method: 'POST',
    url: `${GOOGLE_UPLOAD}/files?uploadType=resumable&supportsAllDrives=true&fields=${encodeURIComponent(fields)}`,
    json: { name, parents: [parent] },
    headers: { 'x-upload-content-type': f.mediaType, 'x-upload-content-length': String(f.bytes.length) },
  });
  if (session.status !== 200) throw googleFailure(session, `starting to send ${name}`, false);
  const location = header(session.headers, 'location');
  if (location === undefined || !location.startsWith(`${GOOGLE_UPLOAD}/files?`))
    throw new DriveFilingError('unavailable', `Google gave no address to send ${name} to`, false);
  let sent: DriveFilingResponse;
  try {
    sent = await http.send({ method: 'PUT', url: location, bytes: f.bytes, contentType: f.mediaType });
  } catch (e) {
    throw new DriveFilingError('unavailable', `sending ${name}: ${message(e)}`, true);
  }
  if (sent.status !== 200 && sent.status !== 201) throw googleFailure(sent, `sending ${name}`, true);
  const id = obj(sent.body)['id'];
  if (typeof id !== 'string' || !GOOGLE_ID.test(id))
    throw new DriveFilingError('mismatch', `Google took ${name} but did not say which file it made`, true);

  // read it back: what the drive holds now, not what the upload's answer said
  const back = await http.send({
    method: 'GET',
    url: `${GOOGLE_API}/files/${id}?supportsAllDrives=true&fields=${encodeURIComponent(fields)}`,
  });
  if (back.status === 404) throw new DriveFilingError('mismatch', `${name} was sent, but reading it back found no such file`, true);
  if (back.status !== 200) throw googleFailure(back, `reading ${name} back`, true);
  const b = obj(back.body);
  const wrong: string[] = [];
  if (b['trashed'] === true) wrong.push('it is in the bin');
  if (b['name'] !== name) wrong.push(`its name is “${String(b['name']).slice(0, 80)}”`);
  if (Number(b['size']) !== f.bytes.length) wrong.push(`it is ${String(b['size'])} bytes, not ${f.bytes.length}`);
  if (b['md5Checksum'] !== md5) wrong.push('its MD5 differs from what was sent');
  if (!Array.isArray(b['parents']) || !b['parents'].includes(parent)) wrong.push('it is not in the folder it was sent to');
  if (wrong.length > 0) throw new DriveFilingError('mismatch', `${name} was sent, but reading it back: ${wrong.join('; ')}`, true);
  return googleFiled(b, folderPath, 'sent');
}

async function googleList(http: DriveFilingHttp, q: string, fields: string): Promise<Record<string, unknown>[]> {
  const r = await http.send({
    method: 'GET',
    url:
      `${GOOGLE_API}/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(fields)}&pageSize=20&spaces=drive` +
      '&supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=allDrives',
  });
  if (r.status !== 200) throw googleFailure(r, 'looking in the drive', false);
  const files = obj(r.body)['files'];
  return Array.isArray(files) ? files.map(obj) : [];
}

function googleFiled(b: Record<string, unknown>, folder: string, how: 'sent' | 'found'): FiledInDrive {
  const link = b['webViewLink'];
  return {
    id: String(b['id']),
    name: String(b['name']),
    size: Number(b['size']),
    folder,
    ...(typeof link === 'string' && link.startsWith('https://') ? { link } : {}),
    how,
    checked: 'name, size, MD5 and folder',
  };
}

/** Google's error reasons that mean "no" for this file, not a broken sign-in. */
const GOOGLE_REFUSALS = new Set([
  'storageQuotaExceeded',
  'teamDriveFileLimitExceeded',
  'fileNameTooLong',
  'invalid',
  'badRequest',
  'cannotAddParent',
  'notFound',
  'insufficientFilePermissions',
]);
const GOOGLE_BUSY = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'backendError']);

function googleFailure(r: DriveFilingResponse, what: string, maybeFiled: boolean): DriveFilingError {
  const err = obj(obj(r.body)['error']);
  const reasons = Array.isArray(err['errors']) ? err['errors'].map((e) => String(obj(e)['reason'] ?? '')) : [];
  const said = typeof err['message'] === 'string' ? `: ${err['message'].slice(0, 200)}` : '';
  if (r.status >= 500 || r.status === 429 || reasons.some((x) => GOOGLE_BUSY.has(x)))
    return new DriveFilingError('unavailable', `${what}: Google answered ${r.status}${said}`, maybeFiled);
  if (r.status === 401 || (r.status === 403 && !reasons.some((x) => GOOGLE_REFUSALS.has(x))))
    return new DriveFilingError('credential', `${what}: Google refused the connection's sign-in (${r.status}); reconnect it`, false);
  return new DriveFilingError('refused', `${what}: Google refused it (${r.status})${said}`, false);
}

// ------------------------------------------------------------------------------------------------------------------------------
// OneDrive (Microsoft Graph)

/** OneDrive's rules for a name: none of `" * : < > ? / \ |`, no leading or trailing space, no trailing dot, not a reserved name. */
export function oneDriveName(raw: string): string {
  const s = raw
    .replace(/["*:<>?/\\|\u0000-\u001f]/g, '-')
    .replace(/_vti_/gi, 'vti_')
    .replace(/^~\$/, '~-')
    .trim()
    .replace(/[.\s]+$/, '')
    .slice(0, 250)
    .trim();
  if (s === '') return 'file';
  // CON, PRN, AUX, NUL, COM0–9 and LPT0–9 (with or without an extension), desktop.ini and .lock are names OneDrive keeps
  return s.replace(/^(con|prn|aux|nul|com\d|lpt\d|desktop)(?=\.|$)/i, '$1-').replace(/^\.lock$/i, '-.lock');
}

const GRAPH_ID = /^[A-Za-z0-9!._-]{1,200}$/;
const SELECT = '$select=id,name,size,file,folder,parentReference,webUrl';

async function fileIntoMicrosoft(http: DriveFilingHttp, f: FileToDrive): Promise<FiledInDrive> {
  const parts = f.folder.map(oneDriveName);
  const name = oneDriveName(f.name);
  // each folder of the path, made where it is missing (a file of that name in the way is refused)
  for (let k = 0; k < parts.length; k++) {
    const here = parts
      .slice(0, k + 1)
      .map(encodeURIComponent)
      .join('/');
    const got = await http.send({ method: 'GET', url: `${GRAPH}/me/drive/root:/${here}?${SELECT}` });
    if (got.status === 200) {
      if (obj(got.body)['folder'] === undefined)
        throw new DriveFilingError('refused', `“${parts.slice(0, k + 1).join('/')}” is a file, not a folder`, false);
      continue;
    }
    if (got.status !== 404) throw microsoftFailure(got, `looking for the folder “${parts[k]}”`, false);
    const parent =
      k === 0
        ? `${GRAPH}/me/drive/root/children`
        : `${GRAPH}/me/drive/root:/${parts.slice(0, k).map(encodeURIComponent).join('/')}:/children`;
    const made = await http.send({
      method: 'POST',
      url: parent,
      json: { name: parts[k], folder: {}, '@microsoft.graph.conflictBehavior': 'fail' },
    });
    // 409: made meanwhile (by another filing): it is there now
    if (made.status !== 201 && made.status !== 200 && made.status !== 409)
      throw microsoftFailure(made, `making the folder “${parts[k]}”`, false);
  }
  const folderPath = parts.join('/');
  const itemPath = [...parts, name].map(encodeURIComponent).join('/');
  const hashes = { quickXor: quickXorHash(f.bytes), sha256: hex('sha256', f.bytes), sha1: hex('sha1', f.bytes) };

  // sent by an earlier attempt whose answer was lost: the same name, size and checksum at this path
  const there = await http.send({ method: 'GET', url: `${GRAPH}/me/drive/root:/${itemPath}?${SELECT}` });
  if (there.status === 200) {
    const t = obj(there.body);
    if (Number(t['size']) === f.bytes.length && hashMatches(t, hashes) !== false) return microsoftFiled(t, folderPath, 'found');
  } else if (there.status !== 404) throw microsoftFailure(there, `looking for ${name}`, false);

  let sent: DriveFilingResponse;
  if (f.bytes.length <= MICROSOFT_SIMPLE_UPLOAD_MAX) {
    try {
      sent = await http.send({
        method: 'PUT',
        url: `${GRAPH}/me/drive/root:/${itemPath}:/content?@microsoft.graph.conflictBehavior=rename`,
        bytes: f.bytes,
        contentType: f.mediaType,
      });
    } catch (e) {
      throw new DriveFilingError('unavailable', `sending ${name}: ${message(e)}`, true);
    }
    if (sent.status !== 200 && sent.status !== 201) throw microsoftFailure(sent, `sending ${name}`, true);
  } else sent = await microsoftSession(http, itemPath, name, f.bytes);
  const id = obj(sent.body)['id'];
  if (typeof id !== 'string' || !GRAPH_ID.test(id))
    throw new DriveFilingError('mismatch', `OneDrive took ${name} but did not say which file it made`, true);
  const given = String(obj(sent.body)['name'] ?? name);

  const back = await http.send({ method: 'GET', url: `${GRAPH}/me/drive/items/${encodeURIComponent(id)}?${SELECT}` });
  if (back.status === 404) throw new DriveFilingError('mismatch', `${name} was sent, but reading it back found no such file`, true);
  if (back.status !== 200) throw microsoftFailure(back, `reading ${name} back`, true);
  const b = obj(back.body);
  const wrong: string[] = [];
  if (b['name'] !== given) wrong.push(`its name is “${String(b['name']).slice(0, 80)}”`);
  if (Number(b['size']) !== f.bytes.length) wrong.push(`it is ${String(b['size'])} bytes, not ${f.bytes.length}`);
  if (hashMatches(b, hashes) === false) wrong.push('its checksum differs from what was sent');
  const at = String(obj(b['parentReference'])['path'] ?? '');
  if (!sameFolder(at, folderPath)) wrong.push('it is not in the folder it was sent to');
  if (wrong.length > 0) throw new DriveFilingError('mismatch', `${name} was sent, but reading it back: ${wrong.join('; ')}`, true);
  return microsoftFiled(b, folderPath, 'sent');
}

async function microsoftSession(http: DriveFilingHttp, itemPath: string, name: string, bytes: Uint8Array): Promise<DriveFilingResponse> {
  const s = await http.send({
    method: 'POST',
    url: `${GRAPH}/me/drive/root:/${itemPath}:/createUploadSession`,
    json: { item: { '@microsoft.graph.conflictBehavior': 'rename' } },
  });
  if (s.status !== 200) throw microsoftFailure(s, `starting to send ${name}`, false);
  const url = obj(s.body)['uploadUrl'];
  if (typeof url !== 'string' || !url.startsWith('https://'))
    throw new DriveFilingError('unavailable', `OneDrive gave no address to send ${name} to`, false);
  let last: DriveFilingResponse | undefined;
  for (let from = 0; from < bytes.length; from += MICROSOFT_UPLOAD_PART) {
    const to = Math.min(bytes.length, from + MICROSOFT_UPLOAD_PART);
    try {
      last = await http.sendUnauthorised({
        url,
        bytes: bytes.subarray(from, to),
        headers: { 'content-range': `bytes ${from}-${to - 1}/${bytes.length}` },
      });
    } catch (e) {
      throw new DriveFilingError('unavailable', `sending ${name}: ${message(e)}`, from > 0);
    }
    const done = to === bytes.length;
    if (!done && last.status !== 202) throw microsoftFailure(last, `sending ${name}`, from > 0);
    if (done && last.status !== 200 && last.status !== 201) throw microsoftFailure(last, `sending ${name}`, true);
  }
  return last!;
}

function hashMatches(item: Record<string, unknown>, h: { quickXor: string; sha256: string; sha1: string }): boolean | undefined {
  const given = obj(obj(item['file'])['hashes']);
  if (typeof given['quickXorHash'] === 'string') return given['quickXorHash'] === h.quickXor;
  if (typeof given['sha256Hash'] === 'string') return given['sha256Hash'].toLowerCase() === h.sha256;
  if (typeof given['sha1Hash'] === 'string') return given['sha1Hash'].toLowerCase() === h.sha1;
  return undefined;
}

function microsoftFiled(b: Record<string, unknown>, folder: string, how: 'sent' | 'found'): FiledInDrive {
  const given = obj(obj(b['file'])['hashes']);
  const sum =
    typeof given['quickXorHash'] === 'string'
      ? 'QuickXorHash'
      : typeof given['sha256Hash'] === 'string'
        ? 'SHA-256'
        : typeof given['sha1Hash'] === 'string'
          ? 'SHA-1'
          : undefined;
  const link = b['webUrl'];
  return {
    id: String(b['id']),
    name: String(b['name']),
    size: Number(b['size']),
    folder,
    ...(typeof link === 'string' && link.startsWith('https://') ? { link } : {}),
    how,
    checked: sum !== undefined ? `name, size, ${sum} and folder` : 'name, size and folder (OneDrive gave no checksum)',
  };
}

/** `/drive/root:/Claims/C 104` is the folder `Claims/C 104`; OneDrive compares names without regard to case. */
function sameFolder(parentPath: string, folder: string): boolean {
  const i = parentPath.indexOf('root:');
  if (i < 0) return false;
  const raw = parentPath.slice(i + 'root:'.length);
  const plain = (s: string) => s.replace(/^\/+|\/+$/g, '').toLowerCase();
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // a "%" that is part of a name, not an escape
  }
  return plain(decoded) === folder.toLowerCase() || plain(raw) === folder.toLowerCase();
}

const MICROSOFT_BUSY = new Set(['serviceNotAvailable', 'activityLimitReached', 'generalException', 'locked', 'resourceLocked']);

function microsoftFailure(r: DriveFilingResponse, what: string, maybeFiled: boolean): DriveFilingError {
  const err = obj(obj(r.body)['error']);
  const code = typeof err['code'] === 'string' ? err['code'] : '';
  const said = typeof err['message'] === 'string' ? `: ${err['message'].slice(0, 200)}` : '';
  if (r.status >= 500 && r.status !== 507)
    return new DriveFilingError('unavailable', `${what}: OneDrive answered ${r.status}${said}`, maybeFiled);
  if (r.status === 429 || r.status === 423 || MICROSOFT_BUSY.has(code))
    return new DriveFilingError('unavailable', `${what}: OneDrive is busy (${r.status})${said}`, maybeFiled);
  if (r.status === 401 || (r.status === 403 && code !== 'quotaLimitReached'))
    return new DriveFilingError('credential', `${what}: OneDrive refused the connection's sign-in (${r.status}); reconnect it`, false);
  return new DriveFilingError('refused', `${what}: OneDrive refused it (${r.status})${said}`, false);
}

// ------------------------------------------------------------------------------------------------------------------------------

/**
 * Microsoft's QuickXorHash (OneDrive for work or school gives only this one): every byte is XORed into a 160-bit block at a place
 * that moves 11 bits each byte, wrapping around; the length (64 bits, little-endian) is XORed into its last 8 bytes; base64.
 */
export function quickXorHash(bytes: Uint8Array): string {
  const block = new Uint8Array(20);
  let shift = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    const at = shift >> 3;
    const bit = shift & 7;
    block[at]! ^= (b << bit) & 0xff;
    if (bit > 0) block[(at + 1) % 20]! ^= b >> (8 - bit);
    shift = (shift + 11) % 160;
  }
  let length = BigInt(bytes.length);
  for (let i = 0; i < 8; i++) {
    block[12 + i]! ^= Number(length & 0xffn);
    length >>= 8n;
  }
  return Buffer.from(block).toString('base64');
}

const hex = (alg: 'sha256' | 'sha1', b: Uint8Array) => createHash(alg).update(b).digest('hex');
const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const header = (h: Readonly<Record<string, string>>, name: string): string | undefined =>
  Object.entries(h).find(([k]) => k.toLowerCase() === name)?.[1];
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 200);
