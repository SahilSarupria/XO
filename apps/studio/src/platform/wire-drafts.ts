/**
 * X1 — XOs written in Studio (`/workspaces/{ws}/xo-drafts`), as Studio reads them. A draft's tree is the executable decision-tree
 * form; Studio edits it as structure and sends it back whole.
 */
import { WireParseError, arr, bool, num, obj, optStr, str, strArr } from './wire';

export type PlainValue = string | number | boolean;
export type FactType = 'number' | 'string' | 'boolean';

export interface DraftFact {
  readonly name: string;
  readonly type: FactType;
  readonly description: string;
  readonly enum?: readonly string[];
}

export type DraftStep =
  | {
      readonly type: 'branch';
      readonly test: string;
      readonly then: string;
      readonly else: string;
      readonly rule?: string;
      readonly note?: string;
    }
  | {
      readonly type: 'compute';
      readonly set: Readonly<Record<string, string>>;
      readonly next: string;
      readonly rule?: string;
      readonly note?: string;
    }
  | { readonly type: 'leaf'; readonly output: Readonly<Record<string, PlainValue>>; readonly rule?: string; readonly note?: string };

export interface DraftTree {
  readonly id: string;
  readonly description: string;
  readonly inputs: readonly DraftFact[];
  readonly start: string;
  readonly nodes: Readonly<Record<string, DraftStep>>;
}

export interface DraftContent {
  readonly identity: {
    readonly name: string;
    readonly version: string;
    readonly title: string;
    readonly domain: string;
    readonly description: string;
    readonly scope: readonly string[];
    readonly limitations: readonly string[];
    readonly creatorDid: string;
    readonly sources: readonly { readonly title: string; readonly url?: string }[];
  };
  readonly knowledge: readonly { readonly id: string; readonly label: string; readonly text: string; readonly source: string }[];
  readonly tree: DraftTree;
  readonly safety: readonly { readonly id: string; readonly when: string; readonly action: 'block' | 'warn'; readonly message: string }[];
  readonly examples: readonly {
    readonly id: string;
    readonly input: Readonly<Record<string, PlainValue>>;
    readonly expected: string;
    readonly explanation?: string;
  }[];
}

export interface DraftSignatureView {
  readonly signerDid: string;
  readonly role: 'creator' | 'reviewer';
  readonly packageId: string;
  readonly by: string;
  readonly at: string;
}

/** X13: a LoRA weight adapter for one local base model, carried by the XO. */
export interface DraftAdapterView {
  readonly id: string;
  readonly baseModel: string;
  readonly architecture: string;
  readonly format: 'safetensors' | 'gguf';
  readonly sha256: string;
  readonly bytes: number;
  readonly tensors: number;
  readonly parameters: number;
  readonly rank?: number;
  readonly alpha?: number;
  readonly description?: string;
  readonly addedBy: string;
  readonly addedAt: string;
}

export interface XoDraft extends DraftContent {
  readonly draftId: string;
  readonly revision: number;
  readonly updatedAt: string;
  readonly updatedBy: string;
  readonly signatures: readonly DraftSignatureView[];
  readonly published?: { readonly packageId: string; readonly version: string; readonly at: string; readonly by: string };
  /** X13 (older servers: none). */
  readonly adapters: readonly DraftAdapterView[];
}

export interface DraftCheck {
  readonly problems: readonly { readonly where: string; readonly message: string }[];
  readonly examples: readonly { readonly id: string; readonly passed: boolean; readonly got?: string; readonly why?: string }[];
  readonly words: { readonly steps: Readonly<Record<string, string>>; readonly safety: Readonly<Record<string, string>> };
  readonly packageId?: string;
  readonly ready: boolean;
}

export interface DraftDetail {
  readonly draft: XoDraft;
  readonly check: DraftCheck;
}

export interface DraftSummary {
  readonly draftId: string;
  readonly revision: number;
  readonly name: string;
  readonly version: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly ready: boolean;
  readonly problems: number;
  readonly examples: { readonly total: number; readonly passing: number };
  readonly signed: { readonly author: boolean; readonly reviewer: boolean };
  readonly published?: { readonly packageId: string; readonly version: string; readonly at: string };
}

