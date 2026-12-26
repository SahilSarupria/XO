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
  | 'prove'
  | 'ask_agreed'
  | 'due_date'
  | 'own_word'
  | 'company';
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
  'ask_agreed',
  'due_date',
  'own_word',
  'company',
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
  /** ADR 0114: the firm it was taken from. */
  readonly from: string | null;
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
      from: orNull(y['from'], `${p}.from`, (x, q) => str(obj(x, q)['firm'], `${q}.firm`)),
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

// ---- what was agreed (ADR 0109) -----------------------------------------------------------------------------------------------------

export type AgreedBasis =
  | { readonly kind: 'document'; readonly sourceId: string; readonly quote: string }
  | { readonly kind: 'history'; readonly lines: number; readonly of: number }
  | { readonly kind: 'said'; readonly note: string | null };
export interface AgreedTermView {
  readonly termId: string;
  readonly party: string;
  readonly rate: number;
  readonly per: 'percent' | 'each';
  readonly from: string;
  readonly until: string | null;
  readonly startsWith: string | null;
  readonly basis: AgreedBasis;
  readonly document: string | null;
  readonly withdrawnAt: string | null;
}
export interface AgreedLineView {
  readonly reference: string;
  readonly finding: string;
  readonly asked: number;
  readonly got: number;
  readonly agreed: number | null;
  readonly missing: number;
  readonly tooMuch: number;
  readonly why: string;
}
export interface AgreedPartyView {
  readonly party: string;
  readonly lines: number;
  readonly missing: number;
  readonly missingLines: number;
  readonly tooMuch: number;
  readonly tooMuchLines: number;
  readonly cannotTell: number;
  readonly doubts: readonly { readonly why: string; readonly lines: number }[];
  readonly canWrite: boolean;
  readonly asked: {
    readonly caseId: string;
    readonly status: string;
    readonly next: string;
    readonly letter: { readonly draftId: string; readonly to: readonly string[]; readonly subject: string; readonly body: string } | null;
  } | null;
  readonly held: readonly AgreedLineView[];
}
export interface AgreedLedgerView {
  readonly ledgerId: string;
  readonly name: string;
  readonly currency: string;
  readonly sendingOn: boolean;
  readonly lines: number;
  readonly checked: number;
  readonly missing: number;
  readonly tooMuch: number;
  readonly parties: readonly AgreedPartyView[];
}
export interface RateSuggestion {
  readonly ledgerId: string;
  readonly party: string;
  readonly rate: number;
  readonly from: string;
  readonly until: string | null;
  readonly lines: number;
  readonly of: number;
}
export interface AgreedView {
  readonly terms: readonly AgreedTermView[];
  readonly ledgers: readonly AgreedLedgerView[];
  readonly suggestions: readonly RateSuggestion[];
}
/** A rate as Studio gives it to be kept. */
export interface NewTerm {
  readonly party: string;
  readonly rate: number;
  readonly per?: 'percent' | 'each';
  readonly from: string;
  readonly until?: string;
  readonly startsWith?: string;
  readonly basis?:
    | { readonly kind: 'document'; readonly sourceId: string; readonly quote: string }
    | { readonly kind: 'history'; readonly lines: number; readonly of: number };
}
function parseBasisView(v: unknown, p: string): AgreedBasis {
  const o = obj(v, p);
  if (o['kind'] === 'document')
    return { kind: 'document', sourceId: str(o['sourceId'], `${p}.sourceId`), quote: str(o['quote'], `${p}.quote`) };
  if (o['kind'] === 'history') return { kind: 'history', lines: num(o['lines'], `${p}.lines`), of: num(o['of'], `${p}.of`) };
  return { kind: 'said', note: optStr(o['note'], `${p}.note`) ?? null };
}
export function parseAgreed(v: unknown): AgreedView {
  const o = obj(v, 'agreements');
  return {
    terms: list(o['terms'], 'terms', (x, p): AgreedTermView => {
      const t = obj(x, p);
      return {
        termId: str(t['termId'], `${p}.termId`),
        party: str(t['party'], `${p}.party`),
        rate: num(t['rate'], `${p}.rate`),
        per: oneOf(t['per'], `${p}.per`, ['percent', 'each'], 'percent'),
        from: str(t['from'], `${p}.from`),
        until: optStr(t['until'], `${p}.until`) ?? null,
        startsWith: optStr(t['startsWith'], `${p}.startsWith`) ?? null,
        basis: parseBasisView(t['basis'], `${p}.basis`),
        document: optStr(t['document'], `${p}.document`) ?? null,
        withdrawnAt: orNull(t['withdrawn'], `${p}.withdrawn`, (w, q) => str(obj(w, q)['at'], `${q}.at`)),
      };
    }),
    ledgers: list(o['ledgers'], 'ledgers', (x, p): AgreedLedgerView => {
      const l = obj(x, p);
      return {
        ledgerId: str(l['ledgerId'], `${p}.ledgerId`),
        name: str(l['name'], `${p}.name`),
        currency: str(l['currency'], `${p}.currency`),
        sendingOn: bool(l['sendingOn'], `${p}.sendingOn`),
        lines: num(l['lines'], `${p}.lines`),
        checked: num(l['checked'], `${p}.checked`),
        missing: num(l['missing'], `${p}.missing`),
        tooMuch: num(l['tooMuch'], `${p}.tooMuch`),
        parties: list(l['parties'], `${p}.parties`, (y, q): AgreedPartyView => {
          const a = obj(y, q);
          return {
            party: str(a['party'], `${q}.party`),
            lines: num(a['lines'], `${q}.lines`),
            missing: num(a['missing'], `${q}.missing`),
            missingLines: num(a['missingLines'], `${q}.missingLines`),
            tooMuch: num(a['tooMuch'], `${q}.tooMuch`),
            tooMuchLines: num(a['tooMuchLines'], `${q}.tooMuchLines`),
            cannotTell: num(a['cannotTell'], `${q}.cannotTell`),
            doubts: list(a['doubts'], `${q}.doubts`, (d, r) => ({
              why: str(obj(d, r)['why'], `${r}.why`),
              lines: num(obj(d, r)['lines'], `${r}.lines`),
            })),
            canWrite: bool(a['canWrite'], `${q}.canWrite`),
            asked: orNull(a['asked'], `${q}.asked`, (k, r) => {
              const c = obj(k, r);
              return {
                caseId: str(c['caseId'], `${r}.caseId`),
                status: str(c['status'], `${r}.status`),
                next: str(c['next'], `${r}.next`),
                letter: orNull(c['letter'], `${r}.letter`, (e, s) => {
                  const f = obj(e, s);
                  return {
                    draftId: str(f['draftId'], `${s}.draftId`),
                    to: list(f['to'], `${s}.to`, str),
                    subject: str(f['subject'], `${s}.subject`),
                    body: str(f['body'], `${s}.body`),
                  };
                }),
              };
            }),
            held: list(a['held'], `${q}.held`, (h, r): AgreedLineView => {
              const c = obj(h, r);
              return {
                reference: str(c['reference'], `${r}.reference`),
                finding: str(c['finding'], `${r}.finding`),
                asked: num(c['asked'], `${r}.asked`),
                got: num(c['got'], `${r}.got`),
                agreed: orNull(c['agreed'], `${r}.agreed`, num),
                missing: num(c['missing'], `${r}.missing`),
                tooMuch: num(c['tooMuch'], `${r}.tooMuch`),
                why: str(c['why'], `${r}.why`),
              };
            }),
          };
        }),
      };
    }),
    suggestions: list(o['suggestions'], 'suggestions', (x, p): RateSuggestion => {
      const s = obj(x, p);
      return {
        ledgerId: str(s['ledgerId'], `${p}.ledgerId`),
        party: str(s['party'], `${p}.party`),
        rate: num(s['rate'], `${p}.rate`),
        from: str(s['from'], `${p}.from`),
        until: optStr(s['until'], `${p}.until`) ?? null,
        lines: num(s['lines'], `${p}.lines`),
        of: num(s['of'], `${p}.of`),
      };
    }),
  };
}
export interface RateSaidView {
  readonly rate: number;
  readonly quote: string;
}
export const parseRatesSaid = (v: unknown): RateSaidView[] =>
  list(obj(v, 'body')['rates'], 'rates', (x, p) => ({
    rate: num(obj(x, p)['rate'], `${p}.rate`),
    quote: str(obj(x, p)['quote'], `${p}.quote`),
  }));

