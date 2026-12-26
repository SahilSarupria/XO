/**
 * ADR 0100 to 0102 — goals XO keeps until they are reached, lines both companies agree on, and what still needs an AI model.
 * Parsed strictly where a screen relies on a field, leniently where it only shows one.
 */
import { arr, bool, num, obj, optStr, str } from './wire';

const list = <T>(v: unknown, p: string, f: (x: unknown, p: string) => T): T[] => arr(v, p).map((x, i) => f(x, `${p}[${i}]`));
const orNull = <T>(v: unknown, p: string, f: (x: unknown, p: string) => T): T | null => (v === null || v === undefined ? null : f(v, p));
const oneOf = <T extends string>(v: unknown, p: string, all: readonly T[], other: T): T => {
  const s = str(v, p);
  return (all as readonly string[]).includes(s) ? (s as T) : other;
};

// ---- goals ------------------------------------------------------------------------------------------------------------------------

export type UnitView =
  { readonly kind: 'money'; readonly currency: string } | { readonly kind: 'percent' } | { readonly kind: 'count'; readonly noun: string };
function parseUnit(v: unknown, p: string): UnitView {
  const o = obj(v, p);
  if (o['kind'] === 'money') return { kind: 'money', currency: str(o['currency'], `${p}.currency`) };
  if (o['kind'] === 'count') return { kind: 'count', noun: str(o['noun'], `${p}.noun`) };
  return { kind: 'percent' };
}
export const COURSE_STATES = ['no_reading', 'too_early', 'on_course', 'behind', 'not_moving', 'missed', 'reached', 'slipped'] as const;
export type CourseState = (typeof COURSE_STATES)[number];
export type GoalAction =
  | 'ask'
  | 'remind'
  | 'take_answers'
  | 'find_payment'
  | 'settle_dispute'
  | 'follow_up'
  | 'open_run'
  | 'approve_rules'
  | 'measure'
  | 'promised'
  | 'prove';
const ACTIONS: readonly GoalAction[] = [
  'ask',
  'remind',
  'take_answers',
  'find_payment',
  'settle_dispute',
  'follow_up',
  'open_run',
  'approve_rules',
  'measure',
  'promised',
  'prove',
];
export interface HoldingView {
  readonly what: string;
  readonly amount: number | null;
  readonly count: number;
  readonly why: string;
  readonly say: string;
  readonly action: GoalAction;
  readonly ref: string | null;
}
export interface GoalView {
  readonly goalId: string;
  readonly title: string;
  readonly measuredFrom: string;
  /** The measure as the API gave it, for asking about the same ledger. */
  readonly ledgerId: string | null;
  readonly byHand: boolean;
  readonly unit: UnitView;
  readonly direction: 'down_to' | 'up_to';
  readonly target: number;
  readonly by: string | null;
  readonly open: boolean;
  readonly closed: { readonly at: string; readonly reached: boolean } | null;
  readonly moved: number;
  readonly readings: readonly { readonly at: string; readonly value: number }[];
  readonly state: CourseState;
  readonly progress: number;
  readonly inWords: string;
  readonly result: { readonly from: number; readonly to: number; readonly change: number; readonly days: number } | null;
  readonly holdingBack: readonly HoldingView[];
}
export function parseGoal(v: unknown, p = 'goal'): GoalView {
  const o = obj(v, p);
  const g = obj(o['goal'], `${p}.goal`);
  const t = obj(g['terms'], `${p}.terms`);
  const m = obj(g['measure'], `${p}.measure`);
  const c = obj(o['course'], `${p}.course`);
  return {
    goalId: str(g['goalId'], `${p}.goalId`),
    title: str(g['title'], `${p}.title`),
    measuredFrom: str(g['measuredFrom'], `${p}.measuredFrom`),
    ledgerId: optStr(m['ledgerId'], `${p}.ledgerId`) ?? null,
    byHand: m['kind'] === 'person',
    unit: parseUnit(g['unit'], `${p}.unit`),
    direction: oneOf(t['direction'], `${p}.direction`, ['down_to', 'up_to'], 'up_to'),
    target: num(t['target'], `${p}.target`),
    by: optStr(t['by'], `${p}.by`) ?? null,
    open: g['status'] === 'open',
    closed: orNull(g['closed'], `${p}.closed`, (x, q) => {
      const y = obj(x, q);
      return { at: str(y['at'], `${q}.at`), reached: bool(y['reached'], `${q}.reached`) };
    }),
    moved: g['changes'] === undefined ? 0 : arr(g['changes'], `${p}.changes`).length,
    readings: list(g['readings'], `${p}.readings`, (x, q) => {
      const y = obj(x, q);
      return { at: str(y['at'], `${q}.at`), value: num(y['value'], `${q}.value`) };
    }),
    state: oneOf(c['state'], `${p}.state`, COURSE_STATES, 'too_early'),
    progress: c['progress'] === undefined ? 0 : num(c['progress'], `${p}.progress`),
    inWords: str(o['inWords'], `${p}.inWords`),
    result: orNull(o['result'], `${p}.result`, (x, q) => {
      const y = obj(x, q);
      return {
        from: num(y['from'], `${q}.from`),
        to: num(y['to'], `${q}.to`),
        change: num(y['change'], `${q}.change`),
        days: num(y['days'], `${q}.days`),
      };
    }),
    holdingBack:
      o['holdingBack'] === undefined
        ? []
        : list(o['holdingBack'], `${p}.holdingBack`, (x, q) => {
            const y = obj(x, q);
            const n = obj(y['next'], `${q}.next`);
            return {
              what: str(y['what'], `${q}.what`),
              amount: orNull(y['amount'], `${q}.amount`, num),
              count: num(y['count'], `${q}.count`),
              why: str(y['why'], `${q}.why`),
              say: str(n['say'], `${q}.say`),
              action: oneOf(n['action'], `${q}.action`, ACTIONS, 'follow_up'),
              ref: optStr(n['ref'], `${q}.ref`) ?? null,
            };
          }),
  };
}
export const parseGoals = (v: unknown): GoalView[] => list(obj(v, 'body')['goals'], 'goals', parseGoal);

