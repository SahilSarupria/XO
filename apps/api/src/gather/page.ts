/**
 * ADR 0147 — the page somebody answers on. One thing at a time, made for a thumb; plain HTML with a form: no script, no account, no cookie and
 * nothing loaded from anywhere, so it opens on any phone. It is the business's page: its name stands at the top, and XO's nowhere.
 */
import { randomBytes } from 'node:crypto';
import { dayWords, NONE, type Ask, type Person, type Piece } from '@xo/gather';
import type { ApiResponse } from '../http/types.js';
import type { Gathering } from './store.js';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const short = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

const CSS = `
:root{color-scheme:light dark;--bg:#f4f3ef;--card:#fff;--ink:#1b1c1f;--soft:#5f626b;--line:#d8d6cf;--act:#1f5f4a;--on:#fff;--warm:#8a4b08;--warmbg:#fdf3e2}
@media (prefers-color-scheme:dark){:root{--bg:#151617;--card:#1f2123;--ink:#f1f0ec;--soft:#a9acb3;--line:#3a3d41;--act:#6fcaa8;--on:#10221b;--warm:#f0b66b;--warmbg:#2c2417}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:30rem;min-height:100vh;min-height:100svh;margin:0 auto;padding:1.1rem 1.1rem 2rem;display:flex;flex-direction:column}
.top{display:flex;align-items:center;gap:.8rem;margin:0 0 1.6rem}
.top b{display:block;font-size:1rem;line-height:1.25;overflow-wrap:anywhere}.top span{color:var(--soft);font-size:.9rem;overflow-wrap:anywhere}
.top svg{flex:none}
.r0{stroke:var(--line)}.r1{stroke:var(--act)}.r2{stroke:var(--ink)}.tick{stroke:var(--act)}
h1{font-size:1.65rem;line-height:1.2;letter-spacing:-.01em;margin:0 0 .4rem;text-wrap:balance;overflow-wrap:anywhere}
.of{margin:0 0 .3rem;font-weight:600;color:var(--act);overflow-wrap:anywhere}
.hint{color:var(--soft);margin:0 0 1rem}
form{margin:1rem 0 0}
input[type=text],input[type=email],input[type=tel],input[type=date],input[type=time],textarea{font:inherit;font-size:1.15rem;color:var(--ink);background:var(--card);width:100%;padding:.85rem .9rem;border:1.5px solid var(--line);border-radius:12px;-webkit-appearance:none;appearance:none}
input[type=date],input[type=time]{min-height:3.4rem}
textarea{min-height:8rem;resize:vertical}
.pick{display:grid;grid-template-columns:repeat(auto-fit,minmax(7.5rem,1fr));gap:.6rem}
button,.b{display:block;width:100%;font:inherit;font-weight:600;text-align:center;text-decoration:none;border-radius:12px;padding:.9rem 1rem;min-height:3.2rem;cursor:pointer;border:1.5px solid var(--act);background:var(--act);color:var(--on)}
.pick button,.quiet{background:var(--card);color:var(--ink);border-color:var(--line)}
.pick button:hover,.quiet:hover{border-color:var(--act)}
.pick button.was{border-color:var(--act);box-shadow:inset 0 0 0 1.5px var(--act)}
.many{display:grid;grid-template-columns:repeat(auto-fill,minmax(4.6rem,1fr));gap:.6rem}
.many label{position:relative;display:block}.many input{position:absolute;opacity:0;inset:0;width:100%;height:100%;margin:0;cursor:pointer}
.many span{display:flex;align-items:center;justify-content:center;min-height:4rem;padding:.5rem;border:1.5px solid var(--line);border-radius:12px;background:var(--card);font-weight:600;text-align:center;overflow-wrap:anywhere}
.many input:checked+span{background:var(--act);border-color:var(--act);color:var(--on)}
.many input:focus-visible+span{outline:3px solid var(--act);outline-offset:3px}
.go{margin-top:.8rem}
.drop{display:block;border:2px dashed var(--line);border-radius:14px;background:var(--card);padding:1.2rem 1rem;text-align:center}
.drop b{display:block;margin:.5rem 0 .8rem}
.drop input{font:inherit;font-size:.95rem;max-width:100%;color:var(--soft)}
.have{background:var(--card);border:1.5px solid var(--line);border-radius:14px;padding:1rem;margin:1rem 0 0;font-size:1.2rem;overflow-wrap:anywhere;white-space:pre-line}
.box{background:var(--warmbg);color:var(--ink);border-left:4px solid var(--warm);border-radius:0 12px 12px 0;padding:.8rem .9rem;margin:1rem 0 0}
.other{margin-top:1rem;border-top:1px solid var(--line);padding-top:1rem}
.else{margin:1.8rem 0 0;display:flex;flex-wrap:wrap;gap:.4rem 1.2rem}
a{color:var(--act)}
.else a{padding:.45rem 0}
.list{list-style:none;margin:1.2rem 0 0;padding:0;background:var(--card);border-radius:14px;border:1.5px solid var(--line)}
.list li{display:flex;gap:.8rem;justify-content:space-between;align-items:baseline;padding:.75rem 1rem;border-top:1px solid var(--line)}
.list li:first-child{border-top:0}
.list div{min-width:0;overflow-wrap:anywhere}.list small{display:block;color:var(--soft)}
.end{text-align:center;padding:1.5rem 0 .5rem}.end svg{display:block;margin:0 auto 1.2rem}
footer{margin-top:auto;padding-top:2.4rem;color:var(--soft);font-size:.85rem}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
:focus-visible{outline:3px solid var(--act);outline-offset:3px}`;