export interface PreviewRow {
  readonly row: number;
  readonly facts: Readonly<Record<string, PlainValue>>;
  readonly ok: boolean;
  readonly outcome?: string;
  readonly steps: readonly { readonly words: string; readonly held: boolean; readonly rests?: string }[];
  readonly blocked: readonly { readonly rule: string; readonly message: string }[];
  readonly warned: readonly { readonly rule: string; readonly message: string }[];
  readonly problem?: string;
}

export interface DraftSigning {
  readonly ready: boolean;
  readonly packageId?: string;
  /** base64 of what a signer signs. */
  readonly signable?: string;
  readonly author?: string;
  readonly signatures: readonly DraftSignatureView[];
  readonly problems: readonly { readonly where: string; readonly message: string }[];
  readonly you: {
    readonly signerDid: string;
    readonly keys: number;
    readonly inForce: boolean;
    readonly canSignAs: readonly ('creator' | 'reviewer')[];
  };
}

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], path: string): T => {
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) throw new WireParseError(path, allowed.join(' | '));
  return v as T;
};
const plain = (v: unknown, path: string): PlainValue => {
  if (typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) return v;
  throw new WireParseError(path, 'text, a number or yes/no');
};
const plainRecord = (v: unknown, path: string): Record<string, PlainValue> =>
  Object.fromEntries(Object.entries(obj(v, path)).map(([k, x]) => [k, plain(x, `${path}.${k}`)]));
const extra = (o: Record<string, unknown>, path: string) => {
  const rule = optStr(o['rule'], `${path}.rule`);
  const note = optStr(o['note'], `${path}.note`);
  return { ...(rule !== undefined ? { rule } : {}), ...(note !== undefined ? { note } : {}) };
};

function parseTree(v: unknown, path: string): DraftTree {
  const t = obj(v, path);
  const nodes: Record<string, DraftStep> = {};
  for (const [id, raw] of Object.entries(obj(t['nodes'], `${path}.nodes`))) {
    const n = obj(raw, `${path}.nodes.${id}`);
    const at = `${path}.nodes.${id}`;
    const type = oneOf(n['type'], ['branch', 'compute', 'leaf'] as const, `${at}.type`);
    nodes[id] =
      type === 'branch'
        ? {
            type,
            test: str(n['test'], `${at}.test`),
            then: str(n['then'], `${at}.then`),
            else: str(n['else'], `${at}.else`),
            ...extra(n, at),
          }
        : type === 'compute'
          ? {
              type,
              set: Object.fromEntries(Object.entries(obj(n['set'], `${at}.set`)).map(([k, e]) => [k, str(e, `${at}.set.${k}`)])),
              next: str(n['next'], `${at}.next`),
              ...extra(n, at),
            }
          : { type, output: plainRecord(n['output'], `${at}.output`), ...extra(n, at) };
  }
  return {
    id: str(t['id'], `${path}.id`),
    description: str(t['description'], `${path}.description`),
    start: str(t['start'], `${path}.start`),
    inputs: arr(t['inputs'], `${path}.inputs`).map((x, i) => {
      const f = obj(x, `${path}.inputs[${i}]`);
      const e = f['enum'] === undefined ? undefined : strArr(f['enum'], `${path}.inputs[${i}].enum`);
      return {
        name: str(f['name'], `${path}.inputs[${i}].name`),
        type: oneOf(f['type'], ['number', 'string', 'boolean'] as const, `${path}.inputs[${i}].type`),
        description: str(f['description'], `${path}.inputs[${i}].description`),
        ...(e !== undefined ? { enum: e } : {}),
      };
    }),
    nodes,
  };
}

