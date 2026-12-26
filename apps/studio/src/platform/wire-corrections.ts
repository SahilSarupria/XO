/**
 * X8 — what an XO decided on each row of a run (with the answers a correction may give instead), the corrections people made, and
 * the next version XO proposes from them, as Studio reads them.
 */
import { arr, bool, num, obj, optStr, str, strArr } from './wire';

export interface RowDecision {
  /** The workflow step that decided (what a correction names). */
  readonly use: string;
  readonly step: string;
  /** `name@version` of the XO that decided. */
  readonly xo: string;
  readonly decided: boolean;
  readonly withheld?: string;
  /** The answer in words, when the XO decided. */
  readonly said?: string;
  readonly because: readonly string[];
  readonly facts: Readonly<Record<string, string>>;
}

export interface DecidedRow {
  readonly row: number;
  readonly label: string;
  readonly decisions: readonly RowDecision[];
}

export interface RunDecisionsView {
  readonly rows: readonly DecidedRow[];
  /** For each step that decided, the answers its decision gives. */
  readonly answers: Readonly<Record<string, readonly string[]>>;
  readonly total: number;
  readonly next?: number;
}

const strRecord = (v: unknown, at: string): Record<string, string> =>
  Object.fromEntries(Object.entries(obj(v, at)).map(([k, x]) => [k, str(x, `${at}.${k}`)]));

export function parseRunDecisions(v: unknown): RunDecisionsView {
  const b = obj(v, 'body');
  const answers = b['answers'] === undefined ? {} : obj(b['answers'], 'answers');
  const next = b['next'] === undefined ? undefined : num(b['next'], 'next');
  return {
    rows: arr(b['rows'], 'rows').map((x, i) => {
      const r = obj(x, `rows[${i}]`);
      return {
        row: num(r['row'], `rows[${i}].row`),
        label: str(r['label'], `rows[${i}].label`),
        decisions: arr(r['decisions'] ?? [], `rows[${i}].decisions`).map((y, j) => {
          const at = `rows[${i}].decisions[${j}]`;
          const d = obj(y, at);
          const withheld = optStr(d['withheld'], `${at}.withheld`);
          const said = optStr(d['said'], `${at}.said`);
          return {
            use: str(d['use'], `${at}.use`),
            step: str(d['step'], `${at}.step`),
            xo: str(d['xo'], `${at}.xo`),
            decided: bool(d['decided'], `${at}.decided`),
            ...(withheld !== undefined ? { withheld } : {}),
            ...(said !== undefined ? { said } : {}),
            because: d['because'] === undefined ? [] : strArr(d['because'], `${at}.because`),
            facts: d['facts'] === undefined ? {} : strRecord(d['facts'], `${at}.facts`),
          };
        }),
      };
    }),
    answers: Object.fromEntries(Object.entries(answers).map(([k, x]) => [k, strArr(x, `answers.${k}`)])),
    total: num(b['total'], 'total'),
    ...(next !== undefined ? { next } : {}),
  };
}

export interface CorrectionMade {
  readonly correctionId: string;
  readonly xo: string;
  readonly was: string;
  readonly shouldBe: string;
}

export function parseOverride(v: unknown): { overridden: number; correction?: CorrectionMade } {
  const b = obj(v, 'body');
  const c = b['correction'] === undefined ? undefined : obj(b['correction'], 'correction');
  return {
    overridden: num(b['overridden'], 'overridden'),
    ...(c !== undefined
      ? {
          correction: {
            correctionId: str(c['correctionId'], 'correction.correctionId'),
            xo: str(c['xo'], 'correction.xo'),
            was: str(c['was'], 'correction.was'),
            shouldBe: str(c['shouldBe'], 'correction.shouldBe'),
          },
        }
      : {}),
  };
}

export interface Score {
  readonly passed: number;
  readonly total: number;
}

export interface ProposedChange {
  readonly at: string;
  readonly when: string;
  readonly answered: string;
  readonly corrections: number;
  readonly saidInstead: Readonly<Record<string, number>>;
  readonly proposal?: readonly { readonly text: string; readonly depth: number }[];
  readonly unresolved?: string;
}

export interface NextVersionView {
  readonly package: string;
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly treeId: string;
  readonly proposes: boolean;
  readonly corrections: { readonly total: number; readonly used: number; readonly alreadyRight: number };
  readonly changes: readonly ProposedChange[];
  readonly tests: { readonly before: Score; readonly after: Score };
  readonly correctionsRight: { readonly before: Score; readonly after: Score };
}

const score = (v: unknown, at: string): Score => {
  const o = obj(v, at);
  return { passed: num(o['passed'], `${at}.passed`), total: num(o['total'], `${at}.total`) };
};
const pair = (v: unknown, at: string) => {
  const o = obj(v, at);
  return { before: score(o['before'], `${at}.before`), after: score(o['after'], `${at}.after`) };
};

export function parseNextVersion(v: unknown, at = 'proposal'): NextVersionView {
  const p = obj(v, at);
  const c = obj(p['corrections'], `${at}.corrections`);
  return {
    package: str(p['package'], `${at}.package`),
    fromVersion: str(p['fromVersion'], `${at}.fromVersion`),
    toVersion: str(p['toVersion'], `${at}.toVersion`),
    treeId: str(p['treeId'], `${at}.treeId`),
    proposes: bool(p['proposes'], `${at}.proposes`),
    corrections: {
      total: num(c['total'], `${at}.corrections.total`),
      used: num(c['used'], `${at}.corrections.used`),
      alreadyRight: num(c['alreadyRight'], `${at}.corrections.alreadyRight`),
    },
    changes: arr(p['changes'], `${at}.changes`).map((x, i) => {
      const ch = obj(x, `${at}.changes[${i}]`);
      const k = `${at}.changes[${i}]`;
      const unresolved = optStr(ch['unresolved'], `${k}.unresolved`);
      const said = obj(ch['saidInstead'], `${k}.saidInstead`);
      return {
        at: str(ch['at'], `${k}.at`),
        when: str(ch['when'], `${k}.when`),
        answered: str(ch['answered'], `${k}.answered`),
        corrections: num(ch['corrections'], `${k}.corrections`),
        saidInstead: Object.fromEntries(Object.entries(said).map(([o, n]) => [o, num(n, `${k}.saidInstead.${o}`)])),
        ...(ch['proposal'] !== undefined
          ? {
              proposal: arr(ch['proposal'], `${k}.proposal`).map((y, j) => {
                const l = obj(y, `${k}.proposal[${j}]`);
                return { text: str(l['text'], `${k}.proposal[${j}].text`), depth: num(l['depth'], `${k}.proposal[${j}].depth`) };
              }),
            }
          : {}),
        ...(unresolved !== undefined ? { unresolved } : {}),
      };
    }),
    tests: pair(p['tests'], `${at}.tests`),
    correctionsRight: pair(p['correctionsRight'], `${at}.correctionsRight`),
  };
}

export function parseNextVersions(v: unknown): { name: string; version: string; days: number; proposals: NextVersionView[] } {
  const b = obj(v, 'body');
  return {
    name: str(b['name'], 'name'),
    version: str(b['version'], 'version'),
    days: num(b['days'], 'days'),
    proposals: arr(b['proposals'], 'proposals').map((x, i) => parseNextVersion(x, `proposals[${i}]`)),
  };
}

export function parseNextVersionDraft(v: unknown): { draftId: string; name: string; version: string } {
  const b = obj(v, 'body');
  return { draftId: str(b['draftId'], 'draftId'), name: str(b['name'], 'name'), version: str(b['version'], 'version') };
}
