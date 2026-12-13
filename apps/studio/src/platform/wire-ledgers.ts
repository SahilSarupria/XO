/**
 * Phases 1.3–2.3 — what Studio reads about workflow extensions and their ledgers: compositions and their candidates, extensions,
 * the resolved dashboard, exceptions waiting for a person, follow-up cases and improvement suggestions. Parsed strictly where Studio
 * relies on a field, leniently where it only shows one.
 */
import { parseLifecycleSummary, type LifecycleSummary } from './wire-lifecycle';
import { arr, num, obj, optStr, str, strArr } from './wire';
import { parseCoverage, type CoverageView } from './wire-understanding';

type Json = Record<string, unknown>;

/** How XO built a design itself, from the workspace's documents (ADR 0080): what it compares, and why. */
export interface ConstructionView {
  readonly reference: string;
  readonly reported: string;
  readonly key: { readonly reference: string; readonly reported: string };
  readonly amount: { readonly reference: string; readonly reported: string };
  readonly party?: string;
  readonly evidence: readonly string[];
  readonly overruled: readonly string[];
  /** What the data could not settle; approving needs them acknowledged. */
  readonly warnings: readonly string[];
  readonly amountVerified: boolean;
  readonly unused: readonly string[];
  readonly notConstructed: readonly string[];
  /** A constructed ledger (ADR 0081): when items fall due, when money came in, and who chasers would go to. */
  readonly ledger?: {
    readonly due: string;
    readonly receivedDate: string;
    readonly parties: number;
    readonly contacts: readonly { readonly party: string; readonly addresses: readonly string[] }[];
  };
}
export interface CandidateView {
  readonly digest: string;
  readonly from: 'pattern' | 'variant' | 'model' | 'constructed';
  readonly construction?: ConstructionView;
  readonly name: string;
  readonly blueprintId: string;
  /** The goal the design was made for, in a person's words. */
  readonly goal?: string;
  /** How far apart two amounts may be and still count as agreeing, in the currency. */
  readonly tolerance?: number;
  readonly currency?: string;
  readonly problems: readonly string[];
  readonly shadow?: {
    readonly correct: number;
    readonly falseMatches: number;
    readonly missed: number;
    readonly unrouted: number;
    readonly eligible: boolean;
  };
}
export interface CompositionView {
  readonly compositionId: string;
  readonly goal: string;
  readonly candidates: readonly CandidateView[];
  readonly modelUnavailable?: string;
  readonly approvedExtensionId?: string;
  /** Workflows already set up that do the same work. */
  readonly existing?: readonly { readonly extensionId: string; readonly name: string }[];
}
function parseConstruction(v: unknown, path: string): ConstructionView | undefined {
  const t = obj(v, path);
  if (t['plan'] === undefined) return undefined;
  const p = obj(t['plan'], `${path}.plan`);
  const pair = (x: unknown, at: string) => {
    const o = obj(x, at);
    return { reference: str(o['reference'], `${at}.reference`), reported: str(o['reported'], `${at}.reported`) };
  };
  const party = optStr(p['party'], `${path}.plan.party`);
  const caps = t['capabilities'] === undefined ? {} : obj(t['capabilities'], `${path}.capabilities`);
  return {
    reference: str(p['reference'], `${path}.plan.reference`),
    reported: str(p['reported'], `${path}.plan.reported`),
    key: pair(p['key'], `${path}.plan.key`),
    amount: pair(p['amount'], `${path}.plan.amount`),
    ...(party !== undefined ? { party } : {}),
    evidence: strArr(p['evidence'] ?? [], `${path}.plan.evidence`),
    overruled: strArr(p['overruled'] ?? [], `${path}.plan.overruled`),
    warnings: strArr(p['warnings'] ?? [], `${path}.plan.warnings`),
    amountVerified: p['amountVerified'] === true,
    unused: strArr(t['unused'] ?? [], `${path}.unused`),
    notConstructed: strArr(caps['notConstructed'] ?? [], `${path}.capabilities.notConstructed`),
    ...(t['kind'] === 'ledger' && t['ledger'] !== undefined ? { ledger: parseLedger(t['ledger'], `${path}.ledger`) } : {}),
  };
}
function parseLedger(v: unknown, path: string): NonNullable<ConstructionView['ledger']> {
  const l = obj(v, path);
  return {
    due: str(l['due'], `${path}.due`),
    receivedDate: str(l['receivedDate'], `${path}.receivedDate`),
    parties: typeof l['parties'] === 'number' ? l['parties'] : 0,
    contacts: arr(l['contacts'] ?? [], `${path}.contacts`).map((x, i) => {
      const c = obj(x, `${path}.contacts[${i}]`);
      return {
        party: str(c['party'], `${path}.contacts[${i}].party`),
        addresses: strArr(c['addresses'], `${path}.contacts[${i}].addresses`),
      };
    }),
  };
}

