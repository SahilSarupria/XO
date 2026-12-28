/**
 * ADR 0137 — a page somebody asked for, written from what the workspace knows: every figure, day and name with where it stands, and what
 * only a person knows left open. It is theirs alone until they do something with it, and nothing here sends it.
 *
 *   drafts/pages/<dr_…>.json    the page, what XO wrote and what they made of it, for the person who asked
 */
import { randomBytes } from 'node:crypto';
import {
  addUp,
  cell,
  fillIn,
  held,
  isMail,
  openIn,
  pageFor,
  readAsk,
  type Blank,
  type Doc,
  type Fact,
  type From,
  type Page,
  type Span,
  type World,
} from '@xo/drafts';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { rulesIn, type Rule } from '@xo/house-writing';
import { draw, type Picture, type Table } from '@xo/pictures';
import { columnFacts, type Dataset, type PlanWorkspace } from '@xo/understanding';
import type { Cond, Message, Want } from '@xo/ways';
import { workspaceMeans } from '../capabilities/means.js';
import type { GovernedDeps } from '../chat/governed.js';
import { currentSources, readSource } from '../finished/service.js';
import { listWords, tablesHere, todayOf } from '../pictures/service.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { listFacts } from '../team-memory/service.js';
import { showWant, worldOf, type WaysShown, type Where } from '../ways/service.js';
import { workspaceStateStore } from '../workspace/workspace-context.js';
import { pageByModel } from './model.js';
import { daysOurWay, houseRules, keepRules, learnFrom, type AskAbout } from './writing.js';

export type { Where };
export const DRAFT_LIMITS = { kept: 120, text: 20_000, say: 2000 } as const;
/** `sent` and `many` go through XO and are counted there; `opened` is the person's own email program. */
export const DONE = ['sent', 'opened', 'copied', 'word', 'kept', 'many'] as const;
export type Done = (typeof DONE)[number];
export interface Chosen {
  readonly row?: number;
  readonly who?: string;
  readonly all?: true;
}
export interface Draft extends Omit<Page, 'text'> {
  readonly schema: 'xo.draft.v1';
  readonly draftId: string;
  readonly by: string;
  readonly at: string;
  readonly asked: string;
  readonly text: string;
  /** As XO wrote it, with the same blanks filled: what the text is held against to learn how people here write. */
  readonly wrote: string;
  /** What the person chose when it was written again: another row, somebody by name, or the rows that were left out. */
  readonly chosen?: Chosen;
  readonly byModel?: true;
  /** The business's rules it was put right by, in words. */
  readonly rules: readonly string[];
  readonly done?: { readonly how: Done; readonly at: string };
  readonly ended?: string;
}
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const DIR = 'drafts/pages';
const keyOf = (id: string) => {
  if (!/^dr_[0-9a-f]{20}$/.test(id)) throw new NotFoundError('no such page');
  return `${DIR}/${id}.json`;
};
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};

/** What a page can be written from: the rows, the documents, what the team's memory says, and what waits. */
export async function worldFor(c: Where, now: Date, open?: readonly string[]): Promise<World> {
  const [tables, words, sources, facts] = await Promise.all([tablesHere(c, now), listWords(c), currentSources(c), listFacts(c)]);
  const docs: Doc[] = [];
  for (const x of [...sources.values()].sort((a, b) => b.record.createdAt.localeCompare(a.record.createdAt)).slice(0, 60)) {
    const s = await readSource(c, x);
    if (s.text !== undefined && s.text.trim() !== '') docs.push({ name: s.name, text: s.text });
  }
  // how the team writes is kept to, not quoted
  const known = facts.map((f) => f.text).filter((t) => rulesIn(t).length === 0);
  if (known.length > 0)
    docs.push({
      name: 'What the team knows',
      text: known
        .slice(-1000)
        .map((t) => `- ${t.replace(/\s+/g, ' ')}`)
        .join('\n'),
    });
  return {
    tables,
    docs,
    words: words.map((w) => ({ word: w.word, means: w.means })),
    today: todayOf(now),
    ...(c.workspace.name !== undefined ? { business: c.workspace.name } : {}),
    ...(open !== undefined ? { open } : {}),
  };
}