// ---- what rests on one person, and handing it over (ADR 0110) ------------------------------------------------------------------------

/** A person as this caller may see them: a name only for who manages the workspace. */
export interface CalledView {
  readonly me: boolean;
  readonly here: boolean;
  readonly name: string | null;
}
export const parseCalled = (v: unknown, p: string): CalledView => {
  const o = obj(v, p);
  return { me: bool(o['me'], `${p}.me`), here: bool(o['here'], `${p}.here`), name: orNull(o['name'], `${p}.name`, str) };
};
export interface NoteView {
  readonly text: string;
  readonly at: string;
  readonly by: CalledView;
  readonly before: number;
}
const parseNote = (v: unknown, p: string): NoteView | null =>
  orNull(v, p, (x, q) => {
    const o = obj(x, q);
    return {
      text: str(o['text'], `${q}.text`),
      at: str(o['at'], `${q}.at`),
      by: parseCalled(o['by'], `${q}.by`),
      before: num(o['before'], `${q}.before`),
    };
  });
export type RestsOn = 'shared' | 'one_person' | 'nobody_here';
export interface SubjectView {
  readonly id: string;
  readonly kind: 'company' | 'question';
  readonly label: string;
  readonly times: number;
  readonly last: string;
  readonly restsOn: RestsOn;
  readonly onMe: boolean;
  readonly who: readonly CalledView[];
  readonly note: NoteView | null;
  readonly noteIsOld: boolean;
  readonly atRisk: boolean;
}
export interface KnowHowView {
  readonly manages: boolean;
  readonly minTimes: number;
  readonly subjects: readonly SubjectView[];
  readonly members: readonly { readonly id: string; readonly name: string; readonly me: boolean }[];
}
const REST = ['shared', 'one_person', 'nobody_here'] as const;
export function parseKnowHow(v: unknown): KnowHowView {
  const o = obj(v, 'know-how');
  return {
    manages: bool(o['manages'], 'manages'),
    minTimes: num(o['minTimes'], 'minTimes'),
    subjects: list(o['subjects'], 'subjects', (x, p): SubjectView => {
      const s = obj(x, p);
      return {
        id: str(s['id'], `${p}.id`),
        kind: oneOf(s['kind'], `${p}.kind`, ['company', 'question'], 'company'),
        label: str(s['label'], `${p}.label`),
        times: num(s['times'], `${p}.times`),
        last: str(s['last'], `${p}.last`),
        restsOn: oneOf(s['restsOn'], `${p}.restsOn`, REST, 'shared'),
        onMe: bool(s['onMe'], `${p}.onMe`),
        who: list(s['who'], `${p}.who`, parseCalled),
        note: parseNote(s['note'], `${p}.note`),
        noteIsOld: bool(s['noteIsOld'], `${p}.noteIsOld`),
        atRisk: bool(s['atRisk'], `${p}.atRisk`),
      };
    }),
    members: list(o['members'], 'members', (x, p) => {
      const m = obj(x, p);
      return { id: str(m['id'], `${p}.id`), name: str(m['name'], `${p}.name`), me: bool(m['me'], `${p}.me`) };
    }),
  };
}
export interface CompanyNoteView {
  readonly restsOn: RestsOn | null;
  readonly onMe: boolean;
  readonly note: NoteView | null;
}
export function parseCompanyNote(v: unknown): CompanyNoteView {
  const o = obj(v, 'note');
  return {
    restsOn: orNull(o['restsOn'], 'restsOn', (x, p) => oneOf(x, p, REST, 'shared')),
    onMe: bool(o['onMe'], 'onMe'),
    note: parseNote(o['note'], 'note'),
  };
}
export type HandedHow = 'note' | 'taken' | 'given_again' | 'ended' | 'not_needed';
export interface HandoverItemView {
  readonly id: string;
  readonly kind: 'know_how' | 'permission' | 'goal' | 'due_date' | 'own_word';
  readonly label: string;
  readonly why: string;
  readonly done: { readonly at: string; readonly how: HandedHow; readonly by: CalledView | null } | null;
}
export interface HandoverView {
  readonly handoverId: string;
  readonly person: CalledView;
  readonly lastDay: string | null;
  readonly closedAt: string | null;
  readonly left: number;
  readonly items: readonly HandoverItemView[];
}
function parseHandover(v: unknown, p: string): HandoverView {
  const h = obj(v, p);
  return {
    handoverId: str(h['handoverId'], `${p}.handoverId`),
    person: parseCalled(h['person'], `${p}.person`),
    lastDay: orNull(h['lastDay'], `${p}.lastDay`, str),
    closedAt: orNull(h['closedAt'], `${p}.closedAt`, str),
    left: num(h['left'], `${p}.left`),
    items: list(h['items'], `${p}.items`, (x, q): HandoverItemView => {
      const i = obj(x, q);
      return {
        id: str(i['id'], `${q}.id`),
        kind: oneOf(i['kind'], `${q}.kind`, ['know_how', 'permission', 'goal', 'due_date', 'own_word'], 'know_how'),
        label: str(i['label'], `${q}.label`),
        why: str(i['why'], `${q}.why`),
        done: orNull(i['done'], `${q}.done`, (d, r) => {
          const y = obj(d, r);
          return {
            at: str(y['at'], `${r}.at`),
            how: oneOf(y['how'], `${r}.how`, ['note', 'taken', 'given_again', 'ended', 'not_needed'], 'not_needed'),
            by: orNull(y['by'], `${r}.by`, parseCalled),
          };
        }),
      };
    }),
  };
}
export const parseHandovers = (v: unknown): HandoverView[] => list(obj(v, 'body')['handovers'], 'handovers', parseHandover);
export const parseOneHandover = (v: unknown): HandoverView => parseHandover(obj(v, 'body')['handover'], 'handover');

// ---- what it brought in (ADR 0111) ----------------------------------------------------------------------------------------------------

