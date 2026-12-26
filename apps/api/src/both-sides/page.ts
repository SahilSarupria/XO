/**
 * ADR 0101 — the page the other company answers on. It is plain HTML with a form: no script, no account, no cookie, nothing loaded
 * from anywhere, so it opens on any phone and behind any company's filter. Whoever has the link has the page, so it asks for nothing
 * secret and says so.
 */
import { randomBytes } from 'node:crypto';
import { SAYS, standingOf, type LineAnswer, type Request, type Says } from '@xo/both-sides';
import type { ApiResponse } from '../http/types.js';
import type { Asked } from './service.js';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const WORDS: Readonly<Record<Says, string>> = {
  agree: 'We agree',
  different: 'We have a different amount',
  paid: 'Already paid',
  dispute: 'We do not accept it',
  no_record: 'We have no record of it',
};

export function money(n: number, currency: string): string {
  const s = Math.abs(n).toLocaleString(currency === 'INR' ? 'en-IN' : 'en-GB', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${n < 0 ? '-' : ''}${currency === 'INR' ? '₹' : `${currency} `}${s}`;
}
const day = (iso: string): string =>
  new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

const CSS = `
:root{color-scheme:light;--ink:#16181d;--soft:#565c69;--line:#d9dce3;--bg:#f5f6f8;--card:#fff;--act:#1d4ed8;--ok:#14713d;--bad:#a4262c}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:44rem;margin:0 auto;padding:1.5rem 1rem 4rem}
h1{font-size:1.5rem;line-height:1.25;margin:0 0 .5rem;text-wrap:balance}
p{margin:.5rem 0}.soft{color:var(--soft)}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:1rem;margin:1rem 0}
fieldset.card{min-width:0}
legend{float:left;width:100%;padding:0;font-weight:600;display:flex;gap:1rem;justify-content:space-between;align-items:baseline}
legend .amt{font-variant-numeric:tabular-nums;white-space:nowrap}legend .ref{overflow-wrap:anywhere}
.meta{clear:both;color:var(--soft);font-size:.9rem;margin:0 0 .5rem}
label.pick{display:flex;gap:.6rem;align-items:flex-start;padding:.45rem 0;cursor:pointer}
label.pick input{margin:.28rem 0 0;width:1.1rem;height:1.1rem;flex:none;accent-color:var(--act)}
.more{display:none;padding:.25rem 0 .5rem 1.7rem;gap:.75rem;flex-wrap:wrap}
fieldset:has(input[value=agree]:checked) .f-by,fieldset:has(input[value=different]:checked) .f-amount,fieldset:has(input[value=paid]:checked) .f-paid,
fieldset:has(input[value=dispute]:checked) .f-note{display:flex}
@supports not selector(:has(*)){.more{display:flex}}
.field{display:flex;flex-direction:column;gap:.25rem;flex:1 1 11rem;font-size:.9rem;color:var(--soft)}
.field input,.field textarea{font:inherit;color:var(--ink);padding:.55rem .65rem;border:1px solid #aab0bd;border-radius:7px;width:100%;background:#fff}
.row{display:flex;gap:.75rem;flex-wrap:wrap}
button{font:inherit;font-weight:600;border-radius:8px;padding:.7rem 1.1rem;cursor:pointer;border:1px solid var(--act);background:var(--act);color:#fff}
button.quiet{background:#fff;color:var(--act)}
:focus-visible{outline:3px solid #93b4ff;outline-offset:2px}
.note{border-left:4px solid var(--bad);padding:.6rem .9rem;background:#fff}.good{border-color:var(--ok)}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:.5rem .4rem;border-bottom:1px solid var(--line);vertical-align:top}
td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
a{color:var(--act)}
.say{font-size:1.2rem;font-weight:600;margin:0}h2{font-size:1.15rem;margin:1.5rem 0 0}ul.plain{list-style:none;margin:0;padding:0}
@media (prefers-reduced-motion:no-preference){button{transition:filter .12s}}button:hover{filter:brightness(1.08)}`;

export function htmlPage(status: number, title: string, body: string): ApiResponse {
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
    body: Buffer.from(
      `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style nonce="${nonce}">${CSS}</style></head><body><main>${body}</main></body></html>`,
      'utf8',
    ),
  };
}

/** One page for every link that opens nothing: it does not say whether the request exists. */
export const closedPage = (): ApiResponse =>
  htmlPage(
    404,
    'This link does not open',
    '<h1>This link does not open</h1><p>It may have ended, been replaced by a newer one, or been cut short when it was copied. Ask whoever sent it for a new link.</p>',
  );

const answerWords = (r: Request, a: LineAnswer): string =>
  [
    WORDS[a.says],
    a.amount !== undefined ? money(a.amount, r.currency) : '',
    a.date !== undefined ? `${a.says === 'agree' ? 'and will pay by' : 'on'} ${day(a.date)}` : '',
    a.reference !== undefined ? `reference ${a.reference}` : '',
    a.note !== undefined ? `“${a.note}”` : '',
  ]
    .filter((x) => x !== '')
    .join(', ');

/** The questions, with what was answered before filled in, and what is wrong with the last try, if anything. */
export function askPage(a: Asked, opts: { readonly problem?: string; readonly form?: URLSearchParams } = {}): ApiResponse {
  const r = a.request;
  const st = standingOf(r, a.replies);
  const before = new Map(st.lines.map((l) => [l.line, l.answer] as const));
  const total = r.lines.reduce((n, l) => n + (l.amount ?? 0), 0);
  const val = (name: string, kept?: string) => esc(opts.form?.get(name) ?? kept ?? '');
  const last = a.replies.at(-1);
  const line = (l: Request['lines'][number]): string => {
    const was = before.get(l.id);
    const chosen = opts.form !== undefined ? opts.form.get(`says_${l.id}`) : was?.says;
    const keep = (says: Says, v: string | undefined) => (was?.says === says ? v : undefined);
    return `<fieldset class="card"><legend><span class="ref">${esc(l.reference)}</span>${
      l.amount !== undefined ? `<span class="amt">${esc(money(l.amount, r.currency))}</span>` : ''
    }</legend><p class="meta">${[l.date !== undefined ? `Due ${day(l.date)}` : '', l.note !== undefined ? esc(l.note) : '']
      .filter((x) => x !== '')
      .join(' · ')}</p>${SAYS.map(
      (s) =>
        `<label class="pick"><input type="radio" name="says_${l.id}" value="${s}"${chosen === s ? ' checked' : ''}><span>${WORDS[s]}</span></label>${
          s === 'agree'
            ? `<div class="more f-by"><label class="field">You will pay by (if you can say)<input type="date" name="by_${l.id}" value="${val(`by_${l.id}`, keep('agree', was?.date))}"></label></div>`
            : s === 'different'
              ? `<div class="more f-amount"><label class="field">The amount you have (${esc(r.currency)})<input name="amount_${l.id}" inputmode="decimal" maxlength="24" value="${val(`amount_${l.id}`, keep('different', was?.amount?.toString()))}"></label></div>`
              : s === 'paid'
                ? `<div class="more f-paid"><label class="field">Paid on<input type="date" name="date_${l.id}" value="${val(`date_${l.id}`, keep('paid', was?.date))}"></label><label class="field">Payment reference<input name="ref_${l.id}" maxlength="120" value="${val(`ref_${l.id}`, keep('paid', was?.reference))}"></label></div>`
                : s === 'dispute'
                  ? `<div class="more f-note"><label class="field">Why not<textarea name="note_${l.id}" rows="2" maxlength="500">${val(`note_${l.id}`, keep('dispute', was?.note))}</textarea></label></div>`
                  : ''
        }`,
    ).join('')}</fieldset>`;
  };
  return htmlPage(
    opts.problem !== undefined ? 400 : 200,
    `${r.from} asks you to check ${r.lines.length === 1 ? 'one line' : `${r.lines.length} lines`}`,
    `<h1>${esc(r.from)} asks you to check ${r.lines.length === 1 ? 'one line' : `${r.lines.length} lines`}</h1>
<p>${esc(r.about)}, on ${day(r.asOf)}${total !== 0 ? `: <strong>${esc(money(total, r.currency))}</strong> in all` : ''}.</p>
${r.message !== undefined ? `<div class="card"><p>${esc(r.message).replace(/\n/g, '<br>')}</p></div>` : ''}
<p class="soft">No account is needed, and nothing here asks for a password or a bank detail. Answer what you can; you can come back and change your answers until ${day(a.expiresAt)}.</p>
${opts.problem !== undefined ? `<p class="note" role="alert">${esc(opts.problem)}.</p>` : ''}
${last !== undefined && opts.problem === undefined ? `<p class="note good">Answered on ${day(last.at)} by ${esc(last.by.name)}. Your answers are filled in below; send the form again to change them.</p>` : ''}
<form method="post">
${r.lines.map(line).join('')}
<div class="card"><p><strong>Who is answering</strong></p><div class="row"><label class="field">Your name<input name="name" required maxlength="120" autocomplete="name" value="${val('name', last?.by.name)}"></label><label class="field">Work email<input type="email" name="email" maxlength="254" autocomplete="email" value="${val('email', last?.by.email)}"></label><label class="field">Your role<input name="role" maxlength="120" value="${val('role', last?.by.role)}"></label></div>
<label class="field">Anything else ${esc(r.from)} should know<textarea name="note" rows="2" maxlength="1000">${val('note')}</textarea></label></div>
<p class="row"><button type="submit" name="send" value="answers">Send answers</button>${
      r.lines.length > 1
        ? '<button class="quiet" type="submit" name="send" value="agree_rest">Agree to every line not answered, and send</button>'
        : ''
    }</p></form>
<p class="soft">${esc(r.from)} sees your answers with your name. Your answers change nothing in your own books.</p>`,
  );
}

export function thanksPage(a: Asked): ApiResponse {
  const r = a.request;
  const s = standingOf(r, a.replies);
  return htmlPage(
    200,
    'Your answers are sent',
    `<h1>Your answers are with ${esc(r.from)}</h1>
<p>${s.answered === s.of ? 'Every line is answered.' : `${s.answered} of ${s.of} lines are answered.`} You can open the same link again to change them until ${day(a.expiresAt)}.</p>
<div class="card"><table><thead><tr><th>Line</th><th>Their record</th><th>Your answer</th></tr></thead><tbody>${r.lines
      .map((l) => {
        const x = s.lines.find((y) => y.line === l.id)?.answer;
        return `<tr><td>${esc(l.reference)}</td><td class="n">${l.amount !== undefined ? esc(money(l.amount, r.currency)) : ''}</td><td>${x === undefined ? '<span class="soft">Not answered</span>' : esc(answerWords(r, x))}</td></tr>`;
      })
      .join('')}</tbody></table></div>
<form method="get"><p class="row"><button class="quiet" name="record" value="1">Keep a copy of the signed record</button><button class="quiet" name="again" value="1">Change an answer</button></p></form>`,
  );
}

/** The form's fields as an answer. `agree_rest`: every line left without an answer is agreed to, because they pressed that button. */
export function answerOfForm(r: Request, f: URLSearchParams): unknown {
  const rest = f.get('send') === 'agree_rest';
  const answers = r.lines.flatMap((l) => {
    const says = f.get(`says_${l.id}`) ?? (rest ? 'agree' : undefined);
    if (says === undefined || says === null) return [];
    return [
      {
        line: l.id,
        says,
        ...(says === 'agree' ? { date: f.get(`by_${l.id}`) ?? '' } : {}),
        ...(says === 'different' ? { amount: f.get(`amount_${l.id}`) ?? '' } : {}),
        ...(says === 'paid' ? { date: f.get(`date_${l.id}`) ?? '', reference: f.get(`ref_${l.id}`) ?? '' } : {}),
        ...(says === 'dispute' ? { note: f.get(`note_${l.id}`) ?? '' } : {}),
      },
    ];
  });
  return { by: { name: f.get('name') ?? '', email: f.get('email') ?? '', role: f.get('role') ?? '' }, answers, note: f.get('note') ?? '' };
}
