import { WireParseError, arr, bool, num, obj, optStr, str, strArr } from './wire';

/** ADR 0131 — a picture of the business's own rows, as the platform worked it out. Studio draws it and adds nothing up. */

/** How a picture is made. Studio reads the little it needs and sends it back as it came. */
export type ViewWire = Readonly<Record<string, unknown>> & { readonly as: string };
export interface UnitWire {
  readonly kind: 'number' | 'money' | 'percent';
  readonly sign?: string;
  readonly grouping: 'indian' | 'western';
  readonly places: number;
}
export interface PointWire {
  readonly key: string;
  readonly label: string;
  readonly value: number | null;
  readonly rows: number;
  readonly was?: number | null;
  readonly share?: number;
  readonly mark?: true;
  /** Still going on. */
  readonly open?: true;
}
export interface PictureWire {
  readonly as: 'number' | 'bars' | 'line' | 'table';
  readonly title: string;
  readonly says?: string;
  readonly unit: UnitWire;
  readonly value?: number | null;
  readonly each?: string;
  readonly was?: number | null;
  readonly now?: string;
  readonly then?: string;
  readonly points?: readonly PointWire[];
  readonly others?: { readonly count: number; readonly value: number | null; readonly rows: number };
  readonly columns?: readonly string[];
  readonly rows?: readonly (readonly string[])[];
  readonly from: { readonly name: string; readonly source: string; readonly rows: number; readonly of: number; readonly asOf?: string };
  readonly read: string;
  readonly leftOut: readonly { readonly why: string; readonly rows: number }[];
}
export interface NextWire {
  readonly kind: string;
  readonly what: string;
  readonly view: ViewWire;
}
export interface DrawnWire {
  readonly view: ViewWire;
  readonly picture: PictureWire;
  readonly next: readonly NextWire[];
}