export interface MeasureView {
  /** Sent back as it came when the goal is set. */
  readonly measure: unknown;
  readonly from: string;
  readonly unit: UnitView;
  readonly value: number;
  readonly suggest: 'down_to' | 'up_to';
}
export const parseMeasures = (v: unknown): MeasureView[] =>
  list(obj(v, 'body')['measures'], 'measures', (x, p) => {
    const o = obj(x, p);
    return {
      measure: obj(o['measure'], `${p}.measure`),
      from: str(o['from'], `${p}.from`),
      unit: parseUnit(o['unit'], `${p}.unit`),
      value: num(o['value'], `${p}.value`),
      suggest: oneOf(o['suggest'], `${p}.suggest`, ['down_to', 'up_to'], 'up_to'),
    };
  });

// ---- both sides --------------------------------------------------------------------------------------------------------------------

export const SAYS = ['agree', 'different', 'paid', 'dispute', 'no_record'] as const;
export type SaysView = (typeof SAYS)[number];
export interface AnswerView {
  readonly says: SaysView;
  readonly amount?: number;
  readonly date?: string;
  readonly reference?: string;
  readonly note?: string;
}
function parseAnswer(v: unknown, p: string): AnswerView {
  const o = obj(v, p);
  const date = optStr(o['date'], `${p}.date`);
  const reference = optStr(o['reference'], `${p}.reference`);
  const note = optStr(o['note'], `${p}.note`);
  return {
    says: oneOf(o['says'], `${p}.says`, SAYS, 'no_record'),
    ...(o['amount'] !== undefined ? { amount: num(o['amount'], `${p}.amount`) } : {}),
    ...(date !== undefined ? { date } : {}),
    ...(reference !== undefined ? { reference } : {}),
    ...(note !== undefined ? { note } : {}),
  };
}
export interface AskedLineView {
  readonly id: string;
  readonly reference: string;
  readonly amount: number | null;
  readonly date: string | null;
  readonly answer: AnswerView | null;
  readonly taken: boolean;
}
export type AskedStatus = 'waiting' | 'part_answered' | 'answered' | 'ended' | 'withdrawn';
export interface AskedView {
  readonly requestId: string;
  readonly to: string;
  readonly from: string;
  readonly about: string;
  readonly currency: string;
  readonly status: AskedStatus;
  readonly askedAt: string;
  readonly expiresAt: string;
  readonly lines: readonly AskedLineView[];
  readonly answered: number;
  readonly toTake: number;
  readonly theirXo: string | null;
  readonly lastBy: string | null;
}
function linesOf(request: Record<string, unknown>, standing: unknown, p: string): AskedLineView[] {
  const st = new Map(
    list(obj(standing, `${p}.standing`)['lines'], `${p}.standing.lines`, (x, q) => {
      const y = obj(x, q);
      return [
        str(y['line'], `${q}.line`),
        { answer: orNull(y['answer'], `${q}.answer`, parseAnswer), taken: y['taken'] === true },
      ] as const;
    }),
  );
  return list(request['lines'], `${p}.lines`, (x, q) => {
    const l = obj(x, q);
    const id = str(l['id'], `${q}.id`);
    return {
      id,
      reference: str(l['reference'], `${q}.reference`),
      amount: orNull(l['amount'], `${q}.amount`, num),
      date: optStr(l['date'], `${q}.date`) ?? null,
      answer: st.get(id)?.answer ?? null,
      taken: st.get(id)?.taken ?? false,
    };
  });
}
export function parseAsked(v: unknown, p = 'request'): AskedView {
  const o = obj(v, p);
  const r = obj(o['request'], `${p}.request`);
  const lines = linesOf(r, o['standing'], p);
  const replies = list(o['replies'], `${p}.replies`, (x, q) => str(obj(obj(x, q)['by'], `${q}.by`)['name'], `${q}.name`));
  return {
    requestId: str(o['requestId'], `${p}.requestId`),
    to: str(r['to'], `${p}.to`),
    from: str(r['from'], `${p}.from`),
    about: str(r['about'], `${p}.about`),
    currency: str(r['currency'], `${p}.currency`),
    status: oneOf(o['status'], `${p}.status`, ['waiting', 'part_answered', 'answered', 'ended', 'withdrawn'], 'waiting'),
    askedAt: str(o['askedAt'], `${p}.askedAt`),
    expiresAt: str(o['expiresAt'], `${p}.expiresAt`),
    lines,
    answered: lines.filter((l) => l.answer !== null).length,
    toTake: num(o['toTake'], `${p}.toTake`),
    theirXo: orNull(o['theirXo'], `${p}.theirXo`, str),
    lastBy: replies.at(-1) ?? null,
  };
}
export interface LinkView {
  readonly path: string;
  readonly url: string | null;
}
const parseLink = (v: unknown, p: string): LinkView => {
  const o = obj(v, p);
  return { path: str(o['path'], `${p}.path`), url: orNull(o['url'], `${p}.url`, str) };
};
const parseMessage = (v: unknown, p: string) => {
  const o = obj(v, p);
  return { subject: str(o['subject'], `${p}.subject`), body: str(o['body'], `${p}.body`) };
};
export interface NewLinkView {
  readonly link: LinkView;
  readonly message: { readonly subject: string; readonly body: string };
}
export const parseNewLink = (v: unknown): NewLinkView => {
  const o = obj(v, 'body');
  return { link: parseLink(o['link'], 'link'), message: parseMessage(o['message'], 'message') };
};
export const parseAskMade = (v: unknown): NewLinkView & { readonly request: AskedView; readonly delivered: boolean } => {
  const o = obj(v, 'body');
  return { ...parseNewLink(v), request: parseAsked(o['request']), delivered: bool(o['delivered'], 'delivered') };
};
export interface ReceivedItemView {
  readonly requestId: string;
  readonly from: string;
  readonly about: string;
  readonly currency: string;
  readonly total: number;
  readonly open: boolean;
  readonly answered: number;
  readonly of: number;
}
export interface CompanyView {
  readonly party: string;
  readonly asked: number;
  readonly answered: number;
  readonly usualDays: number | null;
  readonly agreedShare: number | null;
  readonly disputed: number;
}
export type ConnectionState = 'offered' | 'to_decide' | 'on' | 'off';
export interface ConnectionView {
  readonly connectionId: string;
  readonly party: string;
  readonly peerName: string;
  readonly state: ConnectionState;
}
export interface BothSidesView {
  readonly asked: readonly AskedView[];
  readonly received: readonly ReceivedItemView[];
  readonly companies: readonly CompanyView[];
  readonly connections: readonly ConnectionView[];
}
export function parseBothSides(v: unknown): BothSidesView {
  const o = obj(v, 'body');
  return {
    asked: list(o['asked'], 'asked', parseAsked),
    received: list(o['received'], 'received', (x, p) => {
      const y = obj(x, p);
      return {
        requestId: str(y['requestId'], `${p}.requestId`),
        from: str(y['from'], `${p}.from`),
        about: str(y['about'], `${p}.about`),
        currency: str(y['currency'], `${p}.currency`),
        total: num(y['total'], `${p}.total`),
        open: bool(y['open'], `${p}.open`),
        answered: num(y['answered'], `${p}.answered`),
        of: num(y['of'], `${p}.of`),
      };
    }),
    companies: list(o['companies'], 'companies', (x, p) => {
      const y = obj(x, p);
      return {
        party: str(y['party'], `${p}.party`),
        asked: num(y['asked'], `${p}.asked`),
        answered: num(y['answered'], `${p}.answered`),
        usualDays: orNull(y['usualDays'], `${p}.usualDays`, num),
        agreedShare: orNull(y['agreedShare'], `${p}.agreedShare`, num),
        disputed: num(y['disputed'], `${p}.disputed`),
      };
    }),
    connections: list(o['connections'], 'connections', (x, p) => {
      const y = obj(x, p);
      return {
        connectionId: str(y['connectionId'], `${p}.connectionId`),
        party: str(y['party'], `${p}.party`),
        peerName: str(y['peerName'], `${p}.peerName`),
        state: oneOf(y['state'], `${p}.state`, ['offered', 'to_decide', 'on', 'off'], 'off'),
      };
    }),
  };
}
export interface ReceivedView {
  readonly requestId: string;
  readonly from: string;
  readonly about: string;
  readonly currency: string;
  readonly open: boolean;
  readonly lines: readonly AskedLineView[];
  readonly preparedFrom: string | null;
  readonly prepared: ReadonlyMap<string, { readonly answer: AnswerView | null; readonly why: string }>;
  readonly connection: ConnectionState | null;
}
export function parseReceived(v: unknown): ReceivedView {
  const o = obj(v, 'body');
  const r = obj(o['request'], 'request');
  const pr = orNull(o['prepared'], 'prepared', obj);
  return {
    requestId: str(r['requestId'], 'requestId'),
    from: str(r['from'], 'from'),
    about: str(r['about'], 'about'),
    currency: str(r['currency'], 'currency'),
    open: bool(o['open'], 'open'),
    lines: linesOf(r, o['standing'], 'request'),
    preparedFrom: pr === null || pr['list'] === undefined ? null : str(obj(pr['list'], 'prepared.list')['name'], 'prepared.list.name'),
    prepared: new Map(
      pr === null
        ? []
        : list(pr['lines'], 'prepared.lines', (x, p) => {
            const y = obj(x, p);
            return [
              str(y['line'], `${p}.line`),
              { answer: orNull(y['answer'], `${p}.answer`, parseAnswer), why: str(y['why'], `${p}.why`) },
            ] as const;
          }),
    ),
    connection: orNull(o['connection'], 'connection', (x, p) => oneOf(x, p, ['offered', 'to_decide', 'on', 'off'], 'off')),
  };
}

