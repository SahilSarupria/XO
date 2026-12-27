/** ADR 0144, 0145 — papers as a table as Studio reads it: its columns and rows, each value with its place on the paper, and what to look at. */
import { arr, num, obj, str, strArr } from './wire';

export interface SpotWire {
  readonly page: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}
export type DoubtWire = 'two' | 'guess' | 'blurred' | 'order' | 'sum' | 'odd';
export interface PaperCellWire {
  readonly value: string | number;
  readonly text: string;
  readonly kind: string;
  readonly spot?: SpotWire;
  readonly label?: string;
  readonly currency?: string;
  readonly doubt?: DoubtWire;
  readonly others: readonly { readonly value: string | number; readonly text: string; readonly spot: SpotWire; readonly label: string }[];
  readonly by?: 'person' | 'model';
}
export interface PaperRowWire {
  readonly paper: string;
  readonly line?: number;
  readonly cells: readonly (PaperCellWire | undefined)[];
}
export interface PaperWire {
  readonly sourceId: string;
  readonly name: string;
  readonly state: 'waiting' | 'read' | 'unread';
  readonly why?: string;
  readonly pages: number;
  /** Only its first pages were read. */
  readonly cut?: true;
  /** Whose paper it is, as the table says it. */
  readonly who?: string;
  readonly twice?: string;
  readonly fresh: boolean;
}
export interface OtherTable {
  readonly tableId: string;
  readonly name: string;
  readonly papers: number;
}
export interface PaperTableWire {
  readonly tableId: string;
  readonly name: string;
  readonly state: 'reading' | 'ready';
  readonly read: number;
  readonly of: number;
  readonly lines: boolean;
  readonly sum: boolean;
  readonly left: readonly string[];
  readonly columns: readonly { readonly title: string; readonly kind: string; readonly sum?: number; readonly currency?: string }[];
  readonly rows: readonly PaperRowWire[];
  readonly papers: readonly PaperWire[];
  readonly asks: number;
  readonly empty: number;
  readonly every: boolean;
  readonly kept: boolean;
  readonly also: readonly OtherTable[];
  readonly like?: OtherTable;
  readonly shown: number;
}
/** A table of papers in a list of them: without its rows. */
export interface PaperPileWire {
  readonly tableId: string;
  readonly name: string;
  readonly papers: number;
  readonly rows: number;
  readonly fresh: number;
  readonly asks: number;
  readonly every: boolean;
  readonly kept: boolean;
}