export function parseComposition(v: unknown): CompositionView {
  const c = obj(obj(v, 'body')['composition'], 'composition');
  const modelUnavailable = optStr(c['modelUnavailable'], 'composition.modelUnavailable');
  const approved = c['approved'] === undefined ? undefined : obj(c['approved'], 'composition.approved');
  return {
    compositionId: str(c['compositionId'], 'composition.compositionId'),
    goal: str(c['goal'], 'composition.goal'),
    candidates: arr(c['candidates'], 'composition.candidates').map((x, i) => {
      const k = obj(x, `candidates[${i}]`);
      const b = obj(k['blueprint'], `candidates[${i}].blueprint`);
      const s = k['shadow'] === undefined ? undefined : obj(k['shadow'], `candidates[${i}].shadow`);
      const from = str(k['from'], `candidates[${i}].from`);
      return {
        digest: str(k['digest'], `candidates[${i}].digest`),
        from: from === 'model' || from === 'variant' || from === 'constructed' ? from : 'pattern',
        ...(k['construction'] !== undefined ? { construction: parseConstruction(k['construction'], `candidates[${i}].construction`) } : {}),
        name: str(b['name'], `candidates[${i}].blueprint.name`),
        blueprintId: str(b['id'], `candidates[${i}].blueprint.id`),
        ...(typeof b['goal'] === 'string' ? { goal: b['goal'] } : {}),
        ...((): { tolerance?: number; currency?: string } => {
          const l = b['ledger'];
          const pol = typeof l === 'object' && l !== null ? (l as Record<string, unknown>)['policy'] : undefined;
          const po = typeof pol === 'object' && pol !== null ? (pol as Record<string, unknown>) : {};
          return {
            ...(typeof po['tolerance'] === 'number' ? { tolerance: po['tolerance'] } : {}),
            ...(typeof po['currency'] === 'string' ? { currency: po['currency'] } : {}),
          };
        })(),
        problems: strArr(k['problems'], `candidates[${i}].problems`),
        ...(s !== undefined
          ? {
              shadow: {
                correct: num(s['correct'], 'shadow.correct'),
                falseMatches: num(s['falseMatches'], 'shadow.falseMatches'),
                missed: num(s['missed'], 'shadow.missed'),
                unrouted: arr(s['unrouted'], 'shadow.unrouted').length,
                eligible: s['eligible'] === true,
              },
            }
          : {}),
      };
    }),
    ...(modelUnavailable !== undefined ? { modelUnavailable } : {}),
    ...(approved !== undefined ? { approvedExtensionId: str(approved['extensionId'], 'approved.extensionId') } : {}),
    ...(Array.isArray(c['existing'])
      ? {
          existing: arr(c['existing'], 'composition.existing').map((x, i) => {
            const e = obj(x, `existing[${i}]`);
            return { extensionId: str(e['extensionId'], 'extensionId'), name: str(e['name'], 'name') };
          }),
        }
      : {}),
  };
}