export interface ResultLineView {
  readonly id: string;
  readonly kind: 'found' | 'caused' | 'given_back';
  readonly label: string;
  readonly amount: number;
  readonly currency: string;
  readonly how: string;
  readonly said: { readonly say: 'accepted' | 'struck_out'; readonly why: string | null } | null;
}
export interface FeeView {
  readonly sharePercent: number;
  readonly capAMonth: number;
  readonly currency: string;
}
export interface ResultMonthView {
  readonly month: string;
  readonly state: 'open' | 'to_accept' | 'closed';
  readonly lines: readonly ResultLineView[];
  readonly totals: readonly { readonly currency: string; readonly shown: number; readonly accepted: number; readonly undecided: number }[];
  readonly notCounted: readonly { readonly label: string; readonly amount: number; readonly currency: string; readonly why: string }[];
  readonly fee: { readonly amount: number; readonly capped: boolean } | null;
  readonly closedAt: string | null;
}
export interface ResultsView {
  readonly months: readonly ResultMonthView[];
  readonly waiting: readonly { readonly currency: string; readonly amount: number; readonly lines: number }[];
  readonly fee: FeeView | null;
}
function parseResultMonth(v: unknown, p: string): ResultMonthView {
  const m = obj(v, p);
  return {
    month: str(m['month'], `${p}.month`),
    state: oneOf(m['state'], `${p}.state`, ['open', 'to_accept', 'closed'], 'open'),
    lines: list(m['lines'], `${p}.lines`, (x, q): ResultLineView => {
      const l = obj(x, q);
      return {
        id: str(l['id'], `${q}.id`),
        kind: oneOf(l['kind'], `${q}.kind`, ['found', 'caused', 'given_back'], 'found'),
        label: str(l['label'], `${q}.label`),
        amount: num(l['amount'], `${q}.amount`),
        currency: str(l['currency'], `${q}.currency`),
        how: str(l['how'], `${q}.how`),
        said: orNull(l['said'], `${q}.said`, (s, r) => {
          const y = obj(s, r);
          return { say: oneOf(y['say'], `${r}.say`, ['accepted', 'struck_out'], 'struck_out'), why: optStr(y['why'], `${r}.why`) ?? null };
        }),
      };
    }),
    totals: list(m['totals'], `${p}.totals`, (x, q) => {
      const t = obj(x, q);
      return {
        currency: str(t['currency'], `${q}.currency`),
        shown: num(t['shown'], `${q}.shown`),
        accepted: num(t['accepted'], `${q}.accepted`),
        undecided: num(t['undecided'], `${q}.undecided`),
      };
    }),
    notCounted: list(m['notCounted'], `${p}.notCounted`, (x, q) => {
      const n = obj(x, q);
      return {
        label: str(n['label'], `${q}.label`),
        amount: num(n['amount'], `${q}.amount`),
        currency: str(n['currency'], `${q}.currency`),
        why: str(n['why'], `${q}.why`),
      };
    }),
    fee: orNull(m['fee'], `${p}.fee`, (f, q) => ({
      amount: num(obj(f, q)['amount'], `${q}.amount`),
      capped: bool(obj(f, q)['capped'], `${q}.capped`),
    })),
    closedAt: orNull(m['closed'], `${p}.closed`, (c, q) => str(obj(c, q)['at'], `${q}.at`)),
  };
}
export function parseBroughtIn(v: unknown): ResultsView {
  const o = obj(v, 'results');
  return {
    months: list(o['months'], 'months', parseResultMonth),
    waiting: list(o['waiting'], 'waiting', (x, p) => {
      const w = obj(x, p);
      return {
        currency: str(w['currency'], `${p}.currency`),
        amount: num(w['amount'], `${p}.amount`),
        lines: num(w['lines'], `${p}.lines`),
      };
    }),
    fee: orNull(o['fee'], 'fee', (f, p) => {
      const t = obj(f, p);
      return {
        sharePercent: num(t['sharePercent'], `${p}.sharePercent`),
        capAMonth: num(t['capAMonth'], `${p}.capAMonth`),
        currency: str(t['currency'], `${p}.currency`),
      };
    }),
  };
}

// ---- work that comes back, and firms and clients (ADR 0112 to 0114) ----------------------------------------------------------------

export type EveryView = 'month' | 'quarter' | 'half_year' | 'year' | 'once';
const EVERY = ['month', 'quarter', 'half_year', 'year', 'once'] as const;
export interface DutyTermsView {
  readonly title: string;
  readonly every: EveryView;
  readonly due: { readonly day: number; readonly monthsAfter: number } | null;
  readonly on: string | null;
  readonly yearStarts: number | null;
  readonly from: string;
  readonly until: string | null;
  /** The words the document that shows it was done must hold; null when a person's word is enough. */
  readonly document: readonly string[] | null;
  readonly note: string | null;
}
function parseDutyTerms(v: unknown, p: string): DutyTermsView {
  const t = obj(v, p);
  const by = obj(t['shownBy'], `${p}.shownBy`);
  return {
    title: str(t['title'], `${p}.title`),
    every: oneOf(t['every'], `${p}.every`, EVERY, 'once'),
    due: orNull(t['due'], `${p}.due`, (x, q) => {
      const d = obj(x, q);
      return { day: num(d['day'], `${q}.day`), monthsAfter: num(d['monthsAfter'], `${q}.monthsAfter`) };
    }),
    on: orNull(t['on'], `${p}.on`, str),
    yearStarts: orNull(t['yearStarts'], `${p}.yearStarts`, num),
    from: str(t['from'], `${p}.from`),
    until: orNull(t['until'], `${p}.until`, str),
    document: by['kind'] === 'document' ? list(by['words'], `${p}.shownBy.words`, str) : null,
    note: orNull(t['note'], `${p}.note`, str),
  };
}
export type OccurrenceState = 'done' | 'done_late' | 'not_needed' | 'late' | 'due_soon' | 'ahead';
export interface OccurrenceView {
  readonly period: string;
  readonly first: string;
  readonly last: string;
  readonly due: string;
  readonly state: OccurrenceState;
  readonly days: number;
  readonly moved: { readonly to: string; readonly why: string } | null;
  readonly notNeeded: string | null;
  readonly done: { readonly on: string; readonly document: string | null; readonly note: string | null } | null;
}
export interface KeptView {
  readonly times: number;
  readonly onTime: number;
  readonly doneLate: number;
  readonly stillLate: number;
}
const parseKept = (v: unknown, p: string): KeptView => {
  const k = obj(v, p);
  return {
    times: num(k['times'], `${p}.times`),
    onTime: num(k['onTime'], `${p}.onTime`),
    doneLate: num(k['doneLate'], `${p}.doneLate`),
    stillLate: num(k['stillLate'], `${p}.stillLate`),
  };
};
export interface DutyView {
  readonly dutyId: string;
  readonly terms: DutyTermsView;
  readonly keptBy: CalledView;
  /** The firm it was taken from. */
  readonly from: string | null;
  readonly endedAt: string | null;
  readonly kept: KeptView;
  readonly occurrences: readonly OccurrenceView[];
}
function parseDutyView(v: unknown, p: string): DutyView {
  const d = obj(v, p);
  return {
    dutyId: str(d['dutyId'], `${p}.dutyId`),
    terms: parseDutyTerms(d['terms'], `${p}.terms`),
    keptBy: parseCalled(d['keptBy'], `${p}.keptBy`),
    from: orNull(d['from'], `${p}.from`, str),
    endedAt: orNull(d['endedAt'], `${p}.endedAt`, str),
    kept: parseKept(d['kept'], `${p}.kept`),
    occurrences: list(d['occurrences'], `${p}.occurrences`, (x, q): OccurrenceView => {
      const o = obj(x, q);
      return {
        period: str(o['period'], `${q}.period`),
        first: str(o['first'], `${q}.first`),
        last: str(o['last'], `${q}.last`),
        due: str(o['due'], `${q}.due`),
        state: oneOf(o['state'], `${q}.state`, ['done', 'done_late', 'not_needed', 'late', 'due_soon', 'ahead'], 'ahead'),
        days: num(o['days'], `${q}.days`),
        moved: orNull(o['moved'], `${q}.moved`, (m, r) => {
          const y = obj(m, r);
          return { to: str(y['to'], `${r}.to`), why: str(y['why'], `${r}.why`) };
        }),
        notNeeded: orNull(o['notNeeded'], `${q}.notNeeded`, str),
        done: orNull(o['done'], `${q}.done`, (m, r) => {
          const y = obj(m, r);
          return {
            on: str(y['on'], `${r}.on`),
            document: orNull(y['document'], `${r}.document`, str),
            note: orNull(y['note'], `${r}.note`, str),
          };
        }),
      };
    }),
  };
}
export const parseDuties = (v: unknown): DutyView[] => list(obj(v, 'body')['duties'], 'duties', parseDutyView);
export interface DueMineView {
  readonly dutyId: string;
  readonly title: string;
  readonly period: string;
  readonly due: string;
  readonly days: number;
  /** Whose it is, when it is not the reader's. */
  readonly with: { readonly name: string | null; readonly here: boolean } | null;
}
export interface MineView {
  readonly late: readonly DueMineView[];
  readonly soon: readonly DueMineView[];
  readonly clients: { readonly late: number; readonly clients: number } | null;
}
export function parseMine(v: unknown): MineView {
  const o = obj(v, 'body');
  const one = (x: unknown, p: string): DueMineView => {
    const d = obj(x, p);
    return {
      dutyId: str(d['dutyId'], `${p}.dutyId`),
      title: str(d['title'], `${p}.title`),
      period: str(d['period'], `${p}.period`),
      due: str(d['due'], `${p}.due`),
      days: num(d['days'], `${p}.days`),
      with: orNull(d['with'], `${p}.with`, (w, q) => {
        const y = obj(w, q);
        return { name: orNull(y['name'], `${q}.name`, str), here: bool(y['here'], `${q}.here`) };
      }),
    };
  };
  return {
    late: list(o['late'], 'late', one),
    soon: list(o['soon'], 'soon', one),
    clients: orNull(o['clients'], 'clients', (x, p) => {
      const c = obj(x, p);
      return { late: num(c['late'], `${p}.late`), clients: num(c['clients'], `${p}.clients`) };
    }),
  };
}
export const parseOneDuty = (v: unknown): DutyView => parseDutyView(obj(v, 'body')['duty'], 'duty');
/** What a due date is written with: here, and in a firm's method. */
export interface NewDuty {
  readonly title: string;
  readonly every: EveryView;
  readonly due?: { readonly day: number; readonly monthsAfter: number };
  readonly on?: string;
  readonly yearStarts?: number;
  readonly from?: string;
  readonly document?: boolean;
  readonly words?: readonly string[];
  readonly note?: string;
}

