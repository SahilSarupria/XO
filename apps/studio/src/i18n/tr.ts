import { getLocale } from '../domain/locale';
import { HI } from './hi';

/**
 * U10 — what Studio says, in the person's language. The English sentence is the key, so a screen reads the same in code as on
 * screen, and a line with no Hindi yet stays in English rather than being guessed. `{name}` marks a value put in after
 * translation (the Hindi keeps every one of them, in its own word order).
 */
export function tr(en: string, vars?: Readonly<Record<string, string | number>>): string {
  const s = getLocale().language === 'hi' ? (HI[en] ?? en) : en;
  return vars === undefined ? s : s.replace(/\{(\w+)\}/g, (m: string, k: string) => (k in vars ? String(vars[k]) : m));
}

/** The line split around one `{slot}`, so the value can be shown in its own element (bold, a link) wherever the language puts it. */
export function trAround(en: string, slot: string): readonly [string, string] {
  const s = tr(en);
  const at = s.indexOf(`{${slot}}`);
  return at === -1 ? [s, ''] : [s.slice(0, at), s.slice(at + slot.length + 2)];
}