/** Who a person is to the reader, in a word or two. */
export function whoWords(v: unknown): string {
  const o = obj(v, 'by');
  return o['me'] === true ? 'you' : typeof o['name'] === 'string' ? o['name'] : 'a colleague';
}
export function parseView(v: unknown, path = 'view'): ViewWire {
  const o = obj(v, path);
  return { ...o, as: str(o['as'], `${path}.as`) };
}
const maybe = (v: unknown, path: string): number | null | undefined => (v === undefined ? undefined : v === null ? null : num(v, path));
export function parsePicture(v: unknown, path = 'picture'): PictureWire {
  const o = obj(v, path);
  const as = str(o['as'], `${path}.as`);
  if (as !== 'number' && as !== 'bars' && as !== 'line' && as !== 'table')
    throw new WireParseError(`${path}.as`, 'number, bars, line or table');
  const u = obj(o['unit'], `${path}.unit`);
  const kind = str(u['kind'], `${path}.unit.kind`);
  const f = obj(o['from'], `${path}.from`);
  const others = o['others'] === undefined ? undefined : obj(o['others'], `${path}.others`);
  const [value, was] = [maybe(o['value'], `${path}.value`), maybe(o['was'], `${path}.was`)];
  return {
    as,
    title: str(o['title'], `${path}.title`),
    ...(optStr(o['says'], `${path}.says`) !== undefined ? { says: str(o['says'], `${path}.says`) } : {}),
    unit: {
      kind: kind === 'money' || kind === 'percent' ? kind : 'number',
      ...(optStr(u['sign'], 'sign') !== undefined ? { sign: str(u['sign'], 'sign') } : {}),
      grouping: u['grouping'] === 'indian' ? 'indian' : 'western',
      places: num(u['places'], `${path}.unit.places`),
    },
    ...(value !== undefined ? { value } : {}),
    ...(optStr(o['each'], 'each') !== undefined ? { each: str(o['each'], 'each') } : {}),
    ...(was !== undefined ? { was } : {}),
    ...(optStr(o['now'], 'now') !== undefined ? { now: str(o['now'], 'now') } : {}),
    ...(optStr(o['then'], 'then') !== undefined ? { then: str(o['then'], 'then') } : {}),
    ...(o['points'] !== undefined
      ? {
          points: arr(o['points'], `${path}.points`).map((p, i): PointWire => {
            const x = obj(p, `${path}.points[${i}]`);
            const before = maybe(x['was'], 'was');
            return {
              key: str(x['key'], 'key'),
              label: str(x['label'], 'label'),
              value: maybe(x['value'], 'value') ?? null,
              rows: num(x['rows'], 'rows'),
              ...(before !== undefined ? { was: before } : {}),
              ...(x['share'] !== undefined ? { share: num(x['share'], 'share') } : {}),
              ...(x['mark'] === true ? { mark: true as const } : {}),
              ...(x['open'] === true ? { open: true as const } : {}),
            };
          }),
        }
      : {}),
    ...(others !== undefined
      ? {
          others: {
            count: num(others['count'], 'count'),
            value: maybe(others['value'], 'value') ?? null,
            rows: num(others['rows'], 'rows'),
          },
        }
      : {}),
    ...(o['columns'] !== undefined ? { columns: strArr(o['columns'], `${path}.columns`) } : {}),
    ...(o['rows'] !== undefined ? { rows: arr(o['rows'], `${path}.rows`).map((r) => strArr(r, 'row')) } : {}),
    from: {
      name: str(f['name'], 'from.name'),
      source: str(f['source'], 'from.source'),
      rows: num(f['rows'], 'from.rows'),
      of: num(f['of'], 'from.of'),
      ...(optStr(f['asOf'], 'from.asOf') !== undefined ? { asOf: str(f['asOf'], 'from.asOf') } : {}),
    },
    read: str(o['read'], `${path}.read`),
    leftOut: arr(o['leftOut'], `${path}.leftOut`).map((l) => {
      const x = obj(l, 'leftOut');
      return { why: str(x['why'], 'why'), rows: num(x['rows'], 'rows') };
    }),
  };
}
export function parseDrawn(v: unknown, path = 'picture'): DrawnWire {
  const o = obj(v, path);
  return {
    view: parseView(o['view'], `${path}.view`),
    picture: parsePicture(o['picture'], `${path}.picture`),
    next: arr(o['next'] ?? [], `${path}.next`).map((n) => {
      const x = obj(n, 'next');
      return { kind: str(x['kind'], 'next.kind'), what: str(x['what'], 'next.what'), view: parseView(x['view'], 'next.view') };
    }),
  };
}
export interface BehindWire {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly count: number;
  readonly source: string;
}
export function parseBehind(v: unknown): BehindWire {
  const o = obj(v, 'rows');
  return {
    columns: strArr(o['columns'], 'columns'),
    rows: arr(o['rows'], 'rows').map((r) => strArr(r, 'row')),
    count: num(o['count'], 'count'),
    source: str(o['source'], 'source'),
  };
}
export interface FirstLookWire {
  readonly pictures: readonly { readonly view: ViewWire; readonly picture: PictureWire }[];
  readonly tables: readonly { readonly name: string; readonly source: string; readonly rows: number }[];
}
export function parseFirstLook(v: unknown): FirstLookWire {
  const o = obj(v, 'first look');
  return {
    pictures: arr(o['pictures'], 'pictures').map((p) => {
      const x = obj(p, 'picture');
      return { view: parseView(x['view']), picture: parsePicture(x['picture']) };
    }),
    tables: arr(o['tables'], 'tables').map((t) => {
      const x = obj(t, 'table');
      return { name: str(x['name'], 'name'), source: str(x['source'], 'source'), rows: num(x['rows'], 'rows') };
    }),
  };
}
export interface PinWire {
  readonly pinId: string;
  readonly title: string;
  readonly view: ViewWire;
  readonly picture: PictureWire | null;
  readonly problem: string | null;
  readonly by: string;
  readonly mine: boolean;
  readonly shared: boolean;
}
export function parseBoard(v: unknown): readonly PinWire[] {
  return arr(obj(v, 'board')['board'], 'board').map((p, i) => {
    const o = obj(p, `board[${i}]`);
    return {
      pinId: str(o['pinId'], 'pinId'),
      title: str(o['title'], 'title'),
      view: parseView(o['view']),
      picture: o['picture'] === null ? null : parsePicture(o['picture']),
      problem: o['problem'] === null ? null : str(o['problem'], 'problem'),
      by: whoWords(o['by']),
      mine: bool(o['mine'], 'mine'),
      shared: bool(o['shared'], 'shared'),
    };
  });
}
/** What a word means: kept as it came, with words for a person to read. */
export type MeansWire = Readonly<Record<string, unknown>> & { readonly kind: string };
export interface OurWordWire {
  readonly wordId: string;
  readonly word: string;
  readonly as: string;
  readonly source: string;
  readonly by: string;
}
export const parseMeans = (v: unknown): MeansWire => {
  const o = obj(v, 'means');
  return { ...o, kind: str(o['kind'], 'means.kind') };
};
export function meansWords(m: MeansWire): string {
  if (m.kind === 'column') return String(m['column'] ?? '');
  if (m.kind === 'nothing') return 'nothing, in a question about these rows';
  const t = (m['test'] ?? {}) as Record<string, unknown>;
  return Array.isArray(t['is']) ? `${String(t['column'])}: ${(t['is'] as unknown[]).map(String).join(' or ')}` : String(t['column'] ?? '');
}
export function parseOurWords(v: unknown): readonly OurWordWire[] {
  return arr(obj(v, 'words')['words'], 'words').map((w) => {
    const o = obj(w, 'word');
    const m = parseMeans(o['means']);
    return {
      wordId: str(o['wordId'], 'wordId'),
      word: str(o['word'], 'word'),
      as: meansWords(m),
      source: String(m['source'] ?? ''),
      by: whoWords(o['by']),
    };
  });
}