/** Whether this workspace is a firm, and the firms it let in. */
export interface PracticeHereView {
  readonly firm: string | null;
  readonly letIn: readonly { readonly linkId: string; readonly firm: string }[];
}
export function parsePracticeHere(v: unknown): PracticeHereView {
  const o = obj(v, 'body');
  return {
    firm: orNull(o['firm'], 'firm', str),
    letIn: list(o['letIn'], 'letIn', (x, p) => {
      const l = obj(x, p);
      return { linkId: str(l['linkId'], `${p}.linkId`), firm: str(l['firm'], `${p}.firm`) };
    }),
  };
}
export type MethodPartView =
  | { readonly itemId: string; readonly kind: 'duty'; readonly duty: DutyTermsView }
  | { readonly itemId: string; readonly kind: 'lesson'; readonly question: string; readonly inWords: string };
function parsePart(v: unknown, p: string): MethodPartView {
  const i = obj(v, p);
  const itemId = str(i['itemId'], `${p}.itemId`);
  return i['kind'] === 'lesson'
    ? { itemId, kind: 'lesson', question: str(i['question'], `${p}.question`), inWords: str(i['inWords'], `${p}.inWords`) }
    : { itemId, kind: 'duty', duty: parseDutyTerms(i['duty'], `${p}.duty`) };
}
export interface DueSeenView {
  readonly itemId: string;
  readonly title: string;
  readonly period: string;
  readonly due: string;
  readonly days: number;
}
const parseDueSeen = (v: unknown, p: string): DueSeenView => {
  const d = obj(v, p);
  return {
    itemId: str(d['itemId'], `${p}.itemId`),
    title: str(d['title'], `${p}.title`),
    period: str(d['period'], `${p}.period`),
    due: str(d['due'], `${p}.due`),
    days: num(d['days'], `${p}.days`),
  };
};
/** What a firm sees of one client: the client is shown the same. */
export interface SeenView {
  readonly late: readonly DueSeenView[];
  readonly soon: readonly DueSeenView[];
  readonly kept: KeptView;
  readonly lessons: { readonly inUse: number; readonly stopped: number };
  readonly waiting: number;
}
function parseSeen(v: unknown, p: string): SeenView {
  const o = obj(v, p);
  const l = obj(o['lessons'], `${p}.lessons`);
  return {
    late: list(o['late'], `${p}.late`, parseDueSeen),
    soon: list(o['soon'], `${p}.soon`, parseDueSeen),
    kept: parseKept(o['kept'], `${p}.kept`),
    lessons: { inUse: num(l['inUse'], `${p}.lessons.inUse`), stopped: num(l['stopped'], `${p}.lessons.stopped`) },
    waiting: num(o['waiting'], `${p}.waiting`),
  };
}
export interface ClientView extends SeenView {
  readonly linkId: string;
  readonly name: string;
  readonly state: 'invited' | 'code_over' | 'in' | 'ended';
  readonly since: string | null;
  readonly workspaceId: string | null;
}
export interface PracticeView {
  readonly name: string;
  readonly items: readonly (MethodPartView & {
    readonly clients: { readonly taken: number; readonly left: number; readonly waiting: number; readonly stopped: number };
  })[];
  readonly sent: readonly {
    readonly lessonId: string;
    readonly from: string;
    readonly at: string;
    readonly question: string;
    readonly inWords: string;
    readonly covers: number;
  }[];
  readonly clients: readonly ClientView[];
}
export function parsePractice(v: unknown): PracticeView | null {
  return orNull(obj(v, 'body')['practice'], 'practice', (x, p) => {
    const o = obj(x, p);
    return {
      name: str(o['name'], `${p}.name`),
      items: list(o['items'], `${p}.items`, (i, q) => {
        const c = obj(obj(i, q)['clients'], `${q}.clients`);
        return {
          ...parsePart(i, q),
          clients: {
            taken: num(c['taken'], `${q}.clients.taken`),
            left: num(c['left'], `${q}.clients.left`),
            waiting: num(c['waiting'], `${q}.clients.waiting`),
            stopped: num(c['stopped'], `${q}.clients.stopped`),
          },
        };
      }),
      sent: list(o['sent'], `${p}.sent`, (i, q) => {
        const s = obj(i, q);
        return {
          lessonId: str(s['lessonId'], `${q}.lessonId`),
          from: str(s['from'], `${q}.from`),
          at: str(s['at'], `${q}.at`),
          question: str(s['question'], `${q}.question`),
          inWords: str(s['inWords'], `${q}.inWords`),
          covers: num(s['covers'], `${q}.covers`),
        };
      }),
      clients: list(o['clients'], `${p}.clients`, (i, q): ClientView => {
        const c = obj(i, q);
        return {
          ...parseSeen(i, q),
          linkId: str(c['linkId'], `${q}.linkId`),
          name: str(c['name'], `${q}.name`),
          state: oneOf(c['state'], `${q}.state`, ['invited', 'code_over', 'in', 'ended'], 'ended'),
          since: orNull(c['since'], `${q}.since`, str),
          workspaceId: orNull(c['workspaceId'], `${q}.workspaceId`, str),
        };
      }),
    };
  });
}
export interface InvitedView {
  readonly name: string;
  readonly code: string;
  readonly expiresAt: string;
}
export function parseInvited(v: unknown): InvitedView {
  const o = obj(v, 'body');
  return { name: str(o['name'], 'name'), code: str(o['code'], 'code'), expiresAt: str(o['expiresAt'], 'expiresAt') };
}
export interface LookView {
  readonly firm: string;
  readonly callsYou: string;
  readonly dueDates: number;
  readonly lessons: number;
  readonly sees: readonly string[];
  readonly doesNotSee: string;
}
export function parseLook(v: unknown): LookView {
  const o = obj(v, 'body');
  return {
    firm: str(o['firm'], 'firm'),
    callsYou: str(o['callsYou'], 'callsYou'),
    dueDates: num(o['dueDates'], 'dueDates'),
    lessons: num(o['lessons'], 'lessons'),
    sees: list(o['sees'], 'sees', str),
    doesNotSee: str(o['doesNotSee'], 'doesNotSee'),
  };
}
export type OfferView = MethodPartView & {
  readonly linkId: string;
  readonly firm: string;
  /** It was taken before, and the firm has changed it since. */
  readonly changed: boolean;
  readonly trial: { readonly verdict: 'holds' | 'does_not_hold' | 'not_tried'; readonly inWords: string } | null;
};
export interface AdvisersView {
  readonly sees: readonly string[];
  readonly doesNotSee: string;
  readonly advisers: readonly {
    readonly linkId: string;
    readonly firm: string;
    readonly letInAt: string;
    readonly endedAt: string | null;
    readonly taken: number;
    readonly seesNow: SeenView | null;
  }[];
  readonly offers: readonly OfferView[];
  readonly couldSend: readonly {
    readonly ruleId: string;
    readonly inWords: string;
    readonly texts: readonly string[];
    readonly keeps: readonly string[];
  }[];
}
export function parseAdvisers(v: unknown): AdvisersView {
  const o = obj(v, 'body');
  return {
    sees: list(o['sees'], 'sees', str),
    doesNotSee: str(o['doesNotSee'], 'doesNotSee'),
    advisers: list(o['advisers'], 'advisers', (x, p) => {
      const a = obj(x, p);
      return {
        linkId: str(a['linkId'], `${p}.linkId`),
        firm: str(a['firm'], `${p}.firm`),
        letInAt: str(a['letInAt'], `${p}.letInAt`),
        endedAt: orNull(a['endedAt'], `${p}.endedAt`, str),
        taken: num(a['taken'], `${p}.taken`),
        seesNow: orNull(a['seesNow'], `${p}.seesNow`, parseSeen),
      };
    }),
    offers: list(o['offers'], 'offers', (x, p): OfferView => {
      const a = obj(x, p);
      return {
        ...parsePart(x, p),
        linkId: str(a['linkId'], `${p}.linkId`),
        firm: str(a['firm'], `${p}.firm`),
        changed: bool(a['changed'], `${p}.changed`),
        trial: orNull(a['trial'], `${p}.trial`, (t, q) => {
          const y = obj(t, q);
          return {
            verdict: oneOf(y['verdict'], `${q}.verdict`, ['holds', 'does_not_hold', 'not_tried'], 'not_tried'),
            inWords: str(y['inWords'], `${q}.inWords`),
          };
        }),
      };
    }),
    couldSend: list(o['couldSend'], 'couldSend', (x, p) => {
      const r = obj(x, p);
      return {
        ruleId: str(r['ruleId'], `${p}.ruleId`),
        inWords: str(r['inWords'], `${p}.inWords`),
        texts: list(r['texts'], `${p}.texts`, str),
        keeps: list(r['keeps'], `${p}.keeps`, str),
      };
    }),
  };
}