const sig = (x: unknown, path: string): DraftSignatureView => {
  const s = obj(x, path);
  return {
    signerDid: str(s['signerDid'], `${path}.signerDid`),
    role: oneOf(s['role'], ['creator', 'reviewer'] as const, `${path}.role`),
    packageId: str(s['packageId'], `${path}.packageId`),
    by: str(s['by'], `${path}.by`),
    at: str(s['at'], `${path}.at`),
  };
};
const problemsOf = (v: unknown, path: string) =>
  arr(v, path).map((x, i) => {
    const p = obj(x, `${path}[${i}]`);
    return { where: str(p['where'], `${path}[${i}].where`), message: str(p['message'], `${path}[${i}].message`) };
  });
const publishedOf = (v: unknown, path: string) => {
  if (v === undefined) return undefined;
  const p = obj(v, path);
  return {
    packageId: str(p['packageId'], `${path}.packageId`),
    version: str(p['version'], `${path}.version`),
    at: str(p['at'], `${path}.at`),
    by: str(p['by'], `${path}.by`),
  };
};

export function parseXoDraftDetail(v: unknown): DraftDetail {
  const o = obj(v, 'body');
  const d = obj(o['draft'], 'draft');
  const id = obj(d['identity'], 'draft.identity');
  const c = obj(o['check'], 'check');
  const words = obj(c['words'], 'check.words');
  const published = publishedOf(d['published'], 'draft.published');
  const packageId = optStr(c['packageId'], 'check.packageId');
  return {
    draft: {
      draftId: str(d['draftId'], 'draft.draftId'),
      revision: num(d['revision'], 'draft.revision'),
      updatedAt: str(d['updatedAt'], 'draft.updatedAt'),
      updatedBy: str(d['updatedBy'], 'draft.updatedBy'),
      identity: {
        name: str(id['name'], 'identity.name'),
        version: str(id['version'], 'identity.version'),
        title: str(id['title'], 'identity.title'),
        domain: str(id['domain'], 'identity.domain'),
        description: str(id['description'], 'identity.description'),
        scope: strArr(id['scope'], 'identity.scope'),
        limitations: strArr(id['limitations'], 'identity.limitations'),
        creatorDid: str(id['creatorDid'], 'identity.creatorDid'),
        sources: arr(id['sources'], 'identity.sources').map((x, i) => {
          const s = obj(x, `identity.sources[${i}]`);
          const url = optStr(s['url'], `identity.sources[${i}].url`);
          return { title: str(s['title'], `identity.sources[${i}].title`), ...(url !== undefined ? { url } : {}) };
        }),
      },
      knowledge: arr(d['knowledge'], 'draft.knowledge').map((x, i) => {
        const k = obj(x, `knowledge[${i}]`);
        return {
          id: str(k['id'], `knowledge[${i}].id`),
          label: str(k['label'], `knowledge[${i}].label`),
          text: str(k['text'], `knowledge[${i}].text`),
          source: str(k['source'], `knowledge[${i}].source`),
        };
      }),
      tree: parseTree(d['tree'], 'draft.tree'),
      safety: arr(d['safety'], 'draft.safety').map((x, i) => {
        const r = obj(x, `safety[${i}]`);
        return {
          id: str(r['id'], `safety[${i}].id`),
          when: str(r['when'], `safety[${i}].when`),
          action: oneOf(r['action'], ['block', 'warn'] as const, `safety[${i}].action`),
          message: str(r['message'], `safety[${i}].message`),
        };
      }),
      examples: arr(d['examples'], 'draft.examples').map((x, i) => {
        const e = obj(x, `examples[${i}]`);
        const explanation = optStr(e['explanation'], `examples[${i}].explanation`);
        return {
          id: str(e['id'], `examples[${i}].id`),
          input: plainRecord(e['input'], `examples[${i}].input`),
          expected: str(e['expected'], `examples[${i}].expected`),
          ...(explanation !== undefined ? { explanation } : {}),
        };
      }),
      signatures: arr(d['signatures'], 'draft.signatures').map((x, i) => sig(x, `draft.signatures[${i}]`)),
      ...(published !== undefined ? { published } : {}),
      adapters: (d['adapters'] === undefined ? [] : arr(d['adapters'], 'draft.adapters')).map((x, i) => {
        const a = obj(x, `adapters[${i}]`);
        const p = `adapters[${i}]`;
        const description = optStr(a['description'], `${p}.description`);
        return {
          id: str(a['id'], `${p}.id`),
          baseModel: str(a['baseModel'], `${p}.baseModel`),
          architecture: str(a['architecture'], `${p}.architecture`),
          format: oneOf(a['format'], ['safetensors', 'gguf'] as const, `${p}.format`),
          sha256: str(a['sha256'], `${p}.sha256`),
          bytes: num(a['bytes'], `${p}.bytes`),
          tensors: num(a['tensors'], `${p}.tensors`),
          parameters: num(a['parameters'], `${p}.parameters`),
          ...(typeof a['rank'] === 'number' ? { rank: a['rank'] } : {}),
          ...(typeof a['alpha'] === 'number' ? { alpha: a['alpha'] } : {}),
          ...(description !== undefined ? { description } : {}),
          addedBy: str(a['addedBy'], `${p}.addedBy`),
          addedAt: str(a['addedAt'], `${p}.addedAt`),
        };
      }),
    },
    check: {
      problems: problemsOf(c['problems'], 'check.problems'),
      examples: arr(c['examples'], 'check.examples').map((x, i) => {
        const e = obj(x, `check.examples[${i}]`);
        const got = optStr(e['got'], `check.examples[${i}].got`);
        const why = optStr(e['why'], `check.examples[${i}].why`);
        return {
          id: str(e['id'], `check.examples[${i}].id`),
          passed: bool(e['passed'], `check.examples[${i}].passed`),
          ...(got !== undefined ? { got } : {}),
          ...(why !== undefined ? { why } : {}),
        };
      }),
      words: {
        steps: Object.fromEntries(
          Object.entries(obj(words['steps'], 'check.words.steps')).map(([k, x]) => [k, str(x, `check.words.steps.${k}`)]),
        ),
        safety: Object.fromEntries(
          Object.entries(obj(words['safety'], 'check.words.safety')).map(([k, x]) => [k, str(x, `check.words.safety.${k}`)]),
        ),
      },
      ...(packageId !== undefined ? { packageId } : {}),
      ready: bool(c['ready'], 'check.ready'),
    },
  };
}