export function documentOf(title: string, body: string, nonce?: string, css = ''): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="format-detection" content="telephone=no"><title>${esc(title)}</title><style${nonce !== undefined ? ` nonce="${nonce}"` : ''}>${CSS}${css}</style></head><body><main>${body}</main></body></html>`;
}
export function pageOf(status: number, p: { readonly title: string; readonly body: string; readonly css?: string }): ApiResponse {
  const nonce = randomBytes(16).toString('base64');
  return {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      'x-robots-tag': 'noindex, nofollow',
      'referrer-policy': 'no-referrer',
    },
    body: Buffer.from(documentOf(p.title, p.body, nonce, p.css), 'utf8'),
  };
}
export const goTo = (where: string): ApiResponse => ({
  status: 303,
  headers: { location: where, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
  body: Buffer.alloc(0),
});

/** A ring with a part for each thing: closed once everything is there. */
export function ringSvg(parts: readonly (0 | 1 | 2)[], size: number, tick = false): string {
  const n = Math.max(1, parts.length);
  const w = size / 9;
  const r = (size - w) / 2;
  const around = 2 * Math.PI * r;
  const gap = n === 1 ? 0 : Math.min(w * 1.1, around / n / 3);
  const seg = around / n - gap;
  const c = size / 2;
  const arcs = parts
    .map(
      (p, i) =>
        `<circle class="r${p}" cx="${c}" cy="${c}" r="${r}" fill="none" stroke-width="${w}" stroke-linecap="butt" stroke-dasharray="${seg} ${around - seg}" stroke-dashoffset="${-(i * (seg + gap) + gap / 2)}" transform="rotate(-90 ${c} ${c})"/>`,
    )
    .join('');
  const k = size / 40;
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">${arcs}${tick ? `<path class="tick" d="M${12.5 * k} ${20.5 * k}l${5.3 * k} ${5.3 * k} ${9.8 * k}-${10.8 * k}" fill="none" stroke-width="${3.4 * k}" stroke-linecap="round" stroke-linejoin="round"/>` : ''}</svg>`;
}

export interface Step {
  readonly g: Gathering;
  /** None before somebody has begun on a page anybody may open. */
  readonly person?: Person;
  readonly piece: Piece;
  readonly pieces: readonly Piece[];
  /** What went wrong with the last try. */
  readonly problem?: string;
  /** Is that right? */
  readonly sure?: string;
  /** What they wrote. */
  readonly said?: string;
  /** They want to change what they gave, or what we have. */
  readonly change?: true;
  /** Whether a reminder on another day can still be sent. */
  readonly later?: boolean;
}
const top = (s: Pick<Step, 'g' | 'person' | 'pieces'>, now?: string): string => {
  const parts = s.pieces.map((x): 0 | 1 | 2 => (s.person?.answers[x.id] !== undefined ? 1 : x.id === now ? 2 : 0));
  const done = parts.filter((x) => x === 1).length;
  return `<div class="top">${ringSvg(parts, 40)}<div><b>${esc(s.g.sender)}</b><span>${
    s.person !== undefined && s.g.mode === 'list' ? `For ${esc(s.person.label)}` : esc(s.g.name)
  }${s.pieces.length > 1 ? ` · ${done} of ${s.pieces.length} done` : ''}</span></div></div>`;
};
const foot = (g: Gathering): string =>
  `<footer>Only ${esc(g.sender)} sees what you give. Never write a password or bank details here. You can come back and change your answers until ${esc(dayWords(g.closes))}.</footer>`;