export interface LedgerChoice {
  readonly ledgerId: string;
  readonly name: string;
}
export const parseLedgerChoices = (v: unknown): LedgerChoice[] =>
  list(obj(v, 'body')['ledgers'], 'ledgers', (x, p) => ({
    ledgerId: str(obj(x, p)['ledgerId'], `${p}.ledgerId`),
    name: str(obj(x, p)['name'], `${p}.name`),
  }));
/** The companies with something open in a ledger, the largest first. */
export function parseOpenParties(v: unknown): { readonly party: string; readonly lines: number; readonly amount: number }[] {
  const by = new Map<string, { party: string; lines: number; amount: number }>();
  for (const [i, x] of arr(obj(v, 'body')['expected'], 'expected').entries()) {
    const o = obj(x, `expected[${i}]`);
    const party = str(o['party'], `expected[${i}].party`);
    const amount = num(o['outstanding'], `expected[${i}].outstanding`);
    if (amount <= 0 || o['status'] === 'written_off' || o['status'] === 'reversed') continue;
    const e = by.get(party.toUpperCase()) ?? { party, lines: 0, amount: 0 };
    by.set(party.toUpperCase(), { ...e, lines: e.lines + 1, amount: Math.round((e.amount + amount) * 100) / 100 });
  }
  return [...by.values()].sort((a, b) => b.amount - a.amount);
}

