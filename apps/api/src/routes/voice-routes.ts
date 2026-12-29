/**
 * ADR 0180, 0181 — what people said in their own words.
 *
 *   POST /workspaces/:ws/voices                 a pile out of a text or a document (author)
 *   GET  /workspaces/:ws/voices                 those that are kept (read)
 *   GET  /workspaces/:ws/voices/:id             one, with its groups and a dot for each person (read)
 *   GET  /workspaces/:ws/voices/:id/said        the words behind a number: of a group, a way of meaning it, a month (read)
 *   GET  /workspaces/:ws/voices/:id/file        everything said as a spreadsheet, with what it is about (read)
 *   POST /workspaces/:ws/voices/:id/ask         a question, answered from what was counted (read)
 *   POST /workspaces/:ws/voices/:id/add         more of the same, sorted into the groups that are there (author)
 *   POST /workspaces/:ws/voices/:id/sort        what a person puts right in the groups, or did about one (author)
 *   POST /workspaces/:ws/voices/:id/keep        it is kept, or not after all (author)
 *   POST /workspaces/:ws/voices/:id/name        what it is called (author)
 *   POST /workspaces/:ws/voices/:id/end         it does not go on any more, or does again (author)
 *   POST /workspaces/:ws/voices/:id/mark        somebody was read, or answered (author)
 *   POST /workspaces/:ws/voices/:id/letter      a letter to one of them, or to all: you said, we did (author)
 *   DELETE /workspaces/:ws/voices/:id           (author)
 */
import { ErrorCode, XoError } from '@xo/errors';
import { csv } from '@xo/list-work';
import type { Tone } from '@xo/voices';
import { voicesAnswer } from '../ask/voices.js';
import type { AuditEventType } from '../audit/audit-entry.js';
import { recordAudit } from '../audit/record.js';
import { showDraft } from '../drafts/service.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { fromSource, fromText } from '../voices/bring.js';
import { dropPileList, rowsOfPile } from '../voices/list.js';
import { addTo, answeredBy, answerTo, askPile, endPile, keepPile, listPiles, namePile, refuse, saidIn, seenBy, sortPile, startPile, toldThem, type Sorting } from '../voices/service.js'; // prettier-ignore
import { dropPile, getPile, type KeptPile } from '../voices/store.js';
import { pileShown, todayOf } from '../voices/view.js';
import type { Where } from '../ways/service.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { readBody } from './precedent-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
type Body = Readonly<Record<string, unknown>>;
const only = (b: Body, fields: readonly string[]) => {
  const extra = Object.keys(b).filter((k) => !fields.includes(k));
  if (extra.length > 0) bad(`unknown field(s): ${extra.join(', ')}`);
};
const words = (v: unknown, what: string, max: number): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.trim() : bad(`"${what}" is up to ${max} characters`);
const zone = (v: unknown): string => {
  if (v === undefined) return 'UTC';
  try {
    new Intl.DateTimeFormat('en', { timeZone: v as string });
    return v as string;
  } catch {
    return bad('"timezone" is a time zone, like Europe/London');
  }
};
const flag = (v: unknown, what: string): boolean =>
  v === undefined ? true : typeof v === 'boolean' ? v : bad(`"${what}" is true or false`);
const TONES: readonly Tone[] = ['good', 'bad', 'wish', 'ask', 'plain'];
const toneOf = (v: unknown): Tone => (TONES.includes(v as Tone) ? (v as Tone) : bad(`"tone" is one of ${TONES.join(', ')}`));
const day = (v: unknown): string => typeof v === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : bad('"day" is a day, like 2027-03-01'); // prettier-ignore
const quiet = { 'cache-control': 'no-store' };
const TEXT = 300_000;

