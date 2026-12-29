/**
 * ADR 0175 — the pages for people outside: one to add something, and one of their own that shows where it stands. No account, no script, no cookie. Whoever opens a
 * page of their own sees what they wrote, the stage it is in, the day it is meant to be done by, and what was said to them; never a note, a price or a name of
 * anybody else.
 */
import { dueField, dueWords, low, sinceWords, stateOf, type Field, type Track } from '@xo/tracks';
import type { PageOut } from '../roads/page.js';
import type { KeptLine, KeptTrack } from './store.js';
import { fellOf } from './view.js';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const CSS = `
.lab{display:block;margin:1.25rem 0 .4rem;font-weight:600}.lab small{font-weight:400;color:var(--soft)}
textarea.s{min-height:5rem}.box+h1{margin-top:1.2rem}
.now{display:flex;align-items:center;gap:.9rem;margin:1.2rem 0 0;padding:1rem 1.1rem;border-radius:18px;background:var(--act);color:var(--on)}
.now b{display:block;font-size:1.35rem;line-height:1.2;overflow-wrap:anywhere}.now span{opacity:.88}.now svg{flex:none}
.way{list-style:none;margin:1.4rem 0 0;padding:0}
.way li{position:relative;display:flex;gap:.9rem;align-items:center;min-height:2.9rem;color:var(--soft)}
.way li:not(:last-child):after{content:"";position:absolute;left:11px;top:2.15rem;bottom:-.75rem;width:2px;background:var(--line)}
.way li.d:not(:last-child):after{background:var(--act)}
.way svg{flex:none;position:relative;z-index:1}.way .o{fill:var(--bg);stroke:var(--line);stroke-width:2}.way .f{fill:var(--act)}.way .s{fill:var(--soft)}.way .m{fill:none;stroke:var(--on);stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
.way li.n{color:var(--ink);font-weight:600}.way li.d{color:var(--ink)}
.talk{list-style:none;margin:1.6rem 0 0;padding:0;display:grid;gap:.6rem}
.talk li{max-width:88%;padding:.7rem .95rem;border-radius:16px 16px 16px 4px;background:var(--card);border:1.5px solid var(--line);overflow-wrap:anywhere;white-space:pre-line}
.talk li.me{justify-self:end;border-radius:16px 16px 4px 16px;background:none}
.talk small{display:block;color:var(--soft)}
.sent{margin:1.6rem 0 0}.sent h2{font-size:1rem;margin:0 0 .5rem}.sent dl{margin:0;background:var(--card);border:1.5px solid var(--line);border-radius:14px}
.sent dl div{padding:.7rem 1rem}.sent dl div+div{border-top:1px solid var(--line)}.sent dt{color:var(--soft);font-size:.85rem}.sent dd{margin:0;overflow-wrap:anywhere;white-space:pre-line}`;
/** What only people here fill in. */
const INSIDE =
  /\b(?:priority|owner|assigned|assignee|responsible|in charge|what (?:we|was) (?:did|done|do)|solution|outcome|result|our |internal|estimate|cost|price|worth|value|budget|notes?|impression|where from|follow[- ]?up|next (?:step|contact|call)|link)\b/i;
const THEIRS =
  /^(?:owner|responsible|assigned|assignee|in charge|by whom|person responsible|from whom|supplier|author|who (?:does|works|fixes|repairs|is on|handles|will).*)$/i;
export interface AskOutside {
  readonly field: Field;
  readonly as: 'name' | 'contact' | 'field';
  readonly must: boolean;
}
/** What somebody outside is asked: what it is, who they are, and how to reach them. */
export function asksOutside(t: Track): readonly AskOutside[] {
  const name = t.fields.find((f) => f.kind === 'person' && !THEIRS.test(f.name));
  const contact = t.fields.find((f) => f.kind === 'contact');
  const own = t.fields.filter((f) => f !== name && f !== contact && f.kind !== 'person' && f.kind !== 'contact' && !INSIDE.test(f.name) && (f.kind !== 'date' || (f.due === true && /\b(?:need|want|wish|when|date|day|arrival|visit)/i.test(f.name)))); // prettier-ignore
  const first = own.find((f) => f.kind === 'text');
  return [
    ...own.slice(0, 6).map((field) => ({ field, as: 'field' as const, must: field === first })),
    ...(name !== undefined ? [{ field: name, as: 'name' as const, must: true }] : []),
    ...(contact !== undefined ? [{ field: contact, as: 'contact' as const, must: false }] : []),
  ];
}
const top = (sender: string, under: string): string =>
  `<div class="top"><svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="18" fill="none" class="r1" stroke-width="3"/><path d="M12 20h16M20 12v16" class="r1" stroke-width="3" stroke-linecap="round"/></svg><div><b>${esc(sender)}</b><span>${esc(under)}</span></div></div>`;
