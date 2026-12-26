import { arr, bool, num, obj, optStr, str, strArr } from './wire';
import { whoWords } from './wire-pictures';

/** ADR 0130 — apps plugged in by the address of their connector for assistants, and what XO looks up in each. */
export interface LookUpWire {
  readonly lookUpId: string;
  readonly name: string;
  readonly part: boolean;
  readonly changedAt: string | null;
  readonly problem: string | null;
}
export interface PlugWire {
  readonly plugId: string;
  readonly name: string;
  readonly host: string;
  readonly way: 'open' | 'key' | 'sign_in';
  readonly state: 'ready' | 'sign_in' | 'needs_client';
  readonly by: string;
  readonly signedInBy?: string;
  readonly offers: number;
  readonly leftOut: number;
  readonly every: string | null;
  readonly asOf: string | null;
  readonly lookUps: readonly LookUpWire[];
  readonly problem: string | null;
}
export interface PlugField {
  readonly name: string;
  readonly title: string;
  readonly about: string | null;
  readonly kind: string;
  readonly needed: boolean;
  readonly choices: readonly string[];
  readonly usual: string | null;
}
export interface PlugTool {
  readonly tool: string;
  readonly name: string;
  readonly about: string | null;
  readonly reads: 'app' | 'person' | 'unsaid';
  readonly fields: readonly PlugField[];
}
export interface PlugDetail extends PlugWire {
  readonly tools: readonly PlugTool[];
}
export interface TriedWire {
  readonly kind: 'rows' | 'words' | 'nothing';
  readonly more: boolean;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly count: number;
  readonly text: string | null;
}
const orNull = (v: unknown, p: string): string | null => optStr(v, p) ?? null;
const nul = (v: unknown, p: string): string | null => (v === null || v === undefined ? null : orNull(v, p));
function head(v: unknown, path: string): PlugWire {
  const o = obj(v, path);
  const [way, state] = [str(o['way'], `${path}.way`), str(o['state'], `${path}.state`)];
  const s = o['signedIn'] === null || o['signedIn'] === undefined ? undefined : obj(o['signedIn'], `${path}.signedIn`);
  return {
    plugId: str(o['plugId'], `${path}.plugId`),
    name: str(o['name'], `${path}.name`),
    host: str(o['host'], `${path}.host`),
    way: way === 'open' || way === 'key' ? way : 'sign_in',
    state: state === 'ready' || state === 'needs_client' ? state : 'sign_in',
    by: whoWords(o['by']),
    ...(s !== undefined ? { signedInBy: whoWords(s['by']) } : {}),
    offers: num(o['offers'], `${path}.offers`),
    leftOut: num(o['leftOut'], `${path}.leftOut`),
    every: nul(o['every'], `${path}.every`),
    asOf: nul(o['asOf'], `${path}.asOf`),
    lookUps: arr(o['lookUps'], `${path}.lookUps`).map((l) => {
      const x = obj(l, 'lookUp');
      return {
        lookUpId: str(x['lookUpId'], 'lookUpId'),
        name: str(x['name'], 'name'),
        part: bool(x['part'], 'part'),
        changedAt: nul(x['changedAt'], 'changedAt'),
        problem: nul(x['problem'], 'problem'),
      };
    }),
    problem: nul(o['problem'], `${path}.problem`),
  };
}
export function parsePlugs(v: unknown): { readonly apps: readonly PlugWire[]; readonly canSignIn: boolean } {
  const o = obj(v, 'apps');
  return { apps: arr(o['apps'], 'apps').map((a, i) => head(a, `apps[${i}]`)), canSignIn: bool(o['canSignIn'], 'canSignIn') };
}
export function parsePlug(v: unknown): PlugDetail {
  const o = obj(v, 'app');
  return {
    ...head(v, 'app'),
    tools: arr(o['tools'], 'tools').map((t) => {
      const x = obj(t, 'tool');
      const reads = str(x['reads'], 'reads');
      return {
        tool: str(x['tool'], 'tool'),
        name: str(x['name'], 'name'),
        about: nul(x['about'], 'about'),
        reads: reads === 'app' || reads === 'person' ? reads : 'unsaid',
        fields: arr(x['fields'], 'fields').map((f) => {
          const y = obj(f, 'field');
          return {
            name: str(y['name'], 'name'),
            title: str(y['title'], 'title'),
            about: nul(y['about'], 'about'),
            kind: str(y['kind'], 'kind'),
            needed: bool(y['needed'], 'needed'),
            choices: strArr(y['choices'], 'choices'),
            usual: nul(y['usual'], 'usual'),
          };
        }),
      };
    }),
  };
}
export function parseTried(v: unknown): TriedWire {
  const o = obj(v, 'answer');
  const kind = str(o['kind'], 'kind');
  return {
    kind: kind === 'rows' || kind === 'words' ? kind : 'nothing',
    more: bool(o['more'], 'more'),
    columns: strArr(o['columns'], 'columns'),
    rows: arr(o['rows'], 'rows').map((r) => strArr(r, 'row')),
    count: num(o['count'], 'count'),
    text: nul(o['text'], 'text'),
  };
}
