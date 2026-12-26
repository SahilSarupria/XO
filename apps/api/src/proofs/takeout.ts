/**
 * ADR 0108 — everything a business settled, gathered into one file it keeps: the answers and rules that decide without a model, what
 * is owed and what came, who promised what, goals with their readings, what other companies confirmed, what tests showed, and the
 * steps of its workflows. No password, key or connection is in it, and no document: only what was read from them.
 */
import { ruleInWords, stepId, type JudgmentStep } from '@xo/judgments';
import { caseViews } from '@xo/ledger';
import { seal, type Cell, type Sealed, type TakenStep, type TakenTable, type Takeout } from '@xo/sealed-files';
import { SAYS, standingOf } from '@xo/both-sides';
import { courseInWords, courseOf, say } from '@xo/kept-goals';
import { listAsked, nameOf, signedRecord } from '../both-sides/service.js';
import { allTerms } from '../agreements/service.js';
import { board } from '../duties/service.js';
import { allAccounts } from '../paid-at/service.js';
import { listQuestions } from '../desk/service.js';
import { listWords } from '../own-word/service.js';
import { listWords as listOurWords } from '../pictures/service.js';
import { allWhy } from '../quiet/service.js';
import { allDecisions } from '../precedents/service.js';
import { listTests } from '../fair-tests/service.js';
import { judgedRuns, memorySteps, readRules } from '../judgments/store.js';
import { listGoals } from '../kept-goals/service.js';
import { readList } from '../moving/service.js';
import { textOf } from '../finished/for-others.js';
import { listFinished } from '../finished/service.js';
import { asOneFile, asSkill } from '../team-memory/file.js';
import { listFacts, listHowTos } from '../team-memory/service.js';
import { flowNow, listSides, standingOf as standingOfSide } from '../side-by-side/service.js';
import { allNotes } from '../know-how/service.js';
import { bookOf } from '../ledgers/promises.js';
import { approvalKeyring } from '../pre-execution/approval-keys.js';
import { constructedWorkflowsStore } from '../routes/constructed-workflow-routes.js';
import { ledgerStore } from '../routes/ledger-routes.js';
import type { Where } from './service.js';

const cell = (v: string | number | undefined | null): Cell => v ?? null;

async function stepsOf(c: Where): Promise<TakenStep[]> {
  const [memory, rules, runs] = await Promise.all([memorySteps(c), readRules(c), judgedRuns(c)]);
  const out: TakenStep[] = [];
  const asked = new Map<string, { shape: JudgmentStep; columns: Set<string>; doc: boolean }>();
  for (const r of runs)
    for (const x of r.cases) {
      const shape = r.steps[x.step];
      if (shape === undefined) continue;
      const e = asked.get(x.step) ?? { shape, columns: new Set<string>(), doc: false };
      for (const k of Object.keys(x.fields)) e.columns.add(k);
      e.doc ||= x.text !== undefined || x.textLeftOut === true;
      asked.set(x.step, e);
    }
  const shapes = new Map([...asked].map(([id, e]) => [id, e.shape] as const));
  for (const m of memory) if (!shapes.has(stepId(m.step))) shapes.set(stepId(m.step), m.step);
  for (const [id, shape] of shapes) {
    const answers = Object.fromEntries(
      Object.entries(memory.find((m) => stepId(m.step) === id)?.entries ?? {})
        // an answer words were erased from is not an answer any more
        .filter(([, v]) => !Object.values(v.answer).some((x) => x.includes('[erased]')))
        .map(([q, v]) => [q, v.answer]),
    );
    const mine = rules.filter((r) => r.step === id && r.state === 'approved');
    if (Object.keys(answers).length === 0 && mine.length === 0) continue;
    out.push({
      id,
      instruction: shape.instruction,
      into: shape.into,
      ...(shape.labels !== undefined ? { labels: shape.labels } : {}),
      columns: [...(asked.get(id)?.columns ?? [])],
      readsDocument: asked.get(id)?.doc ?? false,
      answers,
      rules: mine.map((r) => ({ when: r.when, column: r.column, then: r.then, words: ruleInWords(r) })),
    });
  }
  return out.sort((a, b) => Object.keys(b.answers).length - Object.keys(a.answers).length);
}