// ---- exceptions with their reasons, and one page for each company (ADR 0115 to 0117) ---------------------------------------------------

export type FactsView = readonly { readonly name: string; readonly value: string }[];
const parseFacts = (v: unknown, p: string): FactsView =>
  Object.entries(obj(v, p)).map(([name, x]) => ({
    name: name.replace(/_/g, ' ').trim(),
    value: x === true ? 'yes' : x === false ? 'no' : String(x),
  }));
export interface DecisionView {
  readonly decisionId: string;
  readonly said: 'go_ahead' | 'no';
  readonly why: string;
  readonly at: string;
  readonly by: CalledView;
  readonly facts: FactsView;
  readonly company: string | null;
  readonly rule: string | null;
  readonly label: string | null;
  readonly workflow: string | null;
  readonly until: string | null;
  readonly takenBack: boolean;
}
function parseDecision(v: unknown, p: string): DecisionView {
  const o = obj(v, p);
  return {
    decisionId: str(o['decisionId'], `${p}.decisionId`),
    said: oneOf(o['said'], `${p}.said`, ['go_ahead', 'no'], 'no'),
    why: str(o['why'], `${p}.why`),
    at: str(o['at'], `${p}.at`),
    by: parseCalled(o['by'], `${p}.by`),
    facts: parseFacts(o['facts'], `${p}.facts`),
    company: orNull(o['company'], `${p}.company`, str),
    rule: orNull(o['rule'], `${p}.rule`, str),
    label: orNull(o['label'], `${p}.label`, str),
    workflow: orNull(o['workflow'], `${p}.workflow`, str),
    until: orNull(o['until'], `${p}.until`, str),
    takenBack: o['takenBack'] !== null && o['takenBack'] !== undefined,
  };
}
export interface TrackRecordView {
  readonly times: number;
  readonly wentAhead: number;
  readonly refused: number;
}
const parseRecord = (v: unknown, p: string): TrackRecordView => {
  const o = obj(v, p);
  return {
    times: num(o['times'], `${p}.times`),
    wentAhead: num(o['wentAhead'], `${p}.wentAhead`),
    refused: num(o['refused'], `${p}.refused`),
  };
};
export interface WaitingRowView {
  readonly rule: string;
  readonly because: string;
  readonly row: string;
  readonly runId: string;
  readonly at: string;
  readonly label: string;
  readonly workflowId: string;
  readonly workflow: string;
  readonly step: string;
  readonly facts: FactsView;
  /** What the rule needs and the row does not say. */
  readonly missing: readonly string[];
  readonly company: string | null;
  readonly record: TrackRecordView;
  readonly before: readonly (DecisionView & { readonly sameCompany: boolean })[];
}
export interface RuleRecordView {
  readonly policyId: string;
  readonly name: string;
  readonly inWords: string;
  readonly record: TrackRecordView;
  readonly better: { readonly when: string; readonly inWords: string; readonly notAsked: number; readonly stillAsked: number } | null;
}
export interface RuleDecisionsView {
  readonly days: number;
  readonly waiting: readonly WaitingRowView[];
  readonly decisions: readonly DecisionView[];
  readonly rules: readonly RuleRecordView[];
}
export function parseRuleDecisions(v: unknown): RuleDecisionsView {
  const o = obj(v, 'body');
  return {
    days: num(o['days'], 'days'),
    waiting: list(o['waiting'], 'waiting', (x, p): WaitingRowView => {
      const w = obj(x, p);
      return {
        rule: str(w['rule'], `${p}.rule`),
        because: str(w['because'], `${p}.because`),
        row: str(w['row'], `${p}.row`),
        runId: str(w['runId'], `${p}.runId`),
        at: str(w['at'], `${p}.at`),
        label: str(w['label'], `${p}.label`),
        workflowId: str(w['workflowId'], `${p}.workflowId`),
        workflow: str(w['workflow'], `${p}.workflow`),
        step: str(w['step'], `${p}.step`),
        facts: parseFacts(w['facts'], `${p}.facts`),
        missing: list(w['missing'], `${p}.missing`, str).map((n) => n.replace(/_/g, ' ')),
        company: orNull(w['company'], `${p}.company`, str),
        record: parseRecord(w['record'], `${p}.record`),
        before: list(w['before'], `${p}.before`, (y, q) => ({
          ...parseDecision(y, q),
          sameCompany: bool(obj(y, q)['sameCompany'], `${q}.sameCompany`),
        })),
      };
    }),
    decisions: list(o['decisions'], 'decisions', parseDecision),
    rules: list(o['rules'], 'rules', (x, p): RuleRecordView => {
      const r = obj(x, p);
      return {
        policyId: str(r['policyId'], `${p}.policyId`),
        name: str(r['name'], `${p}.name`),
        inWords: str(r['inWords'], `${p}.inWords`),
        record: parseRecord(r['record'], `${p}.record`),
        better: orNull(r['better'], `${p}.better`, (y, q) => {
          const b = obj(y, q);
          return {
            when: str(b['when'], `${q}.when`),
            inWords: str(b['inWords'], `${q}.inWords`),
            notAsked: num(b['notAsked'], `${q}.notAsked`),
            stillAsked: num(b['stillAsked'], `${q}.stillAsked`),
          };
        }),
      };
    }),
  };
}

