/**
 * ADR 0121 — what the team knows, and how work is done here.
 *
 *   GET  /workspaces/:ws/team-memory                       the lines, the suggestions that wait, the ways of doing things
 *   POST /workspaces/:ws/team-memory                       { from?, label?, lines?: [{ text, topic? }], howTos?: [{ title, when, body }], anyway? }
 *   POST /workspaces/:ws/team-memory/lines/:id             { text? }          in other words, or said again to hold
 *   POST /workspaces/:ws/team-memory/lines/:id/accept      { text?, instead? } takes a suggestion in, and what it replaces goes
 *   POST /workspaces/:ws/team-memory/lines/:id/drop
 *   GET  /workspaces/:ws/team-memory/how-to/:id            one, whole, with the versions before it
 *   POST /workspaces/:ws/team-memory/how-to/:id/end
 *   GET  /workspaces/:ws/team-memory/file                  all of it as text any assistant reads
 *   GET  /workspaces/:ws/team-memory/doubts                lines to look at again, and why (ADR 0126)
 *   GET  /workspaces/:ws/team-memory/mine                  what the caller left out of a download, and the copies they took (ADR 0125)
 *   POST /workspaces/:ws/team-memory/mine                  { salt, left: [mark], from, newest? } or { again: true }
 *   POST /workspaces/:ws/team-memory/copy                  { for: claude | chatgpt | other }   folders an assistant takes in
 *
 * What a browser reads out of a download (ADR 0122) arrives at the POST above, after the person chose it line by line; the download and
 * the chats in it never do.
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import { text } from '../duties/terms.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import {
  acceptFact,
  addFacts,
  dropFact,
  endHowTo,
  FROM,
  keepHowTo,
  listFacts,
  listHowTos,
  listSuggested,
  sayFact,
  TEAM_MEMORY_LIMITS as MAX,
  type Fact,
  type From,
  type HowTo,
  type Where,
} from '../team-memory/service.js';
import { BACK_LIMITS, copiesOf, FOR, offerAgain, personOf, takeCopy, wentThrough, type For } from '../team-memory/back-and-forth.js';
import { doubtsOf, PRESSING, type Doubt } from '../team-memory/doubt.js';
import { asOneFile, markOfHowTo } from '../team-memory/file.js';
import { differsFrom, holdsSecret } from '../team-memory/lines.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { calledBy, readBody } from './precedent-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const noSecret = (s: string): string =>
  holdsSecret(s)
    ? bad(
        'this looks like a password or a key: the team’s memory is read by everybody here and by their assistants, so XO keeps none in it',
      )
    : s;
const plain = (v: unknown): string => text(v, 'text', MAX.text).replace(/\s+/g, ' ');
const line = (v: unknown): string => noSecret(plain(v));
const isNew = (x: { readonly state: string }): boolean => x.state === 'added' || x.state === 'changed';
const list = (v: unknown, name: string): Record<string, unknown>[] =>
  v === undefined
    ? []
    : Array.isArray(v) && v.length <= MAX.atOnce && v.every((x) => typeof x === 'object' && x !== null && !Array.isArray(x))
      ? (v as Record<string, unknown>[])
      : bad(`"${name}" is a list of up to ${MAX.atOnce}`);

export function registerTeamMemoryRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  const base = '/workspaces/:workspaceId/team-memory';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Where> => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace, dataConfig };
  };
  const shown = async (req: ApiRequest, c: Where) => {
    const called = calledBy({ ...c, env: {} }, callerIdentityId(req));
    const factView = (f: Fact) => ({
      factId: f.factId,
      text: f.text,
      topic: f.topic ?? null,
      from: f.from.kind,
      label: f.from.label ?? null,
      by: called(f.by),
      suggestedBy: f.suggestedBy !== undefined ? called(f.suggestedBy) : null,
      at: f.at,
      holds: f.holds ?? null,
      was: (f.was ?? []).map((w) => ({ text: w.text, at: w.at, by: called(w.by) })),
    });
    const [facts, waiting, howTos] = [await listFacts(c), await listSuggested(c), await listHowTos(c)];
    return {
      lines: facts.map(factView).sort((a, b) => (a.topic ?? '').localeCompare(b.topic ?? '') || b.at.localeCompare(a.at)),
      waiting: waiting
        .map((f) => {
          // the line here that says otherwise, so whoever accepts it sees both
          const other = facts.find((x) => differsFrom(x.text, f.text));
          return { ...factView(f), differs: other !== undefined ? { factId: other.factId, text: other.text } : null };
        })
        .sort((a, b) => a.at.localeCompare(b.at)),
      howTos: howTos.map((h) => ({ ...howView(h, called), body: undefined })),
      room: MAX.facts - facts.length,
    };
  };
  const howView = (h: HowTo, called: ReturnType<typeof calledBy>) => ({
    howToId: h.howToId,
    title: h.title,
    when: h.when,
    body: h.body,
    from: h.from.kind,
    label: h.from.label ?? null,
    by: called(h.by),
    at: h.at,
    before: h.before?.length ?? 0,
    mark: markOfHowTo(h),
  });
  const audited = (
    req: ApiRequest,
    c: Where,
    event: 'team_memory.added' | 'team_memory.changed' | 'team_memory.removed',
    id: string,
    detail: Record<string, string | number | boolean>,
  ) => recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'team-memory', id }, detail });

  router.get(base, async (req) => json(200, await shown(req, await may(req, 'read'))));
  router.get(`${base}/file`, async (req) => {
    const c = await may(req, 'read');
    return json(200, { filename: 'team-memory.md', text: asOneFile(await listFacts(c), await listHowTos(c)) });
  });
  router.get(`${base}/doubts`, async (req) => {
    const c = await may(req, 'read');
    const called = calledBy({ ...c, env: {} }, callerIdentityId(req));
    const [facts, doubts] = [await listFacts(c), await doubtsOf(c)];
    const order: Doubt['why'][] = ['newer', 'other', 'passed', 'for_now', 'long'];
    const all = facts
      .flatMap((f) => {
        const d = doubts.get(f.factId);
        return d === undefined
          ? []
          : [{ factId: f.factId, text: f.text, topic: f.topic ?? null, by: called(f.by), at: f.holds ?? f.at, doubt: d }];
      })
      .sort(
        (a, b) => order.indexOf(a.doubt.why) - order.indexOf(b.doubt.why) || Number(b.by.me) - Number(a.by.me) || a.at.localeCompare(b.at),
      );
    // the ones that press are all asked; of the rest, a few at a time
    const press = all.filter((x) => PRESSING.has(x.doubt.why));
    return json(200, {
      ask: [...press.slice(0, 50), ...all.filter((x) => !PRESSING.has(x.doubt.why)).slice(0, 5)],
      pressing: press.length,
      total: all.length,
    });
  });
  const mineView = async (c: Where, me: string) => {
    const p = await personOf(c, me);
    return {
      salt: p.salt ?? null,
      left: p.left ?? [],
      last: p.last !== undefined ? { ...p.last, newest: p.last.newest ?? null } : null,
      copies: await copiesOf(c, me),
    };
  };
  router.get(`${base}/mine`, async (req) => json(200, await mineView(await may(req, 'read'), callerIdentityId(req))));
  router.post(`${base}/mine`, async (req) => {
    const c = await may(req, 'author', 'bring what another assistant learned');
    const me = callerIdentityId(req);
    const b = await readBody(req);
    if (b['again'] === true) await offerAgain(c, me);
    else {
      const left = b['left'];
      if (!Array.isArray(left) || left.length > BACK_LIMITS.left || left.some((x) => typeof x !== 'string' || !/^[0-9a-f]{8}$/.test(x)))
        return bad(`"left" lists up to ${BACK_LIMITS.left} marks of eight characters: the lines themselves are not sent`);
      if (typeof b['salt'] !== 'string' || !/^[0-9a-f]{32}$/.test(b['salt'])) return bad('"salt" is 32 characters, 0-9 and a-f');
      const from = b['from'];
      if (from !== 'claude' && from !== 'chatgpt' && from !== 'file') return bad('"from" is claude, chatgpt or file');
      const newest = b['newest'];
      if (newest !== undefined && (typeof newest !== 'string' || Number.isNaN(Date.parse(newest)))) return bad('"newest" is a time');
      await wentThrough(c, me, {
        salt: b['salt'],
        left: left as string[],
        from,
        ...(newest !== undefined ? { newest: new Date(newest as string).toISOString() } : {}),
      });
    }
    return json(200, await mineView(c, me));
  });
  router.post(`${base}/copy`, async (req) => {
    const c = await may(req, 'read');
    const me = callerIdentityId(req);
    const to = (await readBody(req))['for'];
    if (!(FOR as readonly unknown[]).includes(to)) return bad(`"for" is ${FOR.join(', ')}`);
    const copy = await takeCopy(c, me, to as For);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'team_memory.copied',
      result: 'succeeded',
      target: { kind: 'team-memory', id: 'copy' },
      detail: { for: to as string, folders: copy.files.length, heldBack: copy.held },
    });
    return json(200, { ...copy, copies: await copiesOf(c, me) });
  });
  router.post(base, async (req) => {
    const c = await may(req, 'author', 'add to the team’s memory');
    const me = callerIdentityId(req);
    const b = await readBody(req);
    const kind = b['from'] ?? 'person';
    if (!(FROM as readonly unknown[]).includes(kind) || kind === 'assistant')
      return bad(`"from" is ${FROM.filter((x) => x !== 'assistant').join(', ')}`);
    const from = { kind: kind as From, ...(b['label'] !== undefined ? { label: text(b['label'], 'label', 120) } : {}) };
    const lines = list(b['lines'], 'lines').map((x) => ({
      text: plain(x['text']),
      ...(x['topic'] !== undefined && x['topic'] !== null ? { topic: text(x['topic'], 'topic', 80) } : {}),
      from,
    }));
    const howTos = list(b['howTos'], 'howTos').map((x) => ({
      title: text(x['title'], 'title', 200),
      when: text(x['when'], 'when', 1000),
      body: text(x['body'], 'body', MAX.body),
      from,
    }));
    if (lines.length + howTos.length === 0) return bad('say what is to be remembered');
    // a password among many lines is left out and said so; the rest is not lost for it
    const fine = lines.filter((l) => !holdsSecret(l.text));
    const became = [
      ...(fine.length > 0 ? await addFacts(c, fine, me, b['anyway'] === true) : []),
      ...lines.filter((l) => !fine.includes(l)).map((l) => ({ text: l.text, state: 'secret' as const })),
    ];
    const kept: { title: string; state: 'added' | 'changed' | 'here' | 'secret' }[] = [];
    for (const h of howTos)
      kept.push({ title: h.title, state: [h.title, h.when, h.body].some(holdsSecret) ? 'secret' : (await keepHowTo(c, h, me)).state });
    const added = became.filter((x) => x.state === 'added');
    if (added.length + kept.filter(isNew).length > 0)
      await audited(req, c, 'team_memory.added', added[0]?.state === 'added' ? added[0].factId : 'how-to', {
        from: from.kind,
        lines: added.length,
        howTos: kept.filter(isNew).length,
      });
    return json(201, { ...(await shown(req, c)), became, kept });
  });
  router.post(`${base}/lines/:factId`, async (req) => {
    const c = await may(req, 'author', 'change the team’s memory');
    const id = req.params['factId'] ?? '';
    const b = await readBody(req);
    if (!(await listFacts(c)).some((f) => f.factId === id)) throw new NotFoundError('no such line');
    await sayFact(
      c,
      id,
      b['text'] !== undefined ? line(b['text']) : undefined,
      callerIdentityId(req),
      // taken from the document that says otherwise
      b['source'] !== undefined ? { kind: 'file', label: text(b['source'], 'source', 120) } : undefined,
    );
    await audited(req, c, 'team_memory.changed', id, { said: b['text'] === undefined ? 'holds' : 'other_words' });
    return json(200, await shown(req, c));
  });
  router.post(`${base}/lines/:factId/accept`, async (req) => {
    const c = await may(req, 'author', 'accept what an assistant suggested to remember');
    const id = req.params['factId'] ?? '';
    const b = await readBody(req);
    const instead = b['instead'] !== undefined ? text(b['instead'], 'instead', 40) : undefined;
    if (instead !== undefined && !(await listFacts(c)).some((f) => f.factId === instead))
      throw new NotFoundError('no such line to replace');
    await acceptFact(c, id, callerIdentityId(req), {
      ...(b['text'] !== undefined ? { text: line(b['text']) } : {}),
      ...(instead !== undefined ? { instead } : {}),
    });
    await audited(req, c, 'team_memory.added', id, { from: 'assistant', lines: 1, howTos: 0 });
    return json(200, await shown(req, c));
  });
  router.post(`${base}/lines/:factId/drop`, async (req) => {
    const c = await may(req, 'author', 'take a line out of the team’s memory');
    const id = req.params['factId'] ?? '';
    await dropFact(c, id);
    await audited(req, c, 'team_memory.removed', id, { what: 'line' });
    return json(200, await shown(req, c));
  });
  router.get(`${base}/how-to/:howToId`, async (req) => {
    const c = await may(req, 'read');
    const h = (await listHowTos(c)).find((x) => x.howToId === req.params['howToId']);
    if (h === undefined) throw new NotFoundError('nothing like this is kept here');
    const called = calledBy({ ...c, env: {} }, callerIdentityId(req));
    return json(200, { ...howView(h, called), versions: (h.before ?? []).map((v) => ({ body: v.body, at: v.at, by: called(v.by) })) });
  });
  router.post(`${base}/how-to/:howToId/end`, async (req) => {
    const c = await may(req, 'author', 'take out a way of doing something');
    const id = req.params['howToId'] ?? '';
    await endHowTo(c, id, callerIdentityId(req));
    await audited(req, c, 'team_memory.removed', id, { what: 'how_to' });
    return json(200, await shown(req, c));
  });
}