export interface ExtensionView {
  readonly extensionId: string;
  readonly name: string;
  readonly goal: string;
  readonly ledgerId: string;
  readonly approvedAt: string;
  readonly unrouted: number;
  readonly lastRunAt?: string;
  /** How much of what arrived XO understood (ADR 0079); absent from an older API. */
  readonly coverage?: CoverageView;
  /** ADR 0088: where it is in its lifecycle; absent from an older API (read as live). */
  readonly lifecycle?: LifecycleSummary;
}
export function parseExtensions(v: unknown): ExtensionView[] {
  return arr(obj(v, 'body')['extensions'], 'extensions').map((x, i) => {
    const e = obj(x, `extensions[${i}]`);
    const last = optStr(e['lastRunAt'], `extensions[${i}].lastRunAt`);
    return {
      extensionId: str(e['extensionId'], `extensions[${i}].extensionId`),
      name: str(e['name'], `extensions[${i}].name`),
      goal: typeof e['goal'] === 'string' ? e['goal'] : '',
      ledgerId: str(e['ledgerId'], `extensions[${i}].ledgerId`),
      approvedAt: str(e['approvedAt'], `extensions[${i}].approvedAt`),
      unrouted: Array.isArray(e['unrouted']) ? e['unrouted'].length : 0,
      ...(last !== undefined ? { lastRunAt: last } : {}),
      ...(e['coverage'] !== undefined ? { coverage: parseCoverage(e['coverage'], `extensions[${i}].coverage`) } : {}),
      ...(e['lifecycle'] !== undefined ? { lifecycle: parseLifecycleSummary(e['lifecycle'], `extensions[${i}].lifecycle`) } : {}),
    };
  });
}

export interface RunSummary {
  readonly read: number;
  readonly recorded: number;
  readonly matched: number;
  readonly replies: number;
  readonly unrouted: number;
  readonly casesChanged: number;
  readonly coverage?: CoverageView;
}
export function parseRunSummary(v: unknown): RunSummary {
  const r = obj(v, 'body');
  return {
    ...(r['coverage'] !== undefined ? { coverage: parseCoverage(r['coverage'], 'coverage') } : {}),
    read: num(r['read'], 'read'),
    recorded: num(r['recorded'], 'recorded'),
    matched: num(r['matched'], 'matched'),
    replies: num(r['replies'], 'replies'),
    unrouted: arr(r['unrouted'], 'unrouted').length,
    casesChanged: num(r['casesChanged'], 'casesChanged'),
  };
}

export type TileView =
  | {
      readonly kind: 'metric';
      readonly title: string;
      readonly value: number;
      readonly format: string;
      readonly count: number;
      /** The items behind the number, to open their evidence. */
      readonly itemIds: readonly string[];
    }
  | {
      readonly kind: 'bars';
      readonly title: string;
      readonly format: string;
      readonly bars: readonly { readonly label: string; readonly value: number; readonly itemIds: readonly string[] }[];
    }
  | {
      readonly kind: 'table';
      readonly title: string;
      readonly columns: readonly { readonly field: string; readonly label: string; readonly type: string }[];
      readonly rows: readonly Json[];
      readonly total: number;
    };