// ---- what still needs a model -------------------------------------------------------------------------------------------------------

export interface LearnedRuleView {
  readonly id: string;
  readonly inWords: string;
  readonly covers: number;
  readonly state: 'proposed' | 'approved' | 'declined' | 'stopped' | 'retired';
}
export interface JudgmentsView {
  readonly months: readonly {
    readonly month: string;
    readonly judgments: number;
    readonly byModel: number;
    readonly byYou: number;
    readonly unanswered: number;
    readonly modelShare: number;
  }[];
  readonly remembered: number;
  readonly corrected: number;
  readonly rules: readonly LearnedRuleView[];
}
export function parseJudgments(v: unknown): JudgmentsView {
  const o = obj(v, 'body');
  const steps = list(o['steps'], 'steps', (x, p) => {
    const y = obj(x, p);
    return { remembered: num(y['remembered'], `${p}.remembered`), corrected: num(y['corrected'], `${p}.corrected`) };
  });
  const rule = (x: unknown, p: string, state?: 'proposed'): LearnedRuleView => {
    const y = obj(x, p);
    return {
      id: str(y['id'], `${p}.id`),
      inWords: str(y['inWords'], `${p}.inWords`),
      covers: num(y['covers'], `${p}.covers`),
      state: state ?? oneOf(y['state'], `${p}.state`, ['approved', 'declined', 'stopped', 'retired'], 'retired'),
    };
  };
  return {
    months: list(o['months'], 'months', (x, p) => {
      const y = obj(x, p);
      return {
        month: str(y['month'], `${p}.month`),
        judgments: num(y['judgments'], `${p}.judgments`),
        byModel: num(y['byModel'], `${p}.byModel`),
        byYou: num(y['byYou'], `${p}.byYou`),
        unanswered: num(y['unanswered'], `${p}.unanswered`),
        modelShare: num(y['modelShare'], `${p}.modelShare`),
      };
    }),
    remembered: steps.reduce((n, s) => n + s.remembered, 0),
    corrected: steps.reduce((n, s) => n + s.corrected, 0),
    rules: [...list(o['proposed'], 'proposed', (x, p) => rule(x, p, 'proposed')), ...list(o['rules'], 'rules', (x, p) => rule(x, p))],
  };
}
export interface RunAnswerView {
  readonly id: string;
  readonly fields: readonly (readonly [string, string])[];
  readonly answer: readonly (readonly [string, string])[];
  /** What stands now, when a person corrected it. */
  readonly standing: readonly (readonly [string, string])[] | null;
  readonly state: 'open' | 'approved' | 'checked' | 'corrected';
  readonly who: 'nobody' | 'you' | 'model';
  readonly how: string | null;
  readonly into: readonly string[];
  readonly labels: readonly string[] | null;
}
const pairs = (v: unknown, p: string): (readonly [string, string])[] =>
  Object.entries(obj(v, p)).map(([k, x]) => [k, str(x, `${p}.${k}`)] as const);