export function registerVoiceRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string) => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    const c: Where = { workspace, dataConfig, env };
    return { c, by: callerIdentityId(req) };
  };
  const base = '/workspaces/:workspaceId/voices';
  const idOf = (req: ApiRequest) => req.params['pileId'] ?? '';
  const audit = (req: ApiRequest, c: Where, event: AuditEventType, id: string, detail: Record<string, string | number | boolean>) =>
    recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'voices', id }, detail });
  const shown = (r: KeptPile, status = 200, more: Body = {}) => json(status, { pile: pileShown(r), ...more }, quiet);
  const brought = async (c: Where, b: Body, today: string) => {
    if ((b['text'] === undefined) === (b['documentId'] === undefined)) return bad('give "text" or "documentId"');
    if (b['documentId'] !== undefined) {
      const f = await fromSource(c, words(b['documentId'], 'documentId', 80), today);
      return f ?? refuse('XO found nothing in that document that people wrote in their own words.', 'no_words');
    }
    const p = fromText(words(b['text'], 'text', TEXT), today);
    return p === undefined
      ? refuse('XO found no words of several people in that. Put each on a line of its own.', 'no_words')
      : { name: 'What people say', voices: p.voices, sure: p.sure, from: {} };
  };

  router.post(base, async (req) => {
    const { c, by } = await may(req, 'author', 'read what people said');
    const b = await readBody(req);
    only(b, ['text', 'documentId', 'name', 'timezone']);
    const timezone = zone(b['timezone']);
    const f = await brought(c, b, todayOf({ timezone }));
    const file = 'file' in f && typeof f.file === 'string' ? { file: f.file } : {};
    const r = await startPile(c, by, { name: b['name'] === undefined ? f.name : words(b['name'], 'name', 80), voices: f.voices, from: f.from, timezone, ...file }); // prettier-ignore
    await audit(req, c, 'voices.read', r.pileId, { people: r.voices.length, groups: r.book.groups.length, how: b['documentId'] !== undefined ? 'file' : 'given', byModel: 0 }); // prettier-ignore
    return shown(r, 201);
  });
  router.get(base, async (req) => {
    const { c } = await may(req, 'read');
    return json(200, { piles: await listPiles(c) }, quiet);
  });
  router.get(`${base}/:pileId`, async (req) => {
    const { c } = await may(req, 'read');
    return shown(await getPile(c, idOf(req)));
  });
  router.get(`${base}/:pileId/said`, async (req) => {
    const { c } = await may(req, 'read');
    const r = await getPile(c, idOf(req));
    const q = (k: string): string | undefined => { const v = req.query.get(k); return v === null || v === '' ? undefined : v; }; // prettier-ignore
    const [month, skip, ids] = [q('month'), Number(q('skip') ?? 0), q('ids')];
    if (month !== undefined && !/^20\d{2}-\d{2}$/.test(month)) return bad('"month" is like 2027-03');
    if (!Number.isInteger(skip) || skip < 0) return bad('"skip" is a whole number');
    const tone = q('tone');
    const x = saidIn(r, { group: q('group'), tone: tone === undefined ? undefined : toneOf(tone), month, word: q('word')?.slice(0, 80), ids: ids?.split(',').slice(0, 200) }, skip); // prettier-ignore
    return json(200, x, quiet);
  });
  router.get(`${base}/:pileId/file`, async (req) => {
    const { c } = await may(req, 'read');
    const r = await getPile(c, idOf(req));
    const t = rowsOfPile(r);
    const name = r.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').replace(/[^\x20-\x7e]/g, '').slice(0, 60) || 'What-people-say'; // prettier-ignore
    return {
      status: 200,
      headers: { ...quiet, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}.csv"` },
      body: Buffer.from(csv(t.head, t.rows), 'utf8'),
    };
  });
  router.post(`${base}/:pileId/ask`, async (req) => {
    const { c } = await may(req, 'read');
    const b = await readBody(req);
    only(b, ['text']);
    const r = await getPile(c, idOf(req));
    const a = askPile(r, words(b['text'], 'text', 300));
    await audit(req, c, 'voices.asked', r.pileId, { found: a.kind !== 'none', groups: a.groups.length, said: a.said.length });
    return json(200, { answer: await voicesAnswer(r, { asked: a }) }, quiet);
  });
  router.post(`${base}/:pileId/add`, async (req) => {
    const { c, by } = await may(req, 'author', 'add to what people said');
    const b = await readBody(req);
    only(b, ['text', 'documentId']);
    const r = await getPile(c, idOf(req));
    const f = await brought(c, b, todayOf(r));
    const x = await addTo(c, by, r.pileId, { voices: f.voices, ...(Object.keys(f.from).length > 0 ? { from: f.from } : {}), ...('file' in f && typeof f.file === 'string' ? { file: f.file } : {}) }); // prettier-ignore
    await audit(req, c, 'voices.added', r.pileId, { people: x.added, how: b['documentId'] !== undefined ? 'file' : 'given' });
    return shown(x.pile, 200, { added: x.added });
  });
  const sorting = (b: Body): Sorting => {
    const group = (k = 'group'): string => words(b[k], k, 60);
    switch (b['do']) {
      case 'name':
        only(b, ['do', 'group', 'name']);
        return { do: 'name', group: group(), name: words(b['name'], 'name', 40) };
      case 'join':
        only(b, ['do', 'group', 'with']);
        return { do: 'join', group: group(), with: group('with') };
      case 'add':
        only(b, ['do', 'name', 'words']);
        return { do: 'add', name: words(b['name'], 'name', 40), ...(b['words'] !== undefined ? { words: listOf(b['words']) } : {}) };
      case 'teach':
        only(b, ['do', 'group', 'words']);
        return { do: 'teach', group: group(), words: listOf(b['words']) };
      case 'drop':
        only(b, ['do', 'group']);
        return { do: 'drop', group: group() };
      case 'put':
        only(b, ['do', 'said', 'group', 'tone']);
        return { do: 'put', said: words(b['said'], 'said', 40), group: b['group'] === null ? null : group(), ...(b['tone'] !== undefined ? { tone: toneOf(b['tone']) } : {}) }; // prettier-ignore
      case 'did':
        only(b, ['do', 'group', 'day', 'note']);
        return {
          do: 'did',
          group: group(),
          day: day(b['day']),
          ...(b['note'] !== undefined ? { note: words(b['note'], 'note', 200) } : {}),
        };
      case 'undid':
        only(b, ['do', 'group', 'day']);
        return { do: 'undid', group: group(), day: day(b['day']) };
      default:
        return bad('"do" is name, join, add, teach, drop, put, did or undid');
    }
  };
  const listOf = (v: unknown): string[] => Array.isArray(v) && v.length > 0 && v.length <= 12 ? v.map((x) => words(x, 'words', 40)) : bad('"words" is a list of up to 12'); // prettier-ignore
  const act = (
    path: string,
    action: string,
    fields: readonly string[] | undefined,
    event: AuditEventType,
    f: (c: Where, by: string, id: string, b: Body) => Promise<KeptPile>,
    detail: (b: Body) => Record<string, string | number | boolean> = () => ({}),
  ) =>
    router.post(`${base}/:pileId/${path}`, async (req) => {
      const { c, by } = await may(req, 'author', action);
      const b = await readBody(req);
      if (fields !== undefined) only(b, fields);
      const r = await f(c, by, idOf(req), b);
      await audit(req, c, event, r.pileId, { how: path, ...detail(b) });
      return shown(r);
    });
  act('sort', 'put right how words were sorted', undefined, 'voices.sorted', (c, _by, id, b) => sortPile(c, id, sorting(b)), (b) => ({ how: String(b['do']) })); // prettier-ignore
  act('keep', 'keep what people said', ['on'], 'voices.kept', (c, by, id, b) => keepPile(c, id, by, flag(b['on'], 'on')), (b) => ({ on: b['on'] !== false })); // prettier-ignore
  act('name', 'name a pile of words', ['name'], 'voices.sorted', (c, _by, id, b) => namePile(c, id, words(b['name'], 'name', 80)));
  act('end', 'say that a pile of words does not go on', ['on'], 'voices.ended', (c, by, id, b) => endPile(c, id, by, flag(b['on'], 'on')), (b) => ({ on: b['on'] !== false })); // prettier-ignore
  act('mark', 'say that somebody was read or answered', ['voice', 'as', 'on'], 'voices.answered', (c, by, id, b) => {
    if (b['as'] !== 'seen' && b['as'] !== 'answered') return bad('"as" is seen or answered');
    return (b['as'] === 'seen' ? seenBy : answeredBy)(c, id, words(b['voice'], 'voice', 20), by, flag(b['on'], 'on'));
  }, (b) => ({ how: String(b['as']), on: b['on'] !== false })); // prettier-ignore
  router.post(`${base}/:pileId/letter`, async (req) => {
    const { c, by } = await may(req, 'author', 'write to those who said something');
    const b = await readBody(req);
    only(b, ['said']);
    const r = await getPile(c, idOf(req));
    const d = b['said'] === undefined ? await toldThem(c, by, r) : await answerTo(c, by, r, words(b['said'], 'said', 40));
    await audit(req, c, 'voices.answered', r.pileId, { how: b['said'] === undefined ? 'all' : 'one' });
    return json(201, { draft: await showDraft(c, d, by) }, quiet);
  });
  router.delete(`${base}/:pileId`, async (req) => {
    const { c } = await may(req, 'author', 'take a pile of words away');
    await dropPileList(c, await dropPile(c, idOf(req)));
    await audit(req, c, 'voices.removed', idOf(req), {});
    return json(200, { removed: true }, quiet);
  });
}