const askOf = (g: Gathering, p: Piece): Ask => g.asks.find((a) => a.id === p.ask)!;

export function shownValue(a: Ask, v: string): string {
  return a.kind === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? dayWords(v) : v;
}

function field(a: Ask, value: string, had: string | undefined): string {
  const v = esc(value);
  const name = 'aria-label="Your answer" name="v" id="v"';
  const none = a.none === true ? `<button class="quiet go" name="none" value="1" formnovalidate>None</button>` : '';
  const go = `<button class="go">Next</button>${none}`;
  switch (a.kind) {
    case 'yes_no':
    case 'choice': {
      const all = a.kind === 'yes_no' ? ['Yes', 'No'] : (a.choices ?? []);
      const was = value !== '' ? value : (had ?? '');
      if (a.many === true) {
        const on = was.toLowerCase().split(/\s*,\s*/);
        return `<div class="many">${all.map((x) => `<label><input type="checkbox" name="many" value="${esc(x)}"${on.includes(x.toLowerCase()) ? ' checked' : ''}><span>${esc(x)}</span></label>`).join('')}</div><button class="go">Next</button>${a.none === true ? '<button class="quiet go" name="none" value="1" formnovalidate>None of these</button>' : ''}`;
      }
      return `<div class="pick">${all
        .map(
          (x) =>
            `<button name="pick" value="${esc(x)}"${x.toLowerCase() === was.toLowerCase() ? ' class="was"' : ''} formnovalidate>${esc(x)}</button>`,
        )
        .join(
          '',
        )}${a.none === true ? `<button name="none" value="1" formnovalidate>${a.choices?.length === 2 ? 'Neither' : 'None of these'}</button>` : ''}</div>`;
    }
    case 'long':
      return `<textarea ${name} rows="5" maxlength="2000" required>${v}</textarea>${go}`;
    case 'date':
      return `<input type="date" ${name} value="${/^\d{4}-\d{2}-\d{2}$/.test(value) ? v : ''}" required>${go}`;
    case 'time':
      return `<input type="time" ${name} value="${v}" required>${go}`;
    case 'number':
      return `<input type="text" inputmode="decimal" ${name} maxlength="24" value="${v}" autocomplete="off" required>${go}`;
    case 'email':
      return `<input type="email" ${name} maxlength="254" value="${v}" autocomplete="email" required>${go}`;
    case 'phone':
      return `<input type="tel" ${name} maxlength="40" value="${v}" autocomplete="tel" required>${go}`;
    case 'file':
      return `<label class="drop"><svg width="44" height="44" viewBox="0 0 44 44" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M7 14h7l3-4h10l3 4h7a2 2 0 0 1 2 2v17a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V16a2 2 0 0 1 2-2z"/><circle cx="22" cy="24" r="6.5"/></svg><b>Take a photo or choose a file</b><input type="file" name="file" accept="image/*,application/pdf,.pdf,.docx" multiple required></label><button class="go">Send it</button>`;
    default:
      return `<input type="text" ${name} maxlength="500" value="${v}" autocomplete="${/^name$/i.test(a.title) ? 'name' : 'off'}" required>${go}`;
  }
}

/** Something the choices do not say. It is a form of its own: Enter in the box must not press the first choice. */
function otherField(a: Ask, value: string): string {
  if (a.kind !== 'choice' || a.other !== true) return '';
  const own = value !== '' && !(a.choices ?? []).some((x) => x.toLowerCase() === value.toLowerCase());
  return `<label class="hint" for="v">Something else</label><input type="text" name="v" id="v" maxlength="60" value="${own ? esc(value) : ''}" required><button class="go quiet">Next</button>`;
}