export interface DashboardView {
  readonly version: number;
  readonly title: string;
  readonly currency: string;
  readonly roles: readonly { readonly role: string; readonly title: string }[];
  readonly role: string;
  readonly tiles: readonly TileView[];
  /** Set when a workflow feeds the ledger: how much of what arrived it understood (ADR 0079). */
  readonly coverage?: CoverageView;
}
export function parseDashboard(v: unknown): DashboardView {
  const d = obj(v, 'body');
  const view = obj(d['view'], 'view');
  return {
    ...(d['coverage'] !== undefined ? { coverage: parseCoverage(d['coverage'], 'coverage') } : {}),
    version: num(d['version'], 'version'),
    title: str(d['title'], 'title'),
    currency: str(d['currency'], 'currency'),
    roles: arr(d['roles'], 'roles').map((x, i) => {
      const r = obj(x, `roles[${i}]`);
      return { role: str(r['role'], `roles[${i}].role`), title: str(r['title'], `roles[${i}].title`) };
    }),
    role: str(view['role'], 'view.role'),
    tiles: arr(view['tiles'], 'view.tiles').flatMap((x, i): TileView[] => {
      const t = obj(x, `tiles[${i}]`);
      const title = str(t['title'], `tiles[${i}].title`);
      switch (t['kind']) {
        case 'metric':
          return [
            {
              kind: 'metric',
              title,
              value: num(t['value'], 'value'),
              format: str(t['format'], 'format'),
              count: arr(t['itemIds'], 'itemIds').length,
              itemIds: strArr(t['itemIds'], 'itemIds'),
            },
          ];
        case 'bars':
          return [
            {
              kind: 'bars',
              title,
              format: str(t['format'], 'format'),
              bars: arr(t['bars'], 'bars').map((b, j) => {
                const o = obj(b, `bars[${j}]`);
                return {
                  label: str(o['label'], 'label'),
                  value: num(o['value'], 'value'),
                  itemIds: o['itemIds'] === undefined ? [] : strArr(o['itemIds'], 'itemIds'),
                };
              }),
            },
          ];
        case 'table':
          return [
            {
              kind: 'table',
              title,
              columns: arr(t['columns'], 'columns').map((c, j) => {
                const o = obj(c, `columns[${j}]`);
                return { field: str(o['field'], 'field'), label: str(o['label'], 'label'), type: str(o['type'], 'type') };
              }),
              rows: arr(t['rows'], 'rows').map((r, j) => obj(r, `rows[${j}]`)),
              total: num(t['total'], 'total'),
            },
          ];
        default:
          return [];
      }
    }),
  };
}

export interface CaseView {
  readonly caseId: string;
  readonly party: string;
  readonly status: string;
  readonly next: string;
  readonly outstanding: number;
  readonly chasersSent: number;
  /** Drafts waiting for a person to approve and send. */
  readonly awaiting?: readonly ChaserDraft[];
  /** Drafts whose send is in doubt: a person checks the Sent folder. */
  readonly inDoubt?: readonly string[];
  /** Drafts neither waiting nor in doubt: sent (or refused with nothing sent). A sent one can be reported as a wrong email. */
  readonly done?: readonly { readonly draftId: string; readonly subject: string; readonly to: readonly string[] }[];
  /** What the last reply linked to the case said. */
  readonly lastReplyIntent?: string;
  /** A query case: records a reconciliation found differ, asked about in a formal letter. */
  readonly query?: {
    readonly lines: readonly {
      readonly reference: string;
      readonly kind: string;
      readonly expected?: number;
      readonly stated?: number;
      readonly why?: string;
    }[];
    readonly pattern?: string;
  };
}
export function parseCases(v: unknown): CaseView[] {
  return arr(obj(v, 'body')['cases'], 'cases').map((x, i) => {
    const c = obj(x, `cases[${i}]`);
    const waiting = c['awaitingApproval'] === undefined ? undefined : new Set(strArr(c['awaitingApproval'], 'awaitingApproval'));
    const drafts =
      c['drafts'] === undefined
        ? []
        : arr(c['drafts'], 'drafts').map((y, j) => {
            const d = obj(y, `drafts[${j}]`);
            return {
              draftId: str(d['draftId'], 'draftId'),
              to: strArr(d['to'], 'to'),
              subject: str(d['subject'], 'subject'),
              body: str(d['body'], 'body'),
            };
          });
    const query =
      c['kind'] !== 'query'
        ? undefined
        : {
            lines: arr(c['lines'] ?? [], 'lines').map((y, j) => {
              const l = obj(y, `lines[${j}]`);
              const why = optStr(l['why'], 'why');
              return {
                reference: str(l['reference'], 'reference'),
                kind: str(l['kind'], 'kind'),
                ...(typeof l['expected'] === 'number' ? { expected: l['expected'] } : {}),
                ...(typeof l['stated'] === 'number' ? { stated: l['stated'] } : {}),
                ...(why !== undefined ? { why } : {}),
              };
            }),
            ...(typeof c['pattern'] === 'string' ? { pattern: c['pattern'] } : {}),
          };
    return {
      ...(query !== undefined ? { query } : {}),
      ...(waiting !== undefined ? { awaiting: drafts.filter((d) => waiting.has(d.draftId)) } : {}),
      ...(c['inDoubt'] !== undefined ? { inDoubt: strArr(c['inDoubt'], 'inDoubt') } : {}),
      ...(() => {
        const doubt = new Set(c['inDoubt'] === undefined ? [] : strArr(c['inDoubt'], 'inDoubt'));
        const done = drafts
          .filter((d) => !(waiting?.has(d.draftId) ?? false) && !doubt.has(d.draftId))
          .map((d) => ({ draftId: d.draftId, subject: d.subject, to: d.to }));
        return done.length > 0 ? { done } : {};
      })(),
      ...(() => {
        const r = c['lastReply'];
        const intent = typeof r === 'object' && r !== null ? (r as Record<string, unknown>)['intent'] : undefined;
        return typeof intent === 'string' ? { lastReplyIntent: intent } : {};
      })(),
      caseId: str(c['caseId'], 'caseId'),
      party: str(c['party'], 'party'),
      status: str(c['status'], 'status'),
      next: str(c['next'], 'next'),
      outstanding: num(c['outstanding'], 'outstanding'),
      chasersSent: num(c['chasersSent'], 'chasersSent'),
    };
  });
}

