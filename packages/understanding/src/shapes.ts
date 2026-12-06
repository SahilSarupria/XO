/**
 * What a cell's value looks like, without knowing what it means: a date, an amount, a percentage, an identifier, a short code or
 * text. Shapes are evidence for a proposal, never a reading: the field reader still parses each value by its field's type.
 */
import type { FieldType } from '@xo/document-fields';

export type Shape = 'empty' | 'date' | 'percent' | 'decimal' | 'integer' | 'identifier' | 'code' | 'text';
export const SHAPES: readonly Shape[] = ['date', 'percent', 'decimal', 'integer', 'identifier', 'code', 'text'];

const MONTH = '(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*';
const DATE_PATTERNS: readonly RegExp[] = [
  /^\d{4}-\d{1,2}-\d{1,2}(t[\d:.]+z?)?$/,
  /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/,
  new RegExp(`^\\d{1,2}[ /.-]?${MONTH}[ /.,-]*\\d{2,4}$`),
  new RegExp(`^${MONTH}[ /.-]?\\d{1,2},?[ /.-]*\\d{2,4}$`),
];
const CURRENCY = /^(?:[$€£¥₹]|rs\.?|inr|usd|eur|gbp)\s*/;
const GROUPED = /^\d{1,3}(?:,\d{2,3})+(?:\.\d+)?$/;
const PLAIN = /^\d+(?:\.\d+)?$/;

/** The shape of one cell. */
export function shapeOf(cell: string): Shape {
  const s = cell.normalize('NFKC').trim().toLowerCase();
  if (s === '' || s === '-' || s === '—' || s === 'nil' || s === 'n/a' || s === 'na') return 'empty';
  if (DATE_PATTERNS.some((r) => r.test(s))) return 'date';
  if (/^[-+]?\d+(?:\.\d+)?\s*%$/.test(s)) return 'percent';
  let n = s.replace(CURRENCY, '').replace(/\s*(?:cr|dr)$/, '');
  const negative = /^\(.*\)$/.test(n) || n.startsWith('-') || n.startsWith('+');
  if (negative) n = n.replace(/^[(+-]|\)$/g, '').trim();
  if (GROUPED.test(n)) return n.includes('.') ? 'decimal' : 'integer';
  if (PLAIN.test(n)) {
    // a long run of digits with no decimal point is a number that names something, not an amount
    if (!n.includes('.') && n.length >= 8 && !negative) return 'identifier';
    return n.includes('.') ? 'decimal' : 'integer';
  }
  // an identifier mixes digits with letters or separators and is at least five long; shorter ones are codes
  if (/\d/.test(s) && /^[a-z0-9][a-z0-9/_.\-]{4,39}$/.test(s)) return 'identifier';
  if (/^[a-z0-9]{1,6}$/.test(s) && cell.trim() === cell.trim().toUpperCase()) return 'code';
  return 'text';
}

/** How well a column of a shape can hold a field of a type (0 = not at all, 1 = exactly). */
export function shapeFit(type: FieldType, shape: Shape): number {
  switch (type) {
    case 'identifier':
      return shape === 'identifier' ? 1 : shape === 'integer' ? 0.6 : shape === 'code' ? 0.4 : shape === 'text' ? 0.15 : 0;
    case 'money':
      return shape === 'decimal' ? 1 : shape === 'integer' ? 0.8 : 0;
    case 'number':
      return shape === 'decimal' || shape === 'integer' ? 1 : 0;
    case 'percent':
      return shape === 'percent' ? 1 : shape === 'decimal' ? 0.5 : shape === 'integer' ? 0.3 : 0;
    case 'date':
      return shape === 'date' ? 1 : 0;
    case 'text':
      return shape === 'text' ? 1 : shape === 'code' ? 0.6 : shape === 'identifier' ? 0.3 : 0.1;
    case 'enum':
      return shape === 'code' || shape === 'text' ? 0.8 : 0.1;
  }
}