const spot = (v: unknown, p: string): SpotWire => {
  const o = obj(v, p);
  return {
    page: num(o['page'], `${p}.page`),
    x0: num(o['x0'], `${p}.x0`),
    y0: num(o['y0'], `${p}.y0`),
    x1: num(o['x1'], `${p}.x1`),
    y1: num(o['y1'], `${p}.y1`),
  };
};
const value = (v: unknown, p: string): string | number => (typeof v === 'number' ? num(v, p) : str(v, p));
const cell = (v: unknown, p: string): PaperCellWire | undefined => {
  if (v === null || v === undefined) return undefined;
  const o = obj(v, p);
  return {
    value: value(o['value'], `${p}.value`),
    text: str(o['text'], `${p}.text`),
    kind: str(o['kind'], `${p}.kind`),
    ...(o['spot'] !== undefined ? { spot: spot(o['spot'], `${p}.spot`) } : {}),
    ...(o['label'] !== undefined ? { label: str(o['label'], `${p}.label`) } : {}),
    ...(o['currency'] !== undefined ? { currency: str(o['currency'], `${p}.currency`) } : {}),
    ...(o['doubt'] !== undefined ? { doubt: str(o['doubt'], `${p}.doubt`) as DoubtWire } : {}),
    others:
      o['others'] === undefined
        ? []
        : arr(o['others'], `${p}.others`).map((x, i) => {
            const y = obj(x, `${p}.others[${i}]`);
            return {
              value: value(y['value'], 'other.value'),
              text: str(y['text'], 'other.text'),
              spot: spot(y['spot'], 'other.spot'),
              label: str(y['label'], 'other.label'),
            };
          }),
    ...(o['by'] === 'person' || o['by'] === 'model' ? { by: o['by'] } : {}),
  };
};
const other = (v: unknown, p: string): OtherTable => {
  const o = obj(v, p);
  return { tableId: str(o['tableId'], `${p}.tableId`), name: str(o['name'], `${p}.name`), papers: num(o['papers'], `${p}.papers`) };
};
export function parsePaperTable(v: unknown, p = 'table'): PaperTableWire {
  const o = obj(v, p);
  return {
    tableId: str(o['tableId'], `${p}.tableId`),
    name: str(o['name'], `${p}.name`),
    state: o['state'] === 'reading' ? 'reading' : 'ready',
    read: num(o['read'], `${p}.read`),
    of: num(o['of'], `${p}.of`),
    lines: o['lines'] === true,
    sum: o['sum'] === true,
    left: strArr(o['left'], `${p}.left`),
    columns: arr(o['columns'], `${p}.columns`).map((x, i) => {
      const c = obj(x, `${p}.columns[${i}]`);
      return {
        title: str(c['title'], 'column.title'),
        kind: str(c['kind'], 'column.kind'),
        ...(c['sum'] !== undefined ? { sum: num(c['sum'], 'column.sum') } : {}),
        ...(c['currency'] !== undefined ? { currency: str(c['currency'], 'column.currency') } : {}),
      };
    }),
    rows: arr(o['rows'], `${p}.rows`).map((x, i) => {
      const r = obj(x, `${p}.rows[${i}]`);
      return {
        paper: str(r['paper'], 'row.paper'),
        ...(r['line'] !== undefined ? { line: num(r['line'], 'row.line') } : {}),
        cells: arr(r['cells'], 'row.cells').map((y, k) => cell(y, `${p}.rows[${i}].cells[${k}]`)),
      };
    }),
    papers: arr(o['papers'], `${p}.papers`).map((x, i) => {
      const y = obj(x, `${p}.papers[${i}]`);
      const state = str(y['state'], 'paper.state');
      return {
        sourceId: str(y['sourceId'], 'paper.sourceId'),
        name: str(y['name'], 'paper.name'),
        state: state === 'read' || state === 'unread' ? state : 'waiting',
        ...(y['why'] !== undefined ? { why: str(y['why'], 'paper.why') } : {}),
        pages: y['pages'] === undefined ? 1 : num(y['pages'], 'paper.pages'),
        ...(y['who'] !== undefined ? { who: str(y['who'], 'paper.who') } : {}),
        ...(y['cut'] === true ? { cut: true as const } : {}),
        ...(y['twice'] !== undefined ? { twice: str(y['twice'], 'paper.twice') } : {}),
        fresh: y['fresh'] === true,
      };
    }),
    asks: num(o['asks'], `${p}.asks`),
    empty: num(o['empty'], `${p}.empty`),
    every: o['every'] === true,
    kept: o['kept'] !== undefined,
    also: arr(o['also'], `${p}.also`).map((x, i) => other(x, `${p}.also[${i}]`)),
    ...(o['like'] !== undefined ? { like: other(o['like'], `${p}.like`) } : {}),
    shown: num(o['shown'], `${p}.shown`),
  };
}
export const parsePaperReply = (b: unknown): PaperTableWire => parsePaperTable(obj(b, 'body')['table']);
export const parsePaperSettled = (b: unknown): { readonly table: PaperTableWire; readonly also: number } => {
  const o = obj(b, 'body');
  return { table: parsePaperTable(o['table']), also: num(o['also'], 'also') };
};
export const parsePaperPiles = (b: unknown): readonly PaperPileWire[] =>
  arr(obj(b, 'body')['tables'], 'tables').map((x, i) => {
    const o = obj(x, `tables[${i}]`);
    return {
      tableId: str(o['tableId'], 'tableId'),
      name: str(o['name'], 'name'),
      papers: num(o['papers'], 'papers'),
      rows: num(o['rows'], 'rows'),
      fresh: num(o['fresh'], 'fresh'),
      asks: num(o['asks'], 'asks'),
      every: o['every'] === true,
      kept: o['kept'] === true,
    };
  });