export function parseRunAnswers(v: unknown): RunAnswerView[] {
  const o = obj(v, 'body');
  const steps = obj(o['steps'], 'steps');
  return list(o['cases'], 'cases', (x, p) => {
    const y = obj(x, p);
    const s = obj(steps[str(y['step'], `${p}.step`)], `${p}.step`);
    const by = obj(y['by'], `${p}.by`);
    return {
      id: str(y['id'], `${p}.id`),
      fields: pairs(y['fields'], `${p}.fields`),
      answer: pairs(y['answer'], `${p}.answer`),
      standing: orNull(y['standing'], `${p}.standing`, pairs),
      state: oneOf(y['state'], `${p}.state`, ['open', 'approved', 'checked', 'corrected'], 'open'),
      who: oneOf(by['who'], `${p}.by.who`, ['nobody', 'you', 'model'], 'nobody'),
      how: optStr(by['how'], `${p}.by.how`) ?? null,
      into: list(s['into'], `${p}.into`, str),
      labels: s['labels'] === undefined ? null : list(s['labels'], `${p}.labels`, str),
    };
  });
}
export interface PaperView {
  readonly provider: string;
  readonly model: string;
  readonly status: 'waiting' | 'running' | 'finished';
  readonly score: {
    readonly right: number;
    readonly asked: number;
    readonly madeUp: number;
    readonly atLeast: number;
    readonly verdict: 'passed' | 'failed' | 'too_few_questions' | 'did_not_finish';
    readonly correctedRight: number;
    readonly correctedOf: number;
  } | null;
  readonly problem: string | null;
}
const parsePaper = (v: unknown, p: string): PaperView => {
  const o = obj(v, p);
  return {
    provider: str(o['provider'], `${p}.provider`),
    model: str(o['model'], `${p}.model`),
    status: oneOf(o['status'], `${p}.status`, ['waiting', 'running', 'finished'], 'waiting'),
    score: orNull(o['score'], `${p}.score`, (x, q) => {
      const s = obj(x, q);
      const h = obj(s['onCorrected'], `${q}.onCorrected`);
      return {
        right: num(s['right'], `${q}.right`),
        asked: num(s['asked'], `${q}.asked`),
        madeUp: num(s['madeUp'], `${q}.madeUp`),
        atLeast: num(s['atLeast'], `${q}.atLeast`),
        verdict: oneOf(s['verdict'], `${q}.verdict`, ['passed', 'failed', 'too_few_questions', 'did_not_finish'], 'did_not_finish'),
        correctedRight: num(h['right'], `${q}.onCorrected.right`),
        correctedOf: num(h['of'], `${q}.onCorrected.of`),
      };
    }),
    problem: optStr(o['problem'], `${p}.problem`) ?? null,
  };
};
export interface ExamsView {
  readonly questions: number;
  readonly corrected: number;
  readonly passMark: number;
  readonly minQuestions: number;
  readonly required: boolean;
  readonly models: readonly PaperView[];
  readonly running: readonly PaperView[] | null;
}
export function parseExams(v: unknown): ExamsView {
  const o = obj(v, 'body');
  const e = obj(o['exam'], 'exam');
  const p = obj(o['policy'], 'policy');
  const going = arr(o['runs'], 'runs')
    .map((x, i) => obj(x, `runs[${i}]`))
    .find((r) => r['status'] === 'running');
  return {
    questions: num(e['questions'], 'exam.questions'),
    corrected: num(e['corrected'], 'exam.corrected'),
    passMark: num(p['passMark'], 'policy.passMark'),
    minQuestions: num(p['minQuestions'], 'policy.minQuestions'),
    required: bool(p['required'], 'policy.required'),
    models: list(o['models'], 'models', parsePaper),
    running: going === undefined ? null : list(going['papers'], 'papers', parsePaper),
  };
}
export interface IndependenceView {
  readonly headline: string;
  readonly keepsRunning: number;
  readonly of: number;
  readonly workflows: readonly {
    readonly workflowId: string;
    readonly name: string;
    readonly standing: 'no_model' | 'decided_by_you' | 'can_move' | 'would_wait';
    readonly say: string;
  }[];
}
export function parseIndependence(v: unknown): IndependenceView {
  const o = obj(v, 'body');
  return {
    headline: str(o['headline'], 'headline'),
    keepsRunning: num(o['keepsRunning'], 'keepsRunning'),
    of: num(o['of'], 'of'),
    workflows: list(o['workflows'], 'workflows', (x, p) => {
      const y = obj(x, p);
      return {
        workflowId: str(y['workflowId'], `${p}.workflowId`),
        name: str(y['name'], `${p}.name`),
        standing: oneOf(y['standing'], `${p}.standing`, ['no_model', 'decided_by_you', 'can_move', 'would_wait'], 'would_wait'),
        say: str(y['say'], `${p}.say`),
      };
    }),
  };
}

// ---- promises to pay (ADR 0103) --------------------------------------------------------------------------------------------------------