export interface ChaserDraft {
  readonly draftId: string;
  readonly to: readonly string[];
  readonly subject: string;
  readonly body: string;
}
export function parseChaserDraft(v: unknown): ChaserDraft {
  const d = obj(obj(v, 'body')['draft'], 'draft');
  return {
    draftId: str(d['draftId'], 'draftId'),
    to: strArr(d['to'], 'to'),
    subject: str(d['subject'], 'subject'),
    body: str(d['body'], 'body'),
  };
}

export interface SuggestionView {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly action: string;
  readonly evidence: readonly string[];
  readonly minutesPerMonth: number;
  readonly basis: string;
  readonly status: 'proposed' | 'adopted' | 'dismissed';
}
export function parseSuggestions(v: unknown): SuggestionView[] {
  return arr(obj(v, 'body')['suggestions'], 'suggestions').map((x, i) => {
    const s = obj(x, `suggestions[${i}]`);
    const saving = obj(s['saving'], 'saving');
    const status = s['status'];
    return {
      id: str(s['id'], 'id'),
      kind: str(s['kind'], 'kind'),
      title: str(s['title'], 'title'),
      action: str(s['action'], 'action'),
      evidence: strArr(s['evidence'], 'evidence'),
      minutesPerMonth: num(saving['minutesPerMonth'], 'saving.minutesPerMonth'),
      basis: str(saving['basis'], 'saving.basis'),
      status: status === 'adopted' || status === 'dismissed' ? status : 'proposed',
    };
  });
}

export interface ExceptionView {
  readonly id: string;
  readonly kind: string;
  readonly detail: string;
  readonly receivedId?: string;
  readonly suggestion?: { readonly why: string; readonly allocations: readonly { readonly expectedId: string; readonly amount: number }[] };
}
export function parseExceptions(v: unknown): ExceptionView[] {
  return arr(obj(v, 'body')['exceptions'], 'exceptions').map((x, i) => {
    const e = obj(x, `exceptions[${i}]`);
    const receivedId = optStr(e['receivedId'], 'receivedId');
    const first = Array.isArray(e['suggestions']) && e['suggestions'].length > 0 ? obj(e['suggestions'][0], 'suggestions[0]') : undefined;
    return {
      id: str(e['id'], 'id'),
      kind: str(e['kind'], 'kind'),
      detail: str(e['detail'], 'detail'),
      ...(receivedId !== undefined ? { receivedId } : {}),
      ...(first !== undefined
        ? {
            suggestion: {
              why: str(first['why'], 'why'),
              allocations: arr(first['allocations'], 'allocations').map((a, j) => {
                const o = obj(a, `allocations[${j}]`);
                return { expectedId: str(o['expectedId'], 'expectedId'), amount: num(o['amount'], 'amount') };
              }),
            },
          }
        : {}),
    };
  });
}