export function parseXoDraftList(v: unknown): DraftSummary[] {
  return arr(obj(v, 'body')['drafts'], 'drafts').map((x, i) => {
    const d = obj(x, `drafts[${i}]`);
    const at = `drafts[${i}]`;
    const e = obj(d['examples'], `${at}.examples`);
    const s = obj(d['signed'], `${at}.signed`);
    const published = publishedOf(d['published'], `${at}.published`);
    return {
      draftId: str(d['draftId'], `${at}.draftId`),
      revision: num(d['revision'], `${at}.revision`),
      name: str(d['name'], `${at}.name`),
      version: str(d['version'], `${at}.version`),
      title: str(d['title'], `${at}.title`),
      updatedAt: str(d['updatedAt'], `${at}.updatedAt`),
      ready: bool(d['ready'], `${at}.ready`),
      problems: num(d['problems'], `${at}.problems`),
      examples: { total: num(e['total'], `${at}.examples.total`), passing: num(e['passing'], `${at}.examples.passing`) },
      signed: { author: bool(s['author'], `${at}.signed.author`), reviewer: bool(s['reviewer'], `${at}.signed.reviewer`) },
      ...(published !== undefined ? { published } : {}),
    };
  });
}

export function parseXoDraftPreview(v: unknown): PreviewRow[] {
  return arr(obj(v, 'body')['rows'], 'rows').map((x, i) => {
    const r = obj(x, `rows[${i}]`);
    const at = `rows[${i}]`;
    const list = (k: string) =>
      r[k] === undefined
        ? []
        : arr(r[k], `${at}.${k}`).map((y, j) => {
            const o = obj(y, `${at}.${k}[${j}]`);
            return { rule: str(o['rule'], `${at}.${k}[${j}].rule`), message: str(o['message'], `${at}.${k}[${j}].message`) };
          });
    const outcome = optStr(r['outcome'], `${at}.outcome`);
    const problem = optStr(r['problem'], `${at}.problem`);
    return {
      row: num(r['row'], `${at}.row`),
      facts: plainRecord(r['facts'], `${at}.facts`),
      ok: bool(r['ok'], `${at}.ok`),
      ...(outcome !== undefined ? { outcome } : {}),
      steps:
        r['steps'] === undefined
          ? []
          : arr(r['steps'], `${at}.steps`).map((y, j) => {
              const s = obj(y, `${at}.steps[${j}]`);
              const rests = optStr(s['rests'], `${at}.steps[${j}].rests`);
              return {
                words: str(s['words'], `${at}.steps[${j}].words`),
                held: bool(s['held'], `${at}.steps[${j}].held`),
                ...(rests !== undefined ? { rests } : {}),
              };
            }),
      blocked: list('blocked'),
      warned: list('warned'),
      ...(problem !== undefined ? { problem } : {}),
    };
  });
}