const foot = (sender: string): string =>
  `<footer>Only ${esc(sender)} sees what you write here. Never write a password or bank details.</footer>`;
const input = (a: AskOutside, v: string): string => {
  const n = a.field.id;
  const need = a.must ? ' required' : '';
  switch (a.as === 'field' ? a.field.kind : a.as) {
    case 'name':
      return `<input type="text" id="${n}" name="${n}" maxlength="80" autocomplete="name" value="${esc(v)}"${need}>`;
    case 'contact':
      return `<input type="text" id="${n}" name="${n}" maxlength="120" autocomplete="email" value="${esc(v)}">`;
    case 'number':
      return `<input type="text" inputmode="decimal" id="${n}" name="${n}" maxlength="24" autocomplete="off" value="${esc(v)}"${need}>`;
    case 'date':
      return `<input type="date" id="${n}" name="${n}" value="${esc(v)}">`;
    case 'choice':
    case 'yes_no': {
      const all = a.field.kind === 'yes_no' ? ['Yes', 'No'] : (a.field.choices ?? []);
      return `<div class="many" role="group" aria-label="${esc(a.field.name)}">${all.map((c) => `<label><input type="radio" name="${n}" value="${esc(c)}"${c === v ? ' checked' : ''}><span>${esc(c)}</span></label>`).join('')}</div>`; // prettier-ignore
    }
    default:
      return `<textarea class="s" id="${n}" name="${n}" rows="2" maxlength="400"${need}>${esc(v)}</textarea>`;
  }
};
export interface Of {
  readonly r: KeptTrack;
  readonly sender: string;
  readonly today: string;
}
export function addPage(o: Of, x: { readonly problem?: string; readonly said?: Readonly<Record<string, string>> } = {}): PageOut {
  const t = o.r.track;
  const label = (a: AskOutside): string =>
    a.as === 'name' ? 'Your name' : a.as === 'contact' ? 'E-mail or phone, if we may ask back' : a.field.name;
  const body = [
    top(o.sender, t.name),
    `<h1>New ${esc(low(t.one))}</h1><p class="hint">You get a page of your own that shows where it stands.</p>`,
    x.problem !== undefined ? `<p class="box" role="alert">${esc(x.problem)}</p>` : '',
    `<form method="post" enctype="multipart/form-data">${asksOutside(t)
      .map(
        (a) =>
          `<label class="lab" for="${a.field.id}">${esc(label(a))}${a.must ? '' : ' <small>(if you like)</small>'}</label>${input(a, x.said?.[a.field.id] ?? '')}`,
      )
      .join('')}${
      t.photo === true
        ? '<label class="lab" for="file">A photo <small>(if you like)</small></label><div class="drop"><input type="file" id="file" name="file" accept="image/*" multiple></div>'
        : ''
    }<div class="hp" aria-hidden="true"><label>Leave this empty<input type="text" name="site" tabindex="-1" autocomplete="off"></label></div><button class="go">Send</button></form>`,
    foot(o.sender),
  ].join('');
  return { title: `New ${low(t.one)} – ${o.sender}`, body, css: CSS };
}
const DOT = {
  done: '<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><circle class="f" cx="12" cy="12" r="11"/><path class="m" d="M7.2 12.6l3.2 3.2 6.4-7.3"/></svg>',
  not: '<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><circle class="s" cx="12" cy="12" r="11"/><path class="m" d="M8 12h8"/></svg>',
  now: '<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><circle class="f" cx="12" cy="12" r="11"/><circle cx="12" cy="12" r="4.4" fill="var(--on)"/></svg>',
  next: '<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><circle class="o" cx="12" cy="12" r="9.5"/></svg>',
};
/** Where it stands, for whoever it is for. */
export function wherePage(
  o: Of,
  l: KeptLine,
  x: { readonly fresh?: boolean; readonly told?: boolean; readonly problem?: string } = {},
): PageOut {
  const t = o.r.track;
  const at = t.stages.findIndex((s) => s.id === l.stage);
  const here = t.stages[at];
  const over = here?.end === true;
  const no = over && ['no', 'gone'].includes(stateOf(here.name) ?? '');
  // the way it went and goes: no stage it never was in, and not the other ways it could end
  const been = new Set([l.stage, ...l.marks.filter((m) => m.kind === 'stage' || m.kind === 'made').flatMap((m) => [m.from, m.to])]);
  const way = t.stages.filter((s, i) => (i > at || been.has(s.id)) && (s.end !== true || s.id === l.stage || (!over && !['no', 'gone'].includes(stateOf(s.name) ?? '') && !t.stages.slice(0, i).some((y) => y.end === true && !['no', 'gone'].includes(stateOf(y.name) ?? ''))))); // prettier-ignore
  const due = dueField(t);
  const day = due === undefined || over ? '' : (l.values[due.id] ?? '');
  const shown = l.own ?? {};
  // for a line people here wrote, only what it is called
  const title = t.fields.find((f) => f.kind === 'text' && (l.values[f.id] ?? '') !== '');
  const named = title === undefined ? `${t.one} ${l.no}` : l.values[title.id]!;
  const talk = l.marks.filter((m) => m.kind === 'told' || m.kind === 'word');
  const own = t.fields.filter((f) => (shown[f.id] ?? '') !== '' && f.id !== title?.id);
  const body = [
    top(o.sender, t.name),
    x.fresh === true && l.marks.length === 1
      ? '<p class="box" role="status">Thank you, it has arrived. Keep this page: it shows where it stands.</p>'
      : '',
    `<h1>${esc(named)}</h1><p class="hint">No. ${l.no}, since ${esc(sinceWords(l.at, o.today).replace(/ \(\d+ days\)$/, ''))}</p>`,
    here !== undefined
      ? `<div class="now"><div><span>${over ? 'It is' : 'Now'}</span><b>${esc(here.name)}</b><span>since ${esc(sinceWords(l.since, o.today).replace(/ \(\d+ days\)$/, ''))}${day !== '' && day >= o.today ? ` · ${esc(low(due!.name))} ${esc(dueWords(day, o.today))}` : ''}</span></div></div>`
      : '<div class="now"><div><b>It is noted</b></div></div>',
    way.length > 1 && !no
      ? `<ol class="way" aria-label="The way it goes">${way.map((s) => { const i = t.stages.indexOf(s); const st = i === at && fellOf(s).fell ? 'not' : i < at || (over && i === at) ? 'done' : i === at ? 'now' : 'next'; return `<li class="${st === 'done' ? 'd' : st === 'now' || st === 'not' ? 'n' : ''}"${i === at ? ' aria-current="step"' : ''}>${DOT[st]}<span>${esc(s.name)}</span></li>`; }).join('')}</ol>` // prettier-ignore
      : '',
    talk.length > 0
      ? `<ul class="talk" aria-label="What was said">${talk.map((m) => `<li${m.kind === 'word' ? ' class="me"' : ''}><small>${m.kind === 'word' ? 'You' : esc(o.sender)}, ${esc(sinceWords(m.at, o.today).replace(/ \(\d+ days\)$/, ''))}</small>${esc(m.text ?? '')}</li>`).join('')}</ul>` // prettier-ignore
      : '',
    x.problem !== undefined ? `<p class="box" role="alert">${esc(x.problem)}</p>` : '',
    x.told === true
      ? '<p class="have" role="status">Passed on. The answer will stand here.</p>'
      : `<form method="post" enctype="multipart/form-data"><label class="lab" for="w">${over ? 'Is something not right?' : 'Something to add, or a question?'}</label><textarea class="s" id="w" name="w" rows="2" maxlength="600" required></textarea><button class="go quiet">Send it</button></form>`,
    own.length > 0 || (l.photos ?? []).length > 0
      ? `<section class="sent"><h2>What you sent</h2><dl>${own.map((f) => `<div><dt>${esc(f.name)}</dt><dd>${esc(shown[f.id]!)}</dd></div>`).join('')}${(l.photos ?? []).length > 0 ? `<div><dt>Photos</dt><dd>${l.photos!.length}</dd></div>` : ''}</dl></section>`
      : '',
    foot(o.sender),
  ].join('');
  return { title: `${named} – ${o.sender}`, body, css: CSS };
}