export const PROMISE_STATES = ['waiting', 'kept', 'late', 'moved', 'broken'] as const;
export type PromiseStateView = (typeof PROMISE_STATES)[number];
export type WordStanding = 'keeps' | 'often_late' | 'too_new';
export interface PromisesView {
  readonly currency: string;
  readonly promises: readonly {
    readonly party: string;
    readonly saidAt: string;
    readonly payBy: string;
    readonly promised: number;
    readonly state: PromiseStateView;
    readonly daysLate: number | null;
    readonly via: 'reply' | 'both_sides' | 'person';
    readonly quote: string | null;
  }[];
  readonly companies: readonly {
    readonly party: string;
    readonly ahead: number;
    readonly standing: WordStanding;
    readonly inWords: string;
  }[];
  readonly ahead: { readonly total: number; readonly keeps: number; readonly oftenLate: number; readonly tooNew: number };
}
export function parsePromises(v: unknown): PromisesView {
  const o = obj(v, 'body');
  const a = obj(o['ahead'], 'ahead');
  return {
    currency: str(o['currency'], 'currency'),
    promises: list(o['promises'], 'promises', (x, p) => {
      const y = obj(x, p);
      return {
        party: str(y['party'], `${p}.party`),
        saidAt: str(y['saidAt'], `${p}.saidAt`),
        payBy: str(y['payBy'], `${p}.payBy`),
        promised: num(y['promised'], `${p}.promised`),
        state: oneOf(y['state'], `${p}.state`, PROMISE_STATES, 'waiting'),
        daysLate: orNull(y['daysLate'], `${p}.daysLate`, num),
        via: oneOf(y['via'], `${p}.via`, ['reply', 'both_sides', 'person'], 'person'),
        quote: optStr(y['quote'], `${p}.quote`) ?? null,
      };
    }),
    companies: list(o['companies'], 'companies', (x, p) => {
      const y = obj(x, p);
      return {
        party: str(y['party'], `${p}.party`),
        ahead: num(y['ahead'], `${p}.ahead`),
        standing: oneOf(y['standing'], `${p}.standing`, ['keeps', 'often_late', 'too_new'], 'too_new'),
        inWords: str(y['inWords'], `${p}.inWords`),
      };
    }),
    ahead: {
      total: num(a['total'], 'ahead.total'),
      keeps: num(a['keeps'], 'ahead.keeps'),
      oftenLate: num(a['oftenLate'], 'ahead.oftenLate'),
      tooNew: num(a['tooNew'], 'ahead.tooNew'),
    },
  };
}

// ---- fair tests (ADR 0104) --------------------------------------------------------------------------------------------------------------

/** One way of following up, as the API takes it. */
export interface WayInput {
  readonly name: string;
  readonly nothing?: true;
  readonly firstAfterDays?: number;
  readonly rechaseAfterDays?: number;
  readonly subject?: string;
  readonly body?: string;
}
const parseWay = (v: unknown, p: string): WayInput => {
  const o = obj(v, p);
  return { name: str(o['name'], `${p}.name`), ...(o['nothing'] === true ? { nothing: true as const } : {}) };
};
export interface OutlookView {
  readonly ready: number;
  readonly aMonth: number;
  readonly running: boolean;
  readonly sizes: readonly { readonly pairs: number; readonly canSpot: number; readonly monthsToFill: number | null }[];
}
export function parseOutlook(v: unknown): OutlookView {
  const o = obj(v, 'body');
  return {
    ready: num(o['ready'], 'ready'),
    aMonth: num(o['aMonth'], 'aMonth'),
    running: o['running'] !== undefined,
    sizes: list(o['sizes'], 'sizes', (x, p) => {
      const y = obj(x, p);
      return {
        pairs: num(y['pairs'], `${p}.pairs`),
        canSpot: num(y['canSpot'], `${p}.canSpot`),
        monthsToFill: orNull(y['monthsToFill'], `${p}.monthsToFill`, num),
      };
    }),
  };
}
export interface FairTestView {
  readonly testId: string;
  readonly ledgerId: string;
  readonly ledgerName: string;
  readonly currency: string;
  readonly status: 'running' | 'finished' | 'stopped';
  readonly startedAt: string;
  readonly ways: { readonly a: WayInput; readonly b: WayInput };
  readonly of: number;
  readonly windowDays: number;
  readonly canSpot: number;
  readonly progress: { readonly joined: number; readonly measured: number; readonly lastDay: string | null } | null;
  readonly stoppedWhy: string | null;
  readonly result: {
    readonly inWords: string;
    readonly verdict: 'a' | 'b' | 'cannot_tell';
    /** How often chance alone would show a difference this large. */
    readonly chance: number;
    readonly a: number;
    readonly b: number;
    readonly extra: { readonly amount: number; readonly low: number; readonly high: number };
    readonly offPlan: number;
  } | null;
  readonly adopted: boolean;
}
export function parseFairTest(v: unknown, p = 'test'): FairTestView {
  const o = obj(v, p);
  const w = obj(o['ways'], `${p}.ways`);
  return {
    testId: str(o['testId'], `${p}.testId`),
    ledgerId: str(o['ledgerId'], `${p}.ledgerId`),
    ledgerName: str(o['ledgerName'], `${p}.ledgerName`),
    currency: str(o['currency'], `${p}.currency`),
    status: oneOf(o['status'], `${p}.status`, ['running', 'finished', 'stopped'], 'stopped'),
    startedAt: str(o['startedAt'], `${p}.startedAt`),
    ways: { a: parseWay(w['a'], `${p}.ways.a`), b: parseWay(w['b'], `${p}.ways.b`) },
    of: num(o['of'], `${p}.of`),
    windowDays: num(o['windowDays'], `${p}.windowDays`),
    canSpot: num(o['canSpot'], `${p}.canSpot`),
    progress: orNull(o['progress'], `${p}.progress`, (x, q) => {
      const y = obj(x, q);
      return {
        joined: num(y['joined'], `${q}.joined`),
        measured: num(y['measured'], `${q}.measured`),
        lastDay: orNull(y['lastDay'], `${q}.lastDay`, str),
      };
    }),
    stoppedWhy: optStr(o['stoppedWhy'], `${p}.stoppedWhy`) ?? null,
    result: orNull(o['result'], `${p}.result`, (x, q) => {
      const y = obj(x, q);
      const c = obj(y['comparison'], `${q}.comparison`);
      const e = obj(c['extra'], `${q}.extra`);
      return {
        inWords: str(y['inWords'], `${q}.inWords`),
        verdict: oneOf(c['verdict'], `${q}.verdict`, ['a', 'b', 'cannot_tell'], 'cannot_tell'),
        chance: num(c['chance'], `${q}.chance`),
        a: num(obj(c['a'], `${q}.a`)['mean'], `${q}.a.mean`),
        b: num(obj(c['b'], `${q}.b`)['mean'], `${q}.b.mean`),
        extra: {
          amount: num(e['amount'], `${q}.extra.amount`),
          low: num(e['low'], `${q}.extra.low`),
          high: num(e['high'], `${q}.extra.high`),
        },
        offPlan: num(y['offPlan'], `${q}.offPlan`),
      };
    }),
    adopted: o['adopted'] !== undefined,
  };
}
export const parseFairTests = (v: unknown): FairTestView[] => list(obj(v, 'body')['tests'], 'tests', parseFairTest);

