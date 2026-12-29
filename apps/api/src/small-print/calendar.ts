/** ADR 0177 — the days of a paper as a file any calendar opens. XO writes into nobody's calendar. */
import type { KeptPrint } from './store.js';
import { AHEAD, flagsShown, todayOf } from './view.js';

const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n'); // prettier-ignore
/** Lines of that kind of file are 75 bytes long at most; the next begins with a space. */
const fold = (l: string): string => {
  const out: string[] = [];
  let s = '';
  for (const ch of l) {
    if (Buffer.byteLength(s + ch) > (out.length === 0 ? 74 : 73)) {
      out.push(s);
      s = '';
    }
    s += ch;
  }
  return [...out, s].join('\r\n ');
};
const next = (d: string): string => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10).replace(/-/g, '');
export function calendarOf(r: KeptPrint, now = new Date()): { readonly name: string; readonly text: string } | undefined {
  const flags = flagsShown(r, todayOf(r, now)).filter((f) => f.past !== true && f.done !== true);
  if (flags.length === 0) return undefined;
  const at = `${now.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//XO//Small print//EN',
    'CALSCALE:GREGORIAN',
    ...flags.flatMap((f, i) => {
      const mine = f.kind === 'do' || f.kind === 'tell';
      return [
        'BEGIN:VEVENT',
        `UID:${r.printId}-${f.point ?? f.kind}-${i}@xo`,
        `DTSTAMP:${at}`,
        `DTSTART;VALUE=DATE:${f.day.replace(/-/g, '')}`,
        `DTEND;VALUE=DATE:${next(f.to ?? f.day)}`,
        `SUMMARY:${esc(`${f.kind === 'do' ? 'Last day: ' : ''}${f.what}${/^(?:tell|end|start|renew)$/.test(f.kind) ? `: ${r.name}` : ''}`.slice(0, 160))}`,
        `DESCRIPTION:${esc(`${r.name}${f.how !== undefined ? `. ${f.how}` : ''}`)}`,
        ...(mine
          ? [
              'BEGIN:VALARM',
              'ACTION:DISPLAY',
              `DESCRIPTION:${esc(r.name)}`,
              `TRIGGER:-P${f.kind === 'tell' ? Math.min(30, AHEAD.tell) : 7}D`,
              'END:VALARM',
            ]
          : []),
        'END:VEVENT',
      ];
    }),
    'END:VCALENDAR',
  ];
  const name = `${
    r.name
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'days'
  }.ics`;
  return { name: name.normalize('NFD').replace(/[^\x20-\x7e]/g, ''), text: `${lines.map(fold).join('\r\n')}\r\n` };
}