/** The question they are at. */
export function stepPage(s: Step): { readonly title: string; readonly body: string } {
  const a = askOf(s.g, s.piece);
  const at = `?at=${encodeURIComponent(s.piece.id)}`;
  const given = s.person?.answers[s.piece.id];
  const read = s.person?.reads?.[s.piece.id];
  const why = s.person?.again?.[s.piece.id];
  const had = s.piece.had;
  const lead =
    s.pieces.length > 1 && Object.keys(s.person?.answers ?? {}).length > 0
      ? ''
      : `${s.g.purpose !== undefined ? `For ${esc(s.g.purpose)}. ` : ''}${s.g.until !== undefined ? `Please by ${esc(short(s.g.until))}.` : ''}`;
  const form = (inner: string) => `<form method="post" enctype="multipart/form-data" action="${at}">${inner}</form>`;
  let body: string;
  if (s.sure !== undefined)
    body = `<div class="have">${esc(shownValue(a, s.said ?? ''))}</div><p class="box" role="alert">${esc(s.sure)}</p>${form(
      `<input type="hidden" name="v" value="${esc(s.said ?? '')}"><button name="sure" value="1">${/newer one/.test(s.sure) ? 'No, this is the one I have' : 'Yes, that is right'}</button><button class="quiet go" name="back" value="1">Change it</button>`,
    )}`;
  else if (a.check === true && had !== undefined && s.change !== true && given === undefined && s.problem === undefined)
    body = `<p class="hint">This is what we have. Is it still right?</p><div class="have">${esc(shownValue(a, had))}</div>${form(
      `<button name="same" value="1">Yes, still right</button><a class="b quiet go" href="${at}&amp;change=1">Change it</a>`,
    )}`;
  else {
    const value = s.said ?? given?.value ?? read ?? '';
    const from = s.said === undefined && given === undefined && read !== undefined;
    body = `${why !== undefined ? `<p class="box">Asked once more${why !== '' ? `: ${esc(why)}` : ''}</p>` : ''}${
      from ? `<p class="hint">We read this on what you sent. Please check it.</p>` : ''
    }${s.problem !== undefined ? `<p class="box" role="alert">${esc(s.problem)}.</p>` : ''}${
      a.kind === 'file' && given?.files !== undefined
        ? `<p class="hint">You sent ${esc(given.files.map((f) => f.name).join(', '))}. A new one takes its place.</p>`
        : ''
    }${form(`${s.person === undefined ? '<label class="hp" aria-hidden="true">Leave this empty<input type="text" name="website" tabindex="-1" autocomplete="off"></label>' : ''}${field(a, value, had)}`)}${otherField(a, value) !== '' ? `<div class="other">${form(otherField(a, value))}</div>` : ''}`;
  }
  const more = s.person !== undefined && s.pieces.some((x) => x.id !== s.piece.id && s.person!.answers[x.id] === undefined);
  const links = [
    ...(more && given === undefined ? [`<a href="?after=${encodeURIComponent(s.piece.id)}">Skip for now</a>`] : []),
    ...(s.g.mode === 'list' ? [`<a href="${at}&amp;do=cannot">I can’t give this</a>`] : []),
    ...(s.later === true ? ['<a href="?do=later">Remind me later</a>'] : []),
    ...(s.g.mode === 'list' ? ['<a href="?do=off">This is not for me</a>'] : []),
  ];
  return {
    title: `${a.question} – ${s.g.sender}`,
    body: `${top(s, s.piece.id)}${s.piece.of !== undefined ? `<p class="of">${esc(s.piece.of)}</p>` : ''}<h1>${esc(a.question)}</h1>${lead !== '' && s.sure === undefined ? `<p class="hint">${lead}</p>` : ''}${body}${links.length > 0 ? `<nav class="else" aria-label="Something else">${links.join('')}</nav>` : ''}${foot(s.g)}`,
  };
}
/** A picture nothing can be read on, a paper that is over: another one, or this one all the same. */
export function oddPage(s: Step, odd: string): { readonly title: string; readonly body: string } {
  const a = askOf(s.g, s.piece);
  const at = `?at=${encodeURIComponent(s.piece.id)}`;
  return {
    title: `${a.question} – ${s.g.sender}`,
    body: `${top(s, s.piece.id)}<h1>${esc(a.question)}</h1><p class="box" role="alert">${esc(odd)}</p><form method="post" enctype="multipart/form-data" action="${at}"><a class="b" href="${at}&amp;change=1">Send another one</a><button class="quiet go" name="keep" value="1">Keep this one</button></form>${foot(s.g)}`,
  };
}
export function laterPage(
  g: Gathering,
  person: Person,
  days: readonly { readonly day: string; readonly said: string }[],
): { readonly title: string; readonly body: string } {
  return {
    title: `Later – ${g.sender}`,
    body: `${top({ g, person, pieces: person.pieces })}<h1>When is a good time?</h1><p class="hint">${esc(g.sender)} reminds you by email on that day, and not before.</p><form method="post" enctype="multipart/form-data" action="?do=later"><div class="pick">${days
      .map((d) => `<button name="day" value="${d.day}">${esc(d.said)}</button>`)
      .join('')}</div></form><nav class="else"><a href="?">Do it now</a></nav>${foot(g)}`,
  };
}
export function whyPage(g: Gathering, person: Person, piece: Piece | undefined): { readonly title: string; readonly body: string } {
  const a = piece === undefined ? undefined : askOf(g, piece);
  return {
    title: `${a === undefined ? 'Not for me' : a.question} – ${g.sender}`,
    body: `${top({ g, person, pieces: person.pieces })}<h1>${a === undefined ? 'This is not for you?' : 'You can’t give this?'}</h1><p class="hint">${
      a === undefined
        ? `You will hear nothing more about it. ${esc(g.sender)} sees what you write here.`
        : `${esc(a.question)} ${esc(g.sender)} sees that you can’t, and what you write here.`
    }</p><form method="post" enctype="multipart/form-data" action="${piece === undefined ? '?do=off' : `?at=${encodeURIComponent(piece.id)}&amp;do=cannot`}"><label class="vh" for="v">Why, if you like</label><textarea name="v" id="v" rows="3" maxlength="500" placeholder="Why, if you like"></textarea><button class="go">Send</button></form><nav class="else"><a href="?">Back</a></nav>${foot(g)}`,
  };
}
/** Everything is there, or they have said it is not for them, or when to ask again. */
export function endPage(g: Gathering, person: Person, said: 'done' | 'off' | 'later'): { readonly title: string; readonly body: string } {
  const title = said === 'done' ? 'That is everything. Thank you.' : said === 'off' ? 'Thank you for telling us' : 'All right, later';
  const rows = person.pieces
    .flatMap((x) => {
      const a = askOf(g, x);
      const y = person.answers[x.id];
      if (y === undefined) return [];
      const v =
        y.cannot !== undefined
          ? `Can’t give this${y.cannot !== '' ? `: ${y.cannot}` : ''}`
          : y.files !== undefined
            ? y.files.map((f) => f.name).join(', ')
            : shownValue(a, y.value ?? '');
      return [
        `<li><div><small>${x.of !== undefined ? `${esc(x.of)} · ` : ''}${esc(a.title)}</small>${esc(v)}</div><a href="?at=${encodeURIComponent(x.id)}&amp;change=1">Change<span class="vh"> ${esc(a.title)}</span></a></li>`,
      ];
    })
    .join('');
  return {
    title: `${title} – ${g.sender}`,
    body: `<div class="end">${ringSvg(said === 'done' ? person.pieces.map(() => 1 as const) : person.pieces.map((x) => (person.answers[x.id] !== undefined ? 1 : 0)), 96, said === 'done')}<h1>${title}</h1><p class="hint">${
      said === 'later' && person.later !== undefined
        ? `${esc(g.sender)} reminds you on ${esc(short(person.later))}. This page stays open for you.`
        : said === 'off'
          ? `${esc(g.sender)} knows that this is not for you.`
          : `${esc(g.sender)} has it.`
    }</p></div>${said !== 'off' && rows !== '' ? `<ul class="list">${rows}</ul>` : ''}${
      said === 'later'
        ? '<nav class="else"><a href="?">Do it now after all</a></nav>'
        : said === 'off'
          ? '<nav class="else"><a href="?do=on">It is for me after all</a></nav>'
          : ''
    }${foot(g)}`,
  };
}
export const closedGathering = (): { readonly title: string; readonly body: string } => ({
  title: 'This page is closed',
  body: '<h1>This page is closed</h1><p class="hint">It may be over, or the link was cut short when it was copied. Ask whoever sent it to you.</p>',
});
export const slowDown = (): { readonly title: string; readonly body: string } => ({
  title: 'One moment',
  body: '<h1>One moment</h1><p class="hint">That was a lot at once. Wait a minute, then open the page again. What you gave is kept.</p>',
});
export { NONE };