export function parseXoDraftSigning(v: unknown): DraftSigning {
  const o = obj(v, 'body');
  const you = obj(o['you'], 'you');
  const packageId = optStr(o['packageId'], 'packageId');
  const signable = optStr(o['signable'], 'signable');
  const author = optStr(o['author'], 'author');
  return {
    ready: bool(o['ready'], 'ready'),
    ...(packageId !== undefined ? { packageId } : {}),
    ...(signable !== undefined ? { signable } : {}),
    ...(author !== undefined ? { author } : {}),
    signatures: o['signatures'] === undefined ? [] : arr(o['signatures'], 'signatures').map((x, i) => sig(x, `signatures[${i}]`)),
    problems: o['problems'] === undefined ? [] : problemsOf(o['problems'], 'problems'),
    you: {
      signerDid: str(you['signerDid'], 'you.signerDid'),
      keys: num(you['keys'], 'you.keys'),
      inForce: bool(you['inForce'], 'you.inForce'),
      canSignAs:
        you['canSignAs'] === undefined
          ? []
          : arr(you['canSignAs'], 'you.canSignAs').map((x, i) => oneOf(x, ['creator', 'reviewer'] as const, `you.canSignAs[${i}]`)),
    },
  };
}

export interface SigningKeyView {
  readonly keyId: string;
  readonly signerDid: string;
  readonly status: 'active' | 'revoked';
  readonly inForce: boolean;
  readonly notBefore: string;
  readonly comment?: string;
}

export function parseSigningKeys(v: unknown): SigningKeyView[] {
  return arr(obj(v, 'body')['keys'], 'keys').map((x, i) => {
    const k = obj(x, `keys[${i}]`);
    const comment = optStr(k['comment'], `keys[${i}].comment`);
    return {
      keyId: str(k['keyId'], `keys[${i}].keyId`),
      signerDid: str(k['signerDid'], `keys[${i}].signerDid`),
      status: oneOf(k['status'], ['active', 'revoked'] as const, `keys[${i}].status`),
      inForce: bool(k['inForce'], `keys[${i}].inForce`),
      notBefore: str(k['notBefore'], `keys[${i}].notBefore`),
      ...(comment !== undefined ? { comment } : {}),
    };
  });
}

// ------------------------------------------------------------------------------------------------------------ K11: the interview

export type InterviewFactKind = 'number' | 'boolean' | 'choice';
export interface InterviewFact {
  readonly name: string;
  readonly label: string;
  readonly kind: InterviewFactKind;
  readonly points?: readonly number[];
  readonly values?: readonly string[];
}

export interface InterviewView {
  readonly started: boolean;
  readonly revision?: number;
  readonly question?: string;
  readonly outcomes: readonly string[];
  readonly facts: readonly InterviewFact[];
  readonly next?: {
    readonly caseId: string;
    readonly facts: Readonly<Record<string, PlainValue>>;
    readonly words: string;
    readonly phase: 'learning' | 'check';
    readonly confirming?: { readonly said: string; readonly usual: string };
  };
  readonly progress: { readonly asked: number; readonly answered: number; readonly skipped: number; readonly minutes: number };
  readonly tree?: {
    readonly words: readonly { readonly text: string; readonly depth: number }[];
    readonly checks: number;
    readonly conflicting: number;
  };
  readonly check?: {
    readonly asked: number;
    readonly answered: number;
    readonly agreed: number;
    readonly agreement: number | null;
    readonly disagreements: readonly { readonly caseId: string; readonly words: string; readonly expert: string; readonly xo: string }[];
  };
}