export interface CompanyRowView {
  readonly companyId: string;
  readonly company: string;
  readonly overdue: readonly { readonly currency: string; readonly amount: number }[];
  readonly accountChanged: boolean;
}
export interface CompaniesView {
  readonly companies: readonly CompanyRowView[];
  /** Papers that name an account and could not be put down to one company. */
  readonly unsure: number;
}
export function parseCompanies(v: unknown): CompaniesView {
  const o = obj(v, 'body');
  return {
    companies: list(o['companies'], 'companies', (x, p): CompanyRowView => {
      const c = obj(x, p);
      return {
        companyId: str(c['companyId'], `${p}.companyId`),
        company: str(c['company'], `${p}.company`),
        overdue: list(c['overdue'], `${p}.overdue`, (y, q) => {
          const a = obj(y, q);
          return { currency: str(a['currency'], `${q}.currency`), amount: num(a['amount'], `${q}.amount`) };
        }),
        accountChanged: bool(c['accountChanged'], `${p}.accountChanged`),
      };
    }),
    unsure: num(o['unsure'], 'unsure'),
  };
}
export interface CompanyAttentionView {
  readonly accounts: readonly {
    readonly companyId: string;
    readonly company: string;
    readonly shown: string;
    readonly was: string | null;
  }[];
  readonly rows: number;
  /** ADR 0118 to 0120: what other companies asked, what we said we would do, and whose work stopped. */
  readonly questions: readonly { readonly company: string; readonly at: string }[];
  readonly words: { readonly late: readonly NearWordView[]; readonly soon: readonly NearWordView[] };
  readonly quiet: readonly QuietRowView[];
  /** ADR 0121: what assistants suggested the team remember. */
  readonly toRemember: number;
  /** ADR 0126: lines something here says otherwise than, or whose day has passed. */
  readonly inDoubt: number;
  /** ADR 0124: work XO has been right in often enough, and work where two results differ. */
  readonly sides: { readonly ready: readonly string[]; readonly toSay: readonly string[] };
  /** ADR 0127: finished documents with figures that are not true any more, and those an assistant handed over. */
  readonly finished: {
    readonly wrong: readonly { readonly title: string; readonly docId: string; readonly figures: number }[];
    readonly waiting: number;
  };
  /** ADR 0128: subscriptions to decide about soon. */
  readonly renewing: readonly { readonly name: string; readonly decideBy: string }[];
}
export interface NearWordView {
  readonly wordId: string;
  readonly company: string;
  readonly what: string;
  readonly by: string;
  readonly days: number;
  readonly with: { readonly name: string | null; readonly here: boolean } | null;
}
const parseNearWord = (v: unknown, p: string): NearWordView => {
  const w = obj(v, p);
  return {
    wordId: str(w['wordId'], `${p}.wordId`),
    company: str(w['company'], `${p}.company`),
    what: str(w['what'], `${p}.what`),
    by: str(w['by'], `${p}.by`),
    days: num(w['days'], `${p}.days`),
    with: orNull(w['with'], `${p}.with`, (x, q) => ({
      name: orNull(obj(x, q)['name'], `${q}.name`, str),
      here: bool(obj(x, q)['here'], `${q}.here`),
    })),
  };
};
export function parseCompanyAttention(v: unknown): CompanyAttentionView {
  const o = obj(v, 'body');
  return {
    accounts: list(o['accounts'], 'accounts', (x, p) => {
      const a = obj(x, p);
      return {
        companyId: str(a['companyId'], `${p}.companyId`),
        company: str(a['company'], `${p}.company`),
        shown: str(a['shown'], `${p}.shown`),
        was: orNull(a['was'], `${p}.was`, str),
      };
    }),
    rows: num(o['rows'], 'rows'),
    questions: list(o['questions'], 'questions', (x, p) => ({
      company: str(obj(x, p)['company'], `${p}.company`),
      at: str(obj(x, p)['at'], `${p}.at`),
    })),
    words: {
      late: list(obj(o['words'], 'words')['late'], 'words.late', parseNearWord),
      soon: list(obj(o['words'], 'words')['soon'], 'words.soon', parseNearWord),
    },
    quiet: list(o['quiet'], 'quiet', parseQuietRow),
    toRemember: o['toRemember'] === undefined ? 0 : num(o['toRemember'], 'toRemember'),
    inDoubt: o['inDoubt'] === undefined ? 0 : num(o['inDoubt'], 'inDoubt'),
    sides:
      o['sides'] === undefined
        ? { ready: [], toSay: [] }
        : {
            ready: list(obj(o['sides'], 'sides')['ready'], 'sides.ready', str),
            toSay: list(obj(o['sides'], 'sides')['toSay'], 'sides.toSay', str),
          },
    finished:
      o['finished'] === undefined
        ? { wrong: [], waiting: 0 }
        : {
            wrong: list(obj(o['finished'], 'finished')['wrong'], 'finished.wrong', (x, p) => ({
              title: str(obj(x, p)['title'], `${p}.title`),
              docId: str(obj(x, p)['docId'], `${p}.docId`),
              figures: num(obj(x, p)['figures'], `${p}.figures`),
            })),
            waiting: num(obj(o['finished'], 'finished')['waiting'], 'finished.waiting'),
          },
    renewing:
      o['renewing'] === undefined
        ? []
        : list(o['renewing'], 'renewing', (x, p) => ({
            name: str(obj(x, p)['name'], `${p}.name`),
            decideBy: str(obj(x, p)['decideBy'], `${p}.decideBy`),
          })),
  };
}
/** One thing to know before talking to a company: its kind, and what the sentence needs. */
export interface KnowView {
  readonly kind: string;
  readonly text: Readonly<Record<string, string>>;
  readonly number: Readonly<Record<string, number>>;
}
const parseKnow = (v: unknown, p: string): KnowView => {
  const o = obj(v, p);
  const entries = Object.entries(o).filter(([k]) => k !== 'kind');
  return {
    kind: str(o['kind'], `${p}.kind`),
    text: Object.fromEntries(
      entries.flatMap(([k, x]) => (typeof x === 'string' || typeof x === 'boolean' ? [[k, String(x)] as const] : [])),
    ),
    number: Object.fromEntries(entries.flatMap(([k, x]) => (typeof x === 'number' ? [[k, x] as const] : []))),
  };
};
export type AccountStateView = 'first' | 'new' | 'confirmed' | 'old' | 'refused';
export type HowView = 'rang' | 'met' | 'paid_before';
export interface AccountView {
  readonly accountId: string;
  readonly shown: string;
  readonly bank: string | null;
  readonly state: AccountStateView;
  readonly firstSeen: string;
  readonly again: boolean;
  readonly papers: readonly { readonly at: string; readonly name: string }[];
  readonly settled: { readonly how: string | null; readonly with: string | null; readonly at: string; readonly by: CalledView } | null;
}
export interface CompanyPageView {
  readonly companyId: string;
  readonly company: string;
  readonly know: readonly KnowView[];
  readonly owes: readonly {
    readonly ledgerId: string;
    readonly ledger: string;
    readonly currency: string;
    readonly open: number;
    readonly overdue: number;
    readonly lines: number;
  }[];
  readonly word: readonly { readonly ledger: string; readonly inWords: string; readonly finished: number }[];
  readonly rates: readonly { readonly rate: number; readonly per: string; readonly from: string; readonly startsWith: string | null }[];
  readonly accounts: readonly AccountView[];
  readonly theirWord: readonly { readonly shown: string; readonly at: string }[];
  readonly exceptions: readonly DecisionView[];
  readonly happened: readonly {
    readonly at: string;
    readonly kind: string;
    readonly amount: number | null;
    readonly currency: string | null;
    readonly text: string | null;
  }[];
  readonly onMe: boolean;
  readonly restsOn: string | null;
  readonly note: NoteView | null;
}
export function parseCompanyPage(v: unknown): CompanyPageView {
  const o = obj(v, 'body');
  const who = obj(o['who'], 'who');
  return {
    companyId: str(o['companyId'], 'companyId'),
    company: str(o['company'], 'company'),
    know: list(o['know'], 'know', parseKnow),
    owes: list(o['owes'], 'owes', (x, p) => {
      const w = obj(x, p);
      return {
        ledgerId: str(w['ledgerId'], `${p}.ledgerId`),
        ledger: str(w['ledger'], `${p}.ledger`),
        currency: str(w['currency'], `${p}.currency`),
        open: num(w['open'], `${p}.open`),
        overdue: num(w['overdue'], `${p}.overdue`),
        lines: num(w['lines'], `${p}.lines`),
      };
    }),
    word: list(o['word'], 'word', (x, p) => {
      const w = obj(x, p);
      return {
        ledger: str(w['ledger'], `${p}.ledger`),
        inWords: str(w['inWords'], `${p}.inWords`),
        finished: num(w['finished'], `${p}.finished`),
      };
    }),
    rates: list(o['rates'], 'rates', (x, p) => {
      const r = obj(x, p);
      return {
        rate: num(r['rate'], `${p}.rate`),
        per: str(r['per'], `${p}.per`),
        from: str(r['from'], `${p}.from`),
        startsWith: orNull(r['startsWith'], `${p}.startsWith`, str),
      };
    }),
    accounts: list(o['accounts'], 'accounts', (x, p): AccountView => {
      const a = obj(x, p);
      return {
        accountId: str(a['accountId'], `${p}.accountId`),
        shown: str(a['shown'], `${p}.shown`),
        bank: orNull(a['bank'], `${p}.bank`, str),
        state: oneOf(a['state'], `${p}.state`, ['first', 'new', 'confirmed', 'old', 'refused'], 'new'),
        firstSeen: str(a['firstSeen'], `${p}.firstSeen`),
        again: bool(a['again'], `${p}.again`),
        papers: list(a['papers'], `${p}.papers`, (y, q) => {
          const d = obj(y, q);
          return { at: str(d['at'], `${q}.at`), name: str(d['name'], `${q}.name`) };
        }),
        settled: orNull(a['settled'], `${p}.settled`, (y, q) => {
          const s = obj(y, q);
          return {
            how: orNull(s['how'], `${q}.how`, str),
            with: orNull(s['with'], `${q}.with`, str),
            at: str(s['at'], `${q}.at`),
            by: parseCalled(s['by'], `${q}.by`),
          };
        }),
      };
    }),
    theirWord: list(o['theirWord'], 'theirWord', (x, p) => {
      const w = obj(x, p);
      return { shown: str(w['shown'], `${p}.shown`), at: str(w['at'], `${p}.at`) };
    }),
    exceptions: list(o['exceptions'], 'exceptions', parseDecision),
    happened: list(o['happened'], 'happened', (x, p) => {
      const h = obj(x, p);
      return {
        at: str(h['at'], `${p}.at`),
        kind: str(h['kind'], `${p}.kind`),
        amount: orNull(h['amount'], `${p}.amount`, num),
        currency: orNull(h['currency'], `${p}.currency`, str),
        text: orNull(h['text'], `${p}.text`, str),
      };
    }),
    onMe: bool(who['onMe'], 'who.onMe'),
    restsOn: orNull(who['restsOn'], 'who.restsOn', str),
    note: parseNote(o['note'], 'note'),
  };
}
export interface OwnAccountsView {
  readonly accounts: readonly { readonly digest: string; readonly shown: string; readonly bank: string | null; readonly at: string }[];
  readonly told: readonly string[];
}
export function parseOwnAccounts(v: unknown): OwnAccountsView {
  const o = obj(v, 'body');
  return {
    accounts: list(o['accounts'], 'accounts', (x, p) => {
      const a = obj(x, p);
      return {
        digest: str(a['digest'], `${p}.digest`),
        shown: str(a['shown'], `${p}.shown`),
        bank: orNull(a['bank'], `${p}.bank`, str),
        at: str(a['at'], `${p}.at`),
      };
    }),
    told: list(o['told'], 'told', str),
  };
}