export async function gatherTakeout(c: Where, now = new Date()): Promise<Takeout> {
  const asOf = now.toISOString().slice(0, 10);
  const tables: TakenTable[] = [];
  const records: Record<string, unknown> = {};
  const table = (name: string, about: string, columns: readonly string[], rows: readonly (readonly Cell[])[]) => {
    if (rows.length > 0) tables.push({ name, about, columns, rows });
  };

  const ledgers = ledgerStore(c.workspace, c.dataConfig);
  const kept = [];
  for (const d of await ledgers.list()) {
    const [events, cases, st] = await Promise.all([
      ledgers.events(d.ledgerId),
      ledgers.caseEvents(d.ledgerId),
      ledgers.stateAt(d.ledgerId, d.policy, asOf),
    ]);
    const cur = d.policy.currency;
    table(
      `${d.name}, what is owed`,
      `Every line, in ${cur}, with where it stands on ${asOf}.`,
      ['Company', 'Reference', 'Amount', 'Due', 'Received', 'Still open', 'Status', 'Why'],
      st.expected.map((x) => [
        x.party,
        x.reference,
        x.amount,
        cell(x.dueDate),
        x.received,
        x.outstanding,
        x.status.replace(/_/g, ' '),
        x.because,
      ]),
    );
    table(
      `${d.name}, what came`,
      `Every payment, in ${cur}, and what it was for.`,
      ['Date', 'Amount', 'From', 'Payment reference', 'For', 'Status'],
      st.received.map((r) => [
        r.date,
        r.amount,
        cell(r.party),
        cell(r.paymentReference),
        r.references.join(' '),
        r.status.replace(/_/g, ' '),
      ]),
    );
    const book = await bookOf(ledgers, d, asOf);
    table(
      `${d.name}, promises`,
      'Who said they would pay, by when, and what became of it.',
      ['Company', 'Said on', 'Will pay by', 'Amount', 'What became of it', 'Days late'],
      book.promises.map((p) => [p.party, p.saidAt, p.payBy, p.promised, p.state, cell(p.daysLate)]),
    );
    if (d.followUp !== undefined)
      table(
        `${d.name}, follow-up`,
        'Every company followed up, and where that stands.',
        ['Company', 'Status', 'Reminders sent', 'Next'],
        caseViews(cases, st, d.followUp, asOf).map((k) => [k.party, k.status.replace(/_/g, ' '), k.chasersSent, k.next]),
      );
    kept.push({
      ledger: { ledgerId: d.ledgerId, name: d.name, policy: d.policy, ...(d.followUp !== undefined ? { followUp: d.followUp } : {}) },
      events,
      cases,
    });
  }
  if (kept.length > 0) records['ledgers'] = kept;

  const asked = await listAsked(c);
  table(
    'What other companies confirmed',
    'Each line another company was asked about, and what it said.',
    ['Company', 'Reference', 'Our amount', 'They say', 'Their amount', 'Date', 'Who answered', 'Asked on'],
    asked.flatMap((a) => {
      const st = standingOf(a.request, a.replies);
      return a.request.lines.map((l): Cell[] => {
        const x = st.lines.find((y) => y.line === l.id)?.answer;
        const who = [...a.replies].reverse().find((r) => r.answers.some((y) => y.line === l.id))?.by.name;
        return [
          a.request.to,
          l.reference,
          cell(l.amount),
          x === undefined ? 'no answer' : SAYS.includes(x.says) ? x.says.replace(/_/g, ' ') : null,
          cell(x?.amount),
          cell(x?.date),
          cell(who),
          a.askedAt.slice(0, 10),
        ];
      });
    }),
  );
  if (asked.length > 0) records['bothSides'] = await Promise.all(asked.map((a) => signedRecord(c, a)));

  const goals = await listGoals(c);
  table(
    'Goals',
    'What the business set out to reach, and where each stands.',
    ['Goal', 'Started at', 'Now', 'Target', 'By', 'In words'],
    goals.map((g) => [
      g.title,
      say(g.readings[0]?.value ?? 0, g.unit),
      say(g.readings.at(-1)?.value ?? 0, g.unit),
      say(g.terms.target, g.unit),
      cell(g.terms.by),
      courseInWords(g.terms, g.unit, courseOf(g.terms, g.readings, now)),
    ]),
  );
  table(
    'Goal readings',
    'Every number behind the goals, day by day.',
    ['Goal', 'Day', 'Value'],
    goals.flatMap((g) => g.readings.map((r): Cell[] => [g.title, r.at.slice(0, 10), r.value])),
  );
  if (goals.length > 0) records['goals'] = goals;

  const tests = (await listTests(c)).filter((t) => t.result !== undefined);
  table(
    'What works',
    'What fair tests showed about following up here.',
    ['Where', 'One way', 'The other way', 'Ended', 'What it showed'],
    tests.map((t) => [t.ledgerName, t.test.a.name, t.test.b.name, cell(t.endedAt?.slice(0, 10)), t.result!.inWords]),
  );
  if (tests.length > 0) records['fairTests'] = tests;

  const terms = await allTerms(c);
  table(
    'What was agreed',
    'The rate agreed with each company, from which day, and where it comes from.',
    ['Company', 'Rate', 'Of', 'From', 'Until', 'Only references starting', 'Where it comes from', 'Withdrawn on'],
    terms.map((x) => [
      x.party,
      x.rate,
      x.per === 'percent' ? 'per cent' : 'each',
      x.from,
      cell(x.until),
      cell(x.startsWith),
      x.basis.kind === 'document'
        ? x.basis.quote
        : x.basis.kind === 'history'
          ? `${x.basis.lines} of ${x.basis.of} earlier lines carried it, and a person confirmed it`
          : (x.basis.note ?? 'a person said so'),
      cell(x.withdrawn?.at.slice(0, 10)),
    ]),
  );
  if (terms.length > 0) records['agreements'] = terms;

  const duties = await board(c, now);
  table(
    'Due dates',
    'Work that comes back: when each was due, and when it was done.',
    ['What', 'Period', 'Due', 'State', 'Done on', 'Shown by'],
    duties.flatMap((x) =>
      x.occurrences.map((o): Cell[] => [
        x.duty.terms.title,
        o.period,
        o.due,
        o.state.replace(/_/g, ' '),
        cell(o.mark?.done?.on),
        o.mark?.done === undefined
          ? null
          : o.mark.done.shown.kind === 'document'
            ? 'a document'
            : (o.mark.done.shown.note ?? 'a person said so'),
      ]),
    ),
  );
  if (duties.length > 0) records['dueDates'] = duties.map((x) => x.duty);

  const decisions = await allDecisions(c);
  table(
    'Exceptions and why',
    'Rows a rule left for a person, what the person said, and the reason in their words.',
    ['When', 'Rule', 'Row', 'Said', 'Why', 'Company'],
    decisions.map((d): Cell[] => [
      d.at.slice(0, 10),
      d.rule,
      d.label,
      d.said === 'go_ahead' ? 'go ahead' : 'no',
      d.why,
      cell(d.company?.name),
    ]),
  );
  const paid = await allAccounts(c);
  table(
    'Where companies are paid',
    'The last characters of each account, and what was said about it. XO keeps no account number.',
    ['Company', 'Account ends', 'Bank or branch', 'State', 'First seen'],
    paid.flatMap((x) => x.accounts.map((a): Cell[] => [x.company, a.shown, cell(a.bank), a.state, a.firstSeen.slice(0, 10)])),
  );

  const words = await listWords(c);
  table(
    'What we said we would do',
    'What was said to other companies, by which day, and when it was done.',
    ['Company', 'What', 'By', 'Said on', 'Done on'],
    words.map((w): Cell[] => [w.company, w.what, w.by, w.saidAt.slice(0, 10), cell(w.doneAt?.slice(0, 10) ?? w.dropped?.why)]),
  );
  const fromOutside = (await listQuestions(c)).filter((q) => q.closed === undefined);
  table(
    'What other companies asked',
    'Questions left for a person here, and the answers given.',
    ['Company', 'Asked on', 'Question', 'Answer'],
    fromOutside.map((q): Cell[] => [q.company, q.at.slice(0, 10), q.text, cell(q.answer?.text)]),
  );
  const whys = await allWhy(c);
  table(
    'Why companies went quiet',
    'What people here said happened when a company’s work stopped.',
    ['Company', 'Said on', 'What happened', 'In words'],
    whys.map((s): Cell[] => [
      s.company,
      s.at.slice(0, 10),
      { left: 'they left', paused: 'a pause', season: 'the season', other: 'something else' }[s.why],
      s.text,
    ]),
  );

  const [known, howTos] = [await listFacts(c), await listHowTos(c)];
  table(
    'What the team knows',
    'Lines people here wrote or accepted, and when each was last said.',
    ['About', 'Line', 'Said on'],
    known.map((f): Cell[] => [cell(f.topic), f.text, (f.holds ?? f.at).slice(0, 10)]),
  );
  table(
    'How we do it here',
    'Instructions people here keep for a kind of work, whole.',
    ['Name', 'When to use it', 'Instructions', 'Changed on'],
    howTos.map((h): Cell[] => [h.title, h.when, h.body, h.at.slice(0, 10)]),
  );
  // in the plain forms another assistant takes in: one text of lines, and one instruction file for each way of doing something
  if (known.length + howTos.length > 0)
    records['teamMemory'] = {
      asText: asOneFile(known, howTos),
      instructionFiles: howTos.map((h) => ({ title: h.title, file: asSkill(h) })),
    };

  const ours = await listOurWords(c);
  table(
    'What our words mean',
    'What people here call things, and which column or rows of which file that is.',
    ['Word', 'Means', 'In', 'Said on'],
    ours.map((w): Cell[] => [
      w.word === '' ? 'how much' : w.word,
      w.means.kind === 'column'
        ? w.means.column
        : w.means.kind === 'nothing'
          ? 'nothing in a question'
          : `${w.means.test.column}${'is' in w.means.test ? `: ${w.means.test.is.join(' or ')}` : ''}`,
      w.means.source,
      w.at.slice(0, 10),
    ]),
  );

  const finished = [];
  for (const d of (await listFinished(c)).filter((x) => x.waiting === undefined)) {
    const { said, wrong } = await textOf(c, d).catch(() => ({ said: [], wrong: 0 }));
    finished.push({
      d,
      wrong,
      text: said
        .map((s) => s.text)
        .join('\n')
        .slice(0, 100_000),
    });
  }
  table(
    'Finished documents',
    'Documents people here finished, as text. The files themselves are downloaded one by one, under Finished documents.',
    ['Document', 'Changed on', 'Figures not true any more', 'What it says'],
    finished.map(({ d, wrong, text }): Cell[] => [d.title, d.versions.at(-1)!.at.slice(0, 10), wrong, text]),
  );

  const flows = await constructedWorkflowsStore(c.workspace, c.dataConfig).list();
  table(
    'Held against how it was done before',
    'Work XO was compared in, how often, how often in a row it was right, and who let it take over. The results themselves were not kept.',
    ['Work', 'Done before with', 'Times', 'Right in a row', 'Ended', 'On'],
    (await listSides(c)).map((s): Cell[] => {
      const st = standingOfSide(s, flowNow(s, flows));
      return [
        cell(flowNow(s, flows)?.name),
        s.today,
        s.times.length,
        s.ended?.inARow ?? st.inARow,
        s.ended === undefined ? 'still compared' : s.ended.how === 'took_over' ? 'XO took over' : 'stopped',
        cell(s.ended?.at.slice(0, 10)),
      ];
    }),
  );

  const moving = await readList(c);
  table(
    'Work on the moving list',
    'Work people here did in an assistant or by hand when they put it on the list, in their own words.',
    ['Work', 'Done in', 'How often', 'Minutes each time', 'Stays there, because', 'Put on the list'],
    moving.pieces.map((p): Cell[] => [
      p.words,
      p.app ?? p.where,
      cell(p.every?.replace(/_/g, ' ')),
      cell(p.minutes),
      p.stays !== undefined ? (p.stays.why ?? 'somebody said so') : null,
      p.at.slice(0, 10),
    ]),
  );

  const notes = await allNotes(c);
  table(
    'What to know',
    'What people here wrote down for whoever comes next.',
    ['About', 'Note', 'Written on'],
    notes.map((n) => [n.label, n.text, n.at.slice(0, 10)]),
  );
  if (notes.length > 0) records['notes'] = notes;

  const workflows = (await constructedWorkflowsStore(c.workspace, c.dataConfig).list()).filter((w) => w.replacedBy === undefined);
  table(
    'Workflows',
    'Each workflow in use, step by step in plain words.',
    ['Workflow', 'The goal it was built from', 'Step', 'What it does'],
    workflows.flatMap((w) => w.trace.steps.map((s, n): Cell[] => [w.name, w.goal, n + 1, s])),
  );
  if (workflows.length > 0)
    records['workflows'] = workflows.map((w) => ({
      name: w.name,
      goal: w.goal,
      approvedAt: w.approvedAt,
      steps: w.trace.steps,
      component: w.component,
    }));

  const steps = await stepsOf(c);
  table(
    'Rules',
    'The rules people approved, which decide without a model.',
    ['What is decided', 'Rule'],
    steps.flatMap((s) => s.rules.map((r): Cell[] => [s.instruction, r.words])),
  );
  return { format: 'xo.takeout.v1', from: await nameOf(c.workspace, c.dataConfig), madeAt: now.toISOString(), steps, tables, records };
}

export const sealTakeout = async (c: Where, t: Takeout): Promise<Sealed<Takeout>> =>
  seal(t, (await approvalKeyring(c.dataConfig.dataRootDir, c.env)).active);

/** What is in it, by count, before a person takes it. */
export const takeoutInside = (t: Takeout) => ({
  answers: t.steps.reduce((n, s) => n + Object.keys(s.answers).length, 0),
  rules: t.steps.reduce((n, s) => n + s.rules.length, 0),
  steps: t.steps.map((s) => ({ instruction: s.instruction, answers: Object.keys(s.answers).length, rules: s.rules.length })),
  tables: t.tables.map((x) => ({ name: x.name, about: x.about, rows: x.rows.length })),
});