export function parseInterview(v: unknown): InterviewView {
  const o = obj(v, 'body');
  const started = bool(o['started'], 'started');
  if (!started) return { started, outcomes: [], facts: [], progress: { asked: 0, answered: 0, skipped: 0, minutes: 0 } };
  const st = obj(o['state'], 'state');
  const p = obj(o['progress'], 'progress');
  const next = o['next'] === undefined ? undefined : obj(o['next'], 'next');
  const conf = next?.['confirming'] === undefined ? undefined : obj(next['confirming'], 'next.confirming');
  const tree = o['tree'] === undefined ? undefined : obj(o['tree'], 'tree');
  const check = o['check'] === undefined ? undefined : obj(o['check'], 'check');
  return {
    started,
    revision: num(st['revision'], 'state.revision'),
    question: str(st['question'], 'state.question'),
    outcomes: strArr(st['outcomes'], 'state.outcomes'),
    facts: arr(st['facts'], 'state.facts').map((x, i) => {
      const f = obj(x, `state.facts[${i}]`);
      const points =
        f['points'] === undefined
          ? undefined
          : arr(f['points'], `state.facts[${i}].points`).map((y, j) => num(y, `state.facts[${i}].points[${j}]`));
      const values = f['values'] === undefined ? undefined : strArr(f['values'], `state.facts[${i}].values`);
      return {
        name: str(f['name'], `state.facts[${i}].name`),
        label: str(f['label'], `state.facts[${i}].label`),
        kind: oneOf(f['kind'], ['number', 'boolean', 'choice'] as const, `state.facts[${i}].kind`),
        ...(points !== undefined ? { points } : {}),
        ...(values !== undefined ? { values } : {}),
      };
    }),
    ...(next !== undefined
      ? {
          next: {
            caseId: str(next['caseId'], 'next.caseId'),
            facts: plainRecord(next['facts'], 'next.facts'),
            words: str(next['words'], 'next.words'),
            phase: oneOf(next['phase'], ['learning', 'check'] as const, 'next.phase'),
            ...(conf !== undefined
              ? { confirming: { said: str(conf['said'], 'next.confirming.said'), usual: str(conf['usual'], 'next.confirming.usual') } }
              : {}),
          },
        }
      : {}),
    progress: {
      asked: num(p['asked'], 'progress.asked'),
      answered: num(p['answered'], 'progress.answered'),
      skipped: num(p['skipped'], 'progress.skipped'),
      minutes: num(p['minutes'], 'progress.minutes'),
    },
    ...(tree !== undefined
      ? {
          tree: {
            words: arr(tree['words'], 'tree.words').map((x, i) => {
              const w = obj(x, `tree.words[${i}]`);
              return { text: str(w['text'], `tree.words[${i}].text`), depth: num(w['depth'], `tree.words[${i}].depth`) };
            }),
            checks: num(tree['checks'], 'tree.checks'),
            conflicting: num(tree['conflicting'], 'tree.conflicting'),
          },
        }
      : {}),
    ...(check !== undefined
      ? {
          check: {
            asked: num(check['asked'], 'check.asked'),
            answered: num(check['answered'], 'check.answered'),
            agreed: num(check['agreed'], 'check.agreed'),
            agreement: check['agreement'] === null ? null : num(check['agreement'], 'check.agreement'),
            disagreements: arr(check['disagreements'], 'check.disagreements').map((x, i) => {
              const d = obj(x, `check.disagreements[${i}]`);
              return {
                caseId: str(d['caseId'], `d[${i}].caseId`),
                words: str(d['words'], `d[${i}].words`),
                expert: str(d['expert'], `d[${i}].expert`),
                xo: str(d['xo'], `d[${i}].xo`),
              };
            }),
          },
        }
      : {}),
  };
}