// ---- earned trust (ADR 0105) -------------------------------------------------------------------------------------------------------------

export interface TrustTermsView {
  readonly parties: readonly string[];
  readonly maxAmount: number;
  readonly maxADay: number;
  readonly oneIn: number;
}
const parseTerms = (v: unknown, p: string): TrustTermsView => {
  const o = obj(v, p);
  return {
    parties: list(o['parties'], `${p}.parties`, str),
    maxAmount: num(o['maxAmount'], `${p}.maxAmount`),
    maxADay: num(o['maxADay'], `${p}.maxADay`),
    oneIn: num(o['oneIn'], `${p}.oneIn`),
  };
};
export interface TrustView {
  readonly needed: number;
  readonly maxDays: number;
  readonly ledgers: readonly {
    readonly ledgerId: string;
    readonly name: string;
    readonly currency: string;
    readonly sendingOn: boolean;
    readonly done: number;
    readonly inARow: number;
    readonly toGo: number;
    readonly lastMistake: { readonly at: string; readonly why: string } | null;
    readonly offer: TrustTermsView | null;
    readonly permissionId: string | null;
  }[];
  readonly permissions: readonly {
    readonly permissionId: string;
    readonly ledgerId: string;
    readonly terms: TrustTermsView & { readonly until: string };
    readonly at: string;
    readonly used: number;
    readonly state: 'on' | 'over' | 'ended';
    readonly ended: { readonly at: string; readonly why: string } | null;
  }[];
}
const parseWhen = (v: unknown, p: string) => {
  const o = obj(v, p);
  return { at: str(o['at'], `${p}.at`), why: str(o['why'], `${p}.why`) };
};
export function parseTrust(v: unknown): TrustView {
  const o = obj(v, 'body');
  return {
    needed: num(o['inARowNeeded'], 'inARowNeeded'),
    maxDays: num(o['maxDays'], 'maxDays'),
    ledgers: list(o['ledgers'], 'ledgers', (x, p) => {
      const y = obj(x, p);
      return {
        ledgerId: str(y['ledgerId'], `${p}.ledgerId`),
        name: str(y['name'], `${p}.name`),
        currency: str(y['currency'], `${p}.currency`),
        sendingOn: bool(y['sendingOn'], `${p}.sendingOn`),
        done: num(y['done'], `${p}.done`),
        inARow: num(y['inARow'], `${p}.inARow`),
        toGo: num(y['toGo'], `${p}.toGo`),
        lastMistake: orNull(y['lastMistake'], `${p}.lastMistake`, parseWhen),
        offer: orNull(y['offer'], `${p}.offer`, parseTerms),
        permissionId: orNull(y['permissionId'], `${p}.permissionId`, str),
      };
    }),
    permissions: list(o['permissions'], 'permissions', (x, p) => {
      const y = obj(x, p);
      return {
        permissionId: str(y['permissionId'], `${p}.permissionId`),
        ledgerId: str(y['ledgerId'], `${p}.ledgerId`),
        terms: { ...parseTerms(y['terms'], `${p}.terms`), until: str(obj(y['terms'], `${p}.terms`)['until'], `${p}.until`) },
        at: str(y['at'], `${p}.at`),
        used: num(y['used'], `${p}.used`),
        state: oneOf(y['state'], `${p}.state`, ['on', 'over', 'ended'], 'ended'),
        ended: orNull(y['ended'], `${p}.ended`, parseWhen),
      };
    }),
  };
}

// ---- proofs for people outside (ADR 0106) --------------------------------------------------------------------------------------------------