export interface Write {
  readonly asked: string;
  readonly chosen?: Chosen;
  readonly now?: Date;
  readonly open?: readonly string[];
  /** The workspace's model writes the words where one can be reached; the facts stay what they are. */
  readonly model?: GovernedDeps;
  /** Said by the caller to be something to write, where the words alone do not say what. */
  readonly loose?: boolean;
}
/** Whether there is something here to write it from, and how it would begin today; nothing is kept. */
export async function tryPage(c: Where, asked: string, now = new Date()): Promise<Page | undefined> {
  const a = readAsk(asked);
  return a === undefined ? undefined : pageFor(a, await worldFor(c, now));
}
/** Its first line that says something, for a list or a message. */
export const beginning = (p: Pick<Page, 'text'>): string =>
  (p.text.split('\n').find((l) => l.trim() !== '' && !/^(?:#|Hello|Dear|Hi\b)/.test(l)) ?? '')
    .replace(/^[-☐\s]+|[|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
async function compose(
  c: Where,
  by: string,
  i: Write,
  now: Date,
): Promise<{ readonly page: Page; readonly rules: readonly Rule[]; readonly byModel: boolean } | undefined> {
  const a = readAsk(i.asked);
  if (a === undefined && (i.loose !== true || i.model === undefined)) return undefined;
  const w = await worldFor(c, now, i.open);
  const plain = a === undefined ? undefined : pageFor(a, w, i.chosen ?? {});
  const rules = (await houseRules(c)).map((r) => r.rule);
  // figures and lines are XO's own; words are what a model is good at
  const words = plain === undefined ? i.loose === true : plain.what === 'message' || plain.what === 'notice';
  const byModel =
    i.model === undefined || !words ? undefined : await pageByModel(i.model, i.asked, w, plain, rules, await examples(c, by, plain?.what));
  const page = byModel ?? plain;
  return page === undefined ? undefined : { page, rules, byModel: byModel !== undefined };
}
/** Writes the page, or nothing where what is asked is no page or nothing here says anything for it. */
export async function writeDraft(c: Where, by: string, i: Write): Promise<Draft | undefined> {
  const now = i.now ?? new Date();
  const p = await compose(c, by, i, now);
  if (p === undefined) return undefined;
  const d: Draft = {
    schema: 'xo.draft.v1',
    draftId: `dr_${randomBytes(10).toString('hex')}`,
    by,
    at: now.toISOString(),
    asked: i.asked.slice(0, 2000),
    ...(i.chosen !== undefined ? { chosen: i.chosen } : {}),
    ...kept(p.page, p.rules),
    ...(p.byModel ? { byModel: true as const } : {}),
  };
  await updateDoc<Draft>(store(c), c.workspace.workspaceId, keyOf(d.draftId), () => d);
  await makeRoom(c, by);
  return d;
}
/** A page another part of XO wrote from what it holds, kept like every other: it is read, changed and sent by a person. */
export async function keepWritten(c: Where, by: string, page: Page, asked: string, now = new Date()): Promise<Draft> {
  const rules = (await houseRules(c)).map((r) => r.rule);
  const d: Draft = {
    schema: 'xo.draft.v1',
    draftId: `dr_${randomBytes(10).toString('hex')}`,
    by,
    at: now.toISOString(),
    asked: asked.slice(0, 2000),
    ...kept(page, rules),
  };
  await updateDoc<Draft>(store(c), c.workspace.workspaceId, keyOf(d.draftId), () => d);
  await makeRoom(c, by);
  return d;
}
/** The same page about another row, for somebody else, or with every row: what was filled in or changed by hand is not carried over. */
export async function writeAgain(c: Where, d: Draft, more: Chosen, model?: GovernedDeps, now = new Date()): Promise<Draft> {
  // another person's rows are other rows
  const chosen: Chosen = { ...(more.who !== undefined ? {} : d.chosen), ...more };
  const p = await compose(c, d.by, { asked: d.asked, chosen, loose: true, ...(model !== undefined ? { model } : {}) }, now);
  if (p === undefined) return refuse('there is nothing here to write that from', 'nothing_here');
  const { schema, draftId, by, at, asked } = d;
  return change(c, d, () => ({
    schema,
    draftId,
    by,
    at,
    asked,
    chosen,
    ...kept(p.page, p.rules),
    ...(p.byModel ? { byModel: true as const } : {}),
  }));
}
/** The page with the business's own rules kept. */
function kept(p: Page, rules: readonly Rule[]): Pick<Draft, 'text' | 'wrote' | 'rules'> & Page {
  const { text, ...page } = p;
  const k = keepRules(text, rules, p.what === 'message');
  const now = k.text.slice(0, DRAFT_LIMITS.text);
  return {
    ...page,
    // a sentence of a document that was put right is still that sentence
    facts: page.facts.map((f) => (f.from.kind === 'text' ? { ...f, as: keepRules(f.as, rules, false).text } : f)),
    ...(page.subject !== undefined
      ? {
          subject: keepRules(
            page.subject,
            rules.filter((r) => r.kind !== 'length'),
            false,
          ).text,
        }
      : {}),
    text: now,
    wrote: now,
    rules: k.put,
  };
}
/** The person's own last two of this kind, for a model to write like. Nobody else's are shown to it. */
async function examples(c: Where, by: string, what: Page['what'] | undefined): Promise<string[]> {
  return (await listDrafts(c, by))
    .filter((d) => d.done !== undefined && d.what === what && openIn(d.text).length === 0)
    .slice(0, 2)
    .map((d) => d.text.slice(0, 900));
}
/** Pages people used, whoever wrote them, by when they were first used: for the count of finished work, never for who did it. */
export const usedDrafts = async (c: Where): Promise<{ readonly how: Done; readonly at: string }[]> =>
  (await listDocs<Draft>(store(c), DIR)).flatMap((d) => (d.done !== undefined ? [d.done] : []));
export const listDrafts = async (c: Where, by: string): Promise<Draft[]> =>
  (await listDocs<Draft>(store(c), DIR)).filter((d) => d.by === by && d.ended === undefined).sort((a, b) => b.at.localeCompare(a.at));
async function makeRoom(c: Where, by: string): Promise<void> {
  for (const d of (await listDrafts(c, by)).slice(DRAFT_LIMITS.kept)) await store(c).delete(keyOf(d.draftId));
}
export async function getDraft(c: Where, id: string, by: string): Promise<Draft> {
  const d = await readDoc<Draft>(store(c), keyOf(id));
  if (d === undefined || d.by !== by || d.ended !== undefined) throw new NotFoundError('no such page');
  return d;
}
const change = async (c: Where, d: Draft, f: (cur: Draft) => Draft): Promise<Draft> =>
  (await updateDoc<Draft>(store(c), c.workspace.workspaceId, keyOf(d.draftId), (cur) => f(cur ?? d)))!;
const grouped = (d: Draft): 'indian' | 'western' => (/₹/.test(d.text) || /\b\d{1,2},\d{2},\d{3}\b/.test(d.text) ? 'indian' : 'western');

/** A blank filled, by a tap or in the person's words. It is no correction: both what XO wrote and what they have get it. */
export async function fillDraft(c: Where, d: Draft, label: string, say: string): Promise<Draft> {
  if (!openIn(d.text).includes(label)) return d;
  const rules = (await houseRules(c)).map((r) => r.rule);
  const b = d.blanks.find((x) => x.label === label);
  const chosen = b?.say.find((s) => s.say === say);
  const put = (t: string) => addUp(keepRules(fillIn(t, label, say.trim()), rules, d.what === 'message').text, grouped(d));
  return change(c, d, (cur) => ({
    ...cur,
    text: put(cur.text),
    wrote: put(cur.wrote),
    ...(chosen?.from !== undefined && !cur.facts.some((f) => f.as === say)
      ? {
          facts: [
            ...cur.facts,
            {
              id: `f${cur.facts.length + 1}`,
              label,
              as: chosen.from.kind === 'text' ? keepRules(say, rules, false).text : say,
              from: chosen.from,
            },
          ],
        }
      : {}),
  }));
}
/** The text as the person made it. Its sums are added up again; its words are theirs, and are only pointed at. */
export async function textDraft(c: Where, d: Draft, text: string, subject?: string): Promise<Draft> {
  return change(c, d, (cur) => ({
    ...cur,
    text: addUp(text.replace(/\r\n?/g, '\n'), grouped(cur)).slice(0, DRAFT_LIMITS.text),
    ...(subject !== undefined && subject.trim() !== '' ? { subject: subject.replace(/\s+/g, ' ').trim().slice(0, 200) } : {}),
  }));
}
export async function endDraft(c: Where, d: Draft, now = new Date()): Promise<void> {
  await change(c, d, (cur) => ({ ...cur, ended: now.toISOString(), text: '', wrote: '', facts: [], blanks: [] }));
}
/** It was sent, copied, taken or kept: what the person changed says how people here write. */
export async function doneDraft(
  c: Where,
  d: Draft,
  how: Done,
  now = new Date(),
): Promise<{ readonly draft: Draft; readonly ask: readonly AskAbout[] }> {
  const first = d.done === undefined;
  const draft = await change(c, d, (cur) => ({ ...cur, done: { how, at: cur.done?.at ?? now.toISOString() } }));
  const values = d.facts.map((f) => f.as);
  // the same page taken twice says the same thing once
  return { draft, ask: await learnFrom(c, first ? d.wrote : d.text, d.text, values, now) };
}

// ---- how it is shown -------------------------------------------------------------------------------------------------------------------

export interface DraftShown {
  readonly draftId: string;
  readonly asked: string;
  readonly at: string;
  readonly what: Page['what'];
  readonly called: string;
  readonly title: string;
  readonly subject?: string;
  readonly to?: { readonly name: string; readonly email?: string };
  readonly text: string;
  readonly spans: readonly Span[];
  readonly facts: readonly {
    readonly id: string;
    readonly label: string;
    readonly as: string;
    readonly kind: From['kind'];
    readonly source?: string;
  }[];
  /** What is still open in the text, and everything a sentence to choose may bring in. */
  readonly blanks: readonly Blank[];
  readonly pick?: Page['pick'];
  readonly leftOut?: Page['leftOut'];
  readonly against?: Page['against'];
  readonly every?: true;
  readonly byModel?: true;
  readonly rules: readonly string[];
  readonly open: readonly { readonly from: number; readonly to: number; readonly say: string }[];
  /** Whether XO can send it from a mailbox that is connected. */
  readonly sends: boolean;
  /** Whether it can be made for everybody like this one. */
  readonly many: boolean;
  readonly done?: Draft['done'];
}
const known = (d: Draft, w: Pick<World, 'docs' | 'business'>) =>
  [w.business ?? '', ...w.docs.map((x) => `${x.name} ${x.text}`)].join(' ').slice(0, 400_000);
export async function showDraft(c: Where, d: Draft, by: string): Promise<DraftShown> {
  const [rules, means] = await Promise.all([houseRules(c), workspaceMeans(c, by)]);
  // what a person wrote is theirs: only what a model wrote, and still stands as it wrote it, can be unknown
  const spans =
    d.byModel === true
      ? held(d.text, d.facts, { said: d.asked, names: true, known: known(d, await worldFor(c, new Date())) }).map((x) =>
          x.is === 'unknown' && !d.wrote.includes(d.text.slice(x.from, x.to)) ? { ...x, is: 'yours' as const } : x,
        )
      : held(d.text, d.facts, { said: `${d.asked}\n${d.text}` });
  return {
    draftId: d.draftId,
    asked: d.asked,
    at: d.at,
    what: d.what,
    called: d.called,
    title: d.title,
    ...(d.subject !== undefined ? { subject: d.subject } : {}),
    ...(d.to !== undefined ? { to: { name: d.to.name, ...(d.to.email !== undefined ? { email: d.to.email } : {}) } } : {}),
    text: d.text,
    spans,
    facts: d.facts.map((f) => ({
      id: f.id,
      label: f.label,
      as: f.as,
      kind: f.from.kind,
      ...('source' in f.from ? { source: f.from.source } : {}),
    })),
    blanks: d.blanks,
    ...(d.pick !== undefined ? { pick: d.pick } : {}),
    ...(d.leftOut !== undefined ? { leftOut: d.leftOut } : {}),
    ...(d.against !== undefined ? { against: d.against } : {}),
    ...(d.every !== undefined ? { every: true as const } : {}),
    ...(d.byModel === true ? { byModel: true as const } : {}),
    rules: d.rules,
    open: keepRules(
      d.text,
      rules.map((r) => r.rule),
      d.what === 'message',
    ).open,
    sends: means.mailSending !== undefined,
    many: d.what === 'message' && (d.every !== undefined || d.to?.row !== undefined),
    ...(d.done !== undefined ? { done: d.done } : {}),
  };
}
export type FactAt =
  | {
      readonly kind: 'row';
      readonly source: string;
      readonly headers: readonly string[];
      readonly cells: readonly string[];
      readonly at: number;
      readonly changed?: true;
    }
  | { readonly kind: 'figure'; readonly source: string; readonly read: string; readonly picture: Picture }
  | { readonly kind: 'text'; readonly source: string; readonly sentence: string; readonly here: boolean }
  | { readonly kind: 'day' | 'name' };
/** Where a fact stands, looked up now: its row, how it was worked out, or the sentence that says it. */
export async function factAt(c: Where, d: Draft, id: string, now = new Date()): Promise<FactAt> {
  const f: Fact | undefined = d.facts.find((x) => x.id === id);
  if (f === undefined) throw new NotFoundError('no such fact');
  const from = f.from;
  if (from.kind === 'day' || from.kind === 'name') return { kind: from.kind };
  if (from.kind === 'text') {
    const w = await worldFor(c, now);
    const one = (s: string) => s.replace(/[*_]+/g, '').replace(/\s+/g, ' ');
    return {
      kind: 'text',
      source: from.source,
      sentence: from.sentence,
      here: w.docs.some((x) => x.name === from.source && one(x.text).includes(one(from.sentence))),
    };
  }
  const t = (await tablesHere(c, now)).find((x) => x.id === (from.kind === 'row' ? from.table : from.view.table));
  if (t === undefined) return refuse('the file it came from is not here any more', 'not_here');
  if (from.kind === 'figure') return { kind: 'figure', source: from.source, read: from.read, picture: draw(from.view, t, todayOf(now)) };
  const at = t.columns.findIndex((x) => x.name === from.column);
  const cells = t.columns.map((x) => cell(t, x, from.row));
  return { kind: 'row', source: from.source, headers: t.columns.map((x) => x.name), cells, at };
}

// ---- from one to many ------------------------------------------------------------------------------------------------------------------

const same = (d: Dataset, t: Table): boolean => {
  const heads = new Set(columnFacts(d).map((f) => f.header.toLowerCase().replace(/\s+/g, ' ').trim()));
  return (
    d.documents.some((x) => x.filename === t.source) &&
    t.columns.filter((x) => heads.has(x.name.toLowerCase())).length >= Math.min(2, t.columns.length)
  );
};
/**
 * The page as work the engine does: an email to the one it is for, or, with its facts turned back into fields, to everybody like them. A
 * fact that is only about this one stays in no email to somebody else.
 */
export async function waysOfDraft(
  c: Where,
  by: string,
  d: Draft,
  every: boolean,
): Promise<{ readonly ways: WaysShown; readonly same: readonly string[] }> {
  const open = openIn(d.text);
  if (open.length > 0) return refuse(`${open.length === 1 ? `“${open[0]!}” is` : `${open.length} places are`} still open in it`, 'open');
  const ws = await worldOf(c, by);
  const tables = await tablesHere(c);
  const row = d.to?.row;
  const t = tables.find((x) => x.id === (row?.table ?? d.every?.table));
  const set = t === undefined ? undefined : ws.datasets.find((x) => same(x, t));
  if (t === undefined || set === undefined) return refuse('no list here holds an address for them', 'no_address');
  const headers = columnFacts(set).map((f) => f.header);
  const headOf = (name: string) => headers.find((h) => h.toLowerCase() === name.toLowerCase());
  const subject = d.subject ?? d.title;
  const want = (where: readonly Cond[]): Want => ({ about: set.id, where, act: 'reach', when: { kind: 'now' } });
  if (!every && row !== undefined) {
    const id = t.columns.find(
      (x) => x.kind === 'name' && !isMail(x) && x.says.size >= t.rows * 0.9 && headOf(x.name) !== undefined && cell(t, x, row.row) !== '',
    );
    const mail = t.columns.find((x) => x.name === row.column)!;
    const by1 = id ?? mail;
    const where: Cond[] = [{ column: headOf(by1.name) ?? by1.name, test: 'equals', value: cell(t, by1, row.row) }];
    return { ways: await showOf(c, ws, want(where), by, { subject, body: d.text }, d.asked), same: [] };
  }
  // the facts of this row are fields again; what else is about this one alone cannot go to the others
  const mine = d.facts.filter((f) => f.from.kind === 'row' && row !== undefined && f.from.table === t.id && f.from.row === row.row);
  const only = held(d.text, d.facts, { said: d.asked }).flatMap((s) => {
    const f = d.facts.find((x) => x.id === s.fact);
    return f !== undefined && f.from.kind !== 'name' && f.from.kind !== 'day' && f.from.kind !== 'text' && !mine.includes(f) ? [f.as] : [];
  });
  if (only.length > 0)
    return refuse(
      `it says something about ${d.to?.name ?? 'one of them'} alone: ${[...new Set(only)].slice(0, 3).join(', ')}. Take that out first`,
      'only_them',
    );
  const asTemplate = (text: string): string => {
    const spans = held(text, mine).filter((s) => s.is === 'fact');
    let out = '';
    let at = 0;
    for (const s of spans) {
      const f = mine.find((x) => x.id === s.fact)!;
      const from = f.from as Extract<From, { kind: 'row' }>;
      const head = headOf(from.column);
      const col = t.columns.find((x) => x.name === from.column);
      if (head === undefined || col === undefined) continue;
      out += `${text.slice(at, s.from)}{${head}${col.kind === 'day' ? ':date' : ''}${/^(?:Hello|Hi|Dear)\s$/.test(text.slice(Math.max(0, s.from - 6), s.from)) ? '|there' : ''}}`;
      at = s.to;
    }
    return out + text.slice(at);
  };
  const body = asTemplate(d.text);
  // like this one: what was said of it that a sorting column holds
  const where: Cond[] = (d.like ?? []).flatMap((l) => {
    const column = headOf(l.column);
    return column === undefined ? [] : [{ column, test: l.not === true ? ('not_equals' as const) : ('equals' as const), value: l.value }];
  });
  const yours = held(body, [], { said: '' })
    .filter((s) => s.is === 'unknown')
    .map((s) => body.slice(s.from, s.to));
  return {
    ways: await showOf(c, ws, want(where), by, await daysOurWay(c, { subject: asTemplate(subject), body }), d.asked),
    same: [...new Set(yours)].slice(0, 6),
  };
}
const showOf = async (c: Where, ws: PlanWorkspace, w: Want, by: string, message: Message, asked: string): Promise<WaysShown> => ({
  ...(await showWant(c, ws, w, by, { asked })),
  message,
});