// ---- ADR 0118 to 0120: questions from outside, what we said we would do, and companies whose work stopped ----
export type DeskKind = 'answers' | 'open' | 'received' | 'account' | 'letters' | 'rate' | 'word';
export const DESK_KINDS: readonly DeskKind[] = ['answers', 'open', 'received', 'account', 'letters', 'rate', 'word'];
export interface DeskQuestionView {
  readonly questionId: string;
  readonly company: string;
  readonly who: string | null;
  readonly text: string;
  readonly at: string;
  readonly via: 'page' | 'assistant';
  readonly answer: { readonly text: string; readonly at: string; readonly by: CalledView } | null;
}
export interface DeskLinkView {
  readonly linkId: string;
  readonly company: string;
  readonly kinds: readonly DeskKind[];
  readonly endsAt: string;
  readonly state: 'on' | 'over' | 'ended';
  /** By month, how often it asked XO, and how often a person. */
  readonly months: readonly { readonly month: string; readonly xo: number; readonly person: number }[];
  readonly last: { readonly at: string; readonly via: 'page' | 'assistant' } | null;
}
export interface DeskView {
  readonly canBeAsked: readonly { readonly kind: DeskKind; readonly title: string }[];
  readonly answers: readonly { readonly answerId: string; readonly question: string; readonly answer: string; readonly at: string }[];
  readonly links: readonly DeskLinkView[];
  readonly waiting: readonly DeskQuestionView[];
  readonly answered: readonly DeskQuestionView[];
}
const parseDeskQuestion = (v: unknown, p: string): DeskQuestionView => {
  const q = obj(v, p);
  return {
    questionId: str(q['questionId'], `${p}.questionId`),
    company: str(q['company'], `${p}.company`),
    who: orNull(q['who'], `${p}.who`, str),
    text: str(q['text'], `${p}.text`),
    at: str(q['at'], `${p}.at`),
    via: oneOf(q['via'], `${p}.via`, ['page', 'assistant'], 'page'),
    answer: orNull(q['answer'], `${p}.answer`, (y, z) => {
      const a = obj(y, z);
      return { text: str(a['text'], `${z}.text`), at: str(a['at'], `${z}.at`), by: parseCalled(a['by'], `${z}.by`) };
    }),
  };
};
export function parseDesk(v: unknown): DeskView {
  const o = obj(v, 'body');
  return {
    canBeAsked: list(o['canBeAsked'], 'canBeAsked', (x, p) => {
      const k = obj(x, p);
      return { kind: oneOf(k['kind'], `${p}.kind`, DESK_KINDS, 'answers'), title: str(k['title'], `${p}.title`) };
    }),
    answers: list(o['answers'], 'answers', (x, p) => {
      const a = obj(x, p);
      return {
        answerId: str(a['answerId'], `${p}.answerId`),
        question: str(a['question'], `${p}.question`),
        answer: str(a['answer'], `${p}.answer`),
        at: str(a['at'], `${p}.at`),
      };
    }),
    links: list(o['links'], 'links', (x, p): DeskLinkView => {
      const l = obj(x, p);
      const recent = list(l['recent'], `${p}.recent`, (y, q) => {
        const r = obj(y, q);
        return { at: str(r['at'], `${q}.at`), via: oneOf(r['via'], `${q}.via`, ['page', 'assistant'] as const, 'page') };
      });
      return {
        linkId: str(l['linkId'], `${p}.linkId`),
        company: str(l['company'], `${p}.company`),
        kinds: list(l['kinds'], `${p}.kinds`, (k, q) => oneOf(k, q, DESK_KINDS, 'answers')),
        endsAt: str(l['endsAt'], `${p}.endsAt`),
        state: oneOf(l['state'], `${p}.state`, ['on', 'over', 'ended'], 'ended'),
        months: Object.entries(obj(l['asked'], `${p}.asked`))
          .map(([month, m]) => {
            const n = Object.entries(obj(m, `${p}.asked.${month}`)).map(([k, c]) => [k, num(c, `${p}.asked.${month}.${k}`)] as const);
            return {
              month,
              xo: n.filter(([k]) => k !== 'person').reduce((t, [, c]) => t + c, 0),
              person: n.find(([k]) => k === 'person')?.[1] ?? 0,
            };
          })
          .sort((a, b) => b.month.localeCompare(a.month)),
        last: recent[0] ?? null,
      };
    }),
    waiting: list(o['waiting'], 'waiting', parseDeskQuestion),
    answered: list(o['answered'], 'answered', parseDeskQuestion),
  };
}
/** The desk, with an address that is shown this once. */
export const parseDeskAddress = (v: unknown): { readonly desk: DeskView; readonly address: LinkView; readonly linkId: string } => {
  const o = obj(v, 'body');
  return { desk: parseDesk(v), address: parseLink(o['address'], 'address'), linkId: str(o['linkId'], 'linkId') };
};