export const LINE_STANDINGS = ['they_agree', 'they_promised', 'on_paper', 'our_word', 'they_differ', 'in_dispute'] as const;
export type LineStandingView = (typeof LINE_STANDINGS)[number];
export interface ProofChoicesView {
  readonly currency: string;
  readonly lines: readonly {
    readonly party: string;
    readonly reference: string;
    readonly outstanding: number;
    readonly daysLate: number;
    readonly standing: LineStandingView;
  }[];
}
export function parseProofChoices(v: unknown): ProofChoicesView {
  const o = obj(v, 'body');
  return {
    currency: str(o['currency'], 'currency'),
    lines: list(o['lines'], 'lines', (x, p) => {
      const y = obj(x, p);
      return {
        party: str(y['party'], `${p}.party`),
        reference: str(y['reference'], `${p}.reference`),
        outstanding: num(y['outstanding'], `${p}.outstanding`),
        daysLate: num(y['daysLate'], `${p}.daysLate`),
        standing: oneOf(y['standing'], `${p}.standing`, LINE_STANDINGS, 'our_word'),
      };
    }),
  };
}
export const SINCE = ['stands', 'paid', 'part_paid', 'disputed', 'changed', 'gone'] as const;
export interface ProofView {
  readonly proofId: string;
  readonly heading: string;
  readonly madeFor: string;
  readonly madeAt: string;
  readonly expiresAt: string;
  readonly state: 'open' | 'over' | 'ended';
  readonly currency: string;
  readonly total: number;
  readonly inTheirWords: number;
  readonly lines: number;
  readonly opened: number;
  readonly lastOpenedAt: string | null;
  readonly since: { readonly stillOpen: number; readonly changed: number } | null;
}
export function parseProof(v: unknown, p = 'proof'): ProofView {
  const o = obj(v, p);
  return {
    proofId: str(o['proofId'], `${p}.proofId`),
    heading: str(o['heading'], `${p}.heading`),
    madeFor: str(o['madeFor'], `${p}.madeFor`),
    madeAt: str(o['madeAt'], `${p}.madeAt`),
    expiresAt: str(o['expiresAt'], `${p}.expiresAt`),
    state: oneOf(o['state'], `${p}.state`, ['open', 'over', 'ended'], 'ended'),
    currency: str(o['currency'], `${p}.currency`),
    total: num(o['total'], `${p}.total`),
    inTheirWords: num(o['inTheirWords'], `${p}.inTheirWords`),
    lines: arr(o['lines'], `${p}.lines`).length,
    opened: num(o['opened'], `${p}.opened`),
    lastOpenedAt: orNull(o['lastOpenedAt'], `${p}.lastOpenedAt`, str),
    since: orNull(o['since'], `${p}.since`, (x, q) => {
      const y = obj(x, q);
      return {
        stillOpen: num(y['stillOpen'], `${q}.stillOpen`),
        changed: list(y['lines'], `${q}.lines`, (l, r) => str(obj(l, r)['since'], `${r}.since`)).filter((s) => s !== 'stands').length,
      };
    }),
  };
}
export const parseProofs = (v: unknown): ProofView[] => list(obj(v, 'body')['proofs'], 'proofs', parseProof);
export interface FileView {
  readonly name: string;
  readonly html: string;
}
const parseFile = (v: unknown, p: string): FileView => ({
  name: str(obj(v, p)['name'], `${p}.name`),
  html: str(obj(v, p)['html'], `${p}.html`),
});
export const parseProofMade = (v: unknown): { readonly proof: ProofView; readonly link: LinkView; readonly file: FileView } => {
  const o = obj(v, 'body');
  return { proof: parseProof(o['proof']), link: parseLink(o['link'], 'link'), file: parseFile(o['file'], 'file') };
};
export const parseProofLink = (v: unknown): LinkView => parseLink(obj(v, 'body')['link'], 'link');

// ---- looking back (ADR 0107) ----------------------------------------------------------------------------------------------------------------

export interface PastAnswerView {
  readonly caseId: string;
  readonly at: string;
  readonly workflow: string;
  readonly fields: readonly (readonly [string, string])[];
  readonly then: string;
  readonly now: string;
  readonly why: string;
  readonly approvedWithRun: boolean;
}
export interface LookBackView {
  readonly answers: number;
  readonly since: string | null;
  readonly total: number;
  readonly found: readonly PastAnswerView[];
}
export function parseLookBack(v: unknown): LookBackView {
  const o = obj(v, 'body');
  const l = obj(o['looked'], 'looked');
  const said = (x: unknown, p: string) =>
    pairs(x, p)
      .map(([, y]) => y)
      .filter((y) => y !== '')
      .join(', ') || 'nothing';
  return {
    answers: num(l['answers'], 'looked.answers'),
    since: orNull(l['since'], 'looked.since', str),
    total: num(o['total'], 'total'),
    found: list(o['found'], 'found', (x, p) => {
      const y = obj(x, p);
      return {
        caseId: str(y['caseId'], `${p}.caseId`),
        at: str(y['at'], `${p}.at`),
        workflow: str(y['workflow'], `${p}.workflow`),
        fields: pairs(y['fields'], `${p}.fields`),
        then: said(y['then'], `${p}.then`),
        now: said(y['now'], `${p}.now`),
        why: str(y['why'], `${p}.why`),
        approvedWithRun: y['was'] === 'approved_with_run',
      };
    }),
  };
}

// ---- leaving with everything (ADR 0108) -------------------------------------------------------------------------------------------------------

export interface TakeoutView {
  readonly answers: number;
  readonly rules: number;
  readonly tables: readonly { readonly name: string; readonly rows: number }[];
}
export function parseTakeout(v: unknown): TakeoutView {
  const o = obj(v, 'body');
  return {
    answers: num(o['answers'], 'answers'),
    rules: num(o['rules'], 'rules'),
    tables: list(o['tables'], 'tables', (x, p) => ({
      name: str(obj(x, p)['name'], `${p}.name`),
      rows: num(obj(x, p)['rows'], `${p}.rows`),
    })),
  };
}
export const parseTakeoutFile = (v: unknown): FileView => parseFile(obj(v, 'body')['file'], 'file');
