/** What a request was read as, in one line: enough to see when any part of it changes. */
import type { ReadPlan } from '../src/index.js';

export function signature(r: ReadPlan | undefined): string {
  if (r === undefined) return '-';
  const s = r.spec;
  const o: string[] = [`${s.kind} “${s.name}”`];
  const names = s.who.names ?? s.who.only;
  if (names !== undefined) o.push(`for ${names.join('/')}`);
  for (const c of s.who.where) o.push(`where ${c.column} ${c.test} ${String(c.or ?? c.value ?? '')}`);
  if (s.places !== undefined)
    o.push(`to ${(s.places.names ?? s.places.only ?? ['a list']).join('/')}${s.places.room !== undefined ? ` room ${s.places.room}` : ''}`);
  if (s.from !== undefined)
    o.push(
      `${s.from}..${s.kind === 'turns' && s.times !== undefined ? '' : s.to}${s.days !== undefined ? ` days ${s.days.join('')}` : ''}${s.closed !== undefined ? ` closed ${s.closed.join()}` : ''}`,
    );
  if (s.parts !== undefined)
    o.push(s.parts.map((p) => `${p.name ?? ''}${p.from !== undefined ? ` ${p.from / 60}-${p.to! / 60}` : ''}×${p.need}`).join(', '));
  if (s.needs !== undefined)
    o.push(
      `needs ${s.needs.map((n) => `${n.n}${n.part !== undefined ? ` ${n.part}` : ''}${n.days !== undefined ? ` on ${n.days.join('')}` : ''}${n.dates !== undefined ? ` on ${n.dates.join()}` : ''}`).join(', ')}`,
    );
  if (s.count !== undefined || s.size !== undefined) o.push(`${s.word ?? ''} ${s.count ?? '?'} of ${s.size ?? '?'}`.trim());
  if (s.minutes !== undefined)
    o.push(
      `${s.minutes} min ${s.start! / 60}-${Math.round((s.end! / 60) * 100) / 100}${s.gap !== undefined ? ` gap ${s.gap}` : ''}${s.atOnce !== undefined ? ` ${s.atOnce} at once` : ''}`,
    );
  if (s.every !== undefined)
    o.push(`every ${s.every}${s.weekday !== undefined ? ` on ${s.weekday}` : ''}${s.times !== undefined ? ` ×${s.times}` : ''}`);
  for (const x of s.rules) {
    const { id: _id, kind, ...rest } = x;
    const words = JSON.stringify(rest, (k, v: unknown) =>
      k === 'ids' && Array.isArray(v) && v.some((y) => /^n[0-9a-z]{5,8}$/.test(String(y))) ? v.length : v,
    ).replace(/["{}]/g, '');
    o.push(`${kind}${words !== '' ? `(${words})` : ''}`);
  }
  if (r.guessed.length > 0) o.push(`guessed ${r.guessed.join()}`);
  if (r.unknown.length > 0) o.push(`unknown ${r.unknown.join()}`);
  if (r.twice.length > 0) o.push(`twice ${r.twice.join()}`);
  if (r.doubts.length > 0) o.push(`not used ${r.doubts.join()}`);
  return o.join(' · ');
}