/** The follow-ups with whether approved chasers are sent (off: shadow, drafts stay drafts). */
/** How a ledger follows up: who chasers go to for each party, what they say, and when. Null until a person sets it. */
export interface FollowUpPolicy {
  readonly contacts: Readonly<Record<string, readonly string[]>>;
  readonly subject: string;
  readonly body: string;
  readonly chaseAfterDaysOverdue?: number;
  readonly rechaseAfterDays?: number;
  readonly escalateAfterChasers?: number;
  readonly escalateTo?: string;
}
export interface CaseBoard {
  readonly cases: readonly CaseView[];
  readonly sending: { readonly state: 'on' | 'off'; readonly credentialId?: string };
  /** Undefined when the server did not say; null when no follow-up is set yet. */
  readonly followUp?: FollowUpPolicy | null;
}
export function parseFollowUp(v: unknown): FollowUpPolicy {
  const f = obj(v, 'followUp');
  const contacts: Record<string, readonly string[]> = {};
  for (const [k, x] of Object.entries(obj(f['contacts'] ?? {}, 'followUp.contacts'))) contacts[k] = strArr(x, `followUp.contacts.${k}`);
  const n = (k: string) => (typeof f[k] === 'number' ? { [k]: f[k] as number } : {});
  return {
    contacts,
    subject: str(f['subject'], 'followUp.subject'),
    body: str(f['body'], 'followUp.body'),
    ...n('chaseAfterDaysOverdue'),
    ...n('rechaseAfterDays'),
    ...n('escalateAfterChasers'),
    ...(typeof f['escalateTo'] === 'string' ? { escalateTo: f['escalateTo'] } : {}),
  };
}
export function parseCaseBoard(v: unknown): CaseBoard {
  const s = obj(obj(v, 'body')['sending'] ?? { state: 'off' }, 'sending');
  const credentialId = s['credentialId'] === undefined ? undefined : str(s['credentialId'], 'sending.credentialId');
  const f = obj(v, 'body')['followUp'];
  return {
    cases: parseCases(v),
    sending: { state: s['state'] === 'on' ? 'on' : 'off', ...(credentialId !== undefined ? { credentialId } : {}) },
    ...(f === null ? { followUp: null } : f !== undefined ? { followUp: parseFollowUp(f) } : {}),
  };
}

export interface SendOutcome {
  readonly draftId: string;
  readonly outcome: string;
  readonly why?: string;
}
export function parseSendOutcomes(v: unknown): SendOutcome[] {
  return arr(obj(v, 'body')['outcomes'], 'outcomes').map((x, i) => {
    const o = obj(x, `outcomes[${i}]`);
    return {
      draftId: str(o['draftId'], 'draftId'),
      outcome: str(o['outcome'], 'outcome'),
      ...(typeof o['why'] === 'string' ? { why: o['why'] } : {}),
    };
  });
}

/** One item behind a dashboard number, with why it stands as it does and the documents it came from. */
export interface EvidenceItem {
  readonly id: string;
  readonly side: string;
  readonly reference: string;
  readonly party: string;
  readonly amount: number;
  readonly outstanding: number;
  readonly status: string;
  readonly because: string;
  readonly evidence: readonly { readonly document: string; readonly where?: string; readonly quote?: string }[];
}
export function parseEvidence(v: unknown): EvidenceItem[] {
  return arr(obj(v, 'body')['items'], 'items').map((x, i) => {
    const o = obj(x, `items[${i}]`);
    return {
      id: str(o['id'], 'id'),
      side: str(o['side'], 'side'),
      reference: str(o['reference'], 'reference'),
      party: str(o['party'], 'party'),
      amount: num(o['amount'], 'amount'),
      outstanding: num(o['outstanding'], 'outstanding'),
      status: str(o['status'], 'status'),
      because: str(o['because'], 'because'),
      evidence: arr(o['evidence'], 'evidence').map((e, j) => {
        const ev = obj(e, `evidence[${j}]`);
        return {
          document: str(ev['document'], 'document'),
          ...(typeof ev['where'] === 'string' ? { where: ev['where'] } : {}),
          ...(typeof ev['quote'] === 'string' ? { quote: ev['quote'] } : {}),
        };
      }),
    };
  });
}