export type OwnWordState = 'ahead' | 'soon' | 'late' | 'kept' | 'kept_late' | 'dropped';
export interface OwnWordView {
  readonly wordId: string;
  readonly company: string;
  readonly what: string;
  readonly by: string;
  readonly first: string | null;
  readonly state: OwnWordState;
  readonly days: number;
  readonly keptBy: CalledView;
  readonly fromQuestion: boolean;
  readonly doneAt: string | null;
  readonly dropped: string | null;
  readonly note: string | null;
}
export interface OwnWordsView {
  readonly record: { readonly times: number; readonly kept: number };
  readonly words: readonly OwnWordView[];
}
export function parseOwnWords(v: unknown): OwnWordsView {
  const o = obj(v, 'body');
  const r = obj(o['record'], 'record');
  return {
    record: { times: num(r['times'], 'record.times'), kept: num(r['kept'], 'record.kept') },
    words: list(o['words'], 'words', (x, p): OwnWordView => {
      const w = obj(x, p);
      return {
        wordId: str(w['wordId'], `${p}.wordId`),
        company: str(w['company'], `${p}.company`),
        what: str(w['what'], `${p}.what`),
        by: str(w['by'], `${p}.by`),
        first: orNull(w['first'], `${p}.first`, str),
        state: oneOf(w['state'], `${p}.state`, ['ahead', 'soon', 'late', 'kept', 'kept_late', 'dropped'], 'ahead'),
        days: num(w['days'], `${p}.days`),
        keptBy: parseCalled(w['keptBy'], `${p}.keptBy`),
        fromQuestion: bool(w['fromQuestion'], `${p}.fromQuestion`),
        doneAt: orNull(w['doneAt'], `${p}.doneAt`, str),
        dropped: orNull(w['dropped'], `${p}.dropped`, str),
        note: orNull(w['note'], `${p}.note`, str),
      };
    }),
  };
}

export type QuietWhy = 'left' | 'paused' | 'season' | 'other';
export interface QuietRowView {
  readonly companyId: string;
  readonly company: string;
  readonly ledgerId: string;
  readonly ledger: string;
  readonly currency: string;
  readonly last: string;
  readonly every: string | null;
  readonly each: number;
  readonly missed: number;
  readonly lastYearToo: boolean;
}
export interface QuietView {
  readonly quiet: readonly QuietRowView[];
  readonly back: readonly (QuietRowView & { readonly said: string })[];
  readonly watched: number;
  readonly irregular: number;
  readonly tooFew: number;
  readonly why: readonly { readonly company: string; readonly why: QuietWhy; readonly text: string; readonly at: string }[];
}
const parseQuietRow = (v: unknown, p: string): QuietRowView => {
  const x = obj(v, p);
  return {
    companyId: str(x['companyId'], `${p}.companyId`),
    company: str(x['company'], `${p}.company`),
    ledgerId: str(x['ledgerId'], `${p}.ledgerId`),
    ledger: str(x['ledger'], `${p}.ledger`),
    currency: str(x['currency'], `${p}.currency`),
    last: str(x['last'], `${p}.last`),
    every: orNull(x['every'], `${p}.every`, str),
    each: num(x['each'], `${p}.each`),
    missed: num(x['missed'], `${p}.missed`),
    lastYearToo: bool(x['lastYearToo'], `${p}.lastYearToo`),
  };
};
export function parseQuiet(v: unknown): QuietView {
  const o = obj(v, 'body');
  const not = obj(o['notWatched'], 'notWatched');
  return {
    quiet: list(o['quiet'], 'quiet', parseQuietRow),
    back: list(o['back'], 'back', (x, p) => ({
      ...parseQuietRow(x, p),
      said: str(obj(obj(x, p)['said'], `${p}.said`)['text'], `${p}.said.text`),
    })),
    watched: num(o['watched'], 'watched'),
    irregular: num(not['irregular'], 'notWatched.irregular'),
    tooFew: num(not['tooFew'], 'notWatched.tooFew'),
    why: list(o['why'], 'why', (x, p) => {
      const w = obj(x, p);
      return {
        company: str(w['company'], `${p}.company`),
        why: oneOf(w['why'], `${p}.why`, ['left', 'paused', 'season', 'other'], 'other'),
        text: str(w['text'], `${p}.text`),
        at: str(w['at'], `${p}.at`),
      };
    }),
  };
}
