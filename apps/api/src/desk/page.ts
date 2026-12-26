/**
 * ADR 0118 — the page another company asks on. Plain HTML with forms, like the page of ADR 0101: no script, no account, no cookie. What
 * is typed is posted, never put in the address.
 */
import type { DeskAnswer, Kind } from '@xo/desk';
import type { ApiResponse } from '../http/types.js';
import { htmlPage } from '../both-sides/page.js';
import { DESK_LIMITS, KIND_TITLES, type DeskLink, type DeskQuestion } from './service.js';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const day = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const FIELD: Readonly<Partial<Record<Kind, { name: string; label: string; max: number }>>> = {
  received: { name: 'reference', label: 'The reference, as it is written on the paper', max: 120 },
  account: { name: 'account', label: 'The account number, IBAN or payment address', max: 80 },
};

export function deskPage(
  o: { readonly link: DeskLink; readonly from: string; readonly questions: readonly DeskQuestion[]; readonly assistant: string | null },
  said: { readonly answer?: DeskAnswer; readonly problem?: string; readonly left?: boolean } = {},
): ApiResponse {
  const { link, from } = o;
  const top =
    said.problem !== undefined
      ? `<p class="note" role="alert">${esc(said.problem)}</p>`
      : said.left === true
        ? `<p class="note good" role="status">Your question is with a person at ${esc(from)}. Open this page again to read the answer.</p>`
        : said.answer !== undefined
          ? `<section class="card" role="status" aria-label="The answer"><p class="say">${esc(said.answer.say)}</p>${
              said.answer.lines.length > 0 ? `<ul>${said.answer.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''
            }${said.answer.limits !== undefined ? `<p class="soft">${esc(said.answer.limits)}</p>` : ''}</section>`
          : '';
  const at = (k: Kind) => FIELD[k];
  // what needs nothing typed is one press; the others have a field each
  const plain = link.kinds.filter((k) => at(k) === undefined);
  const ask = [
    plain.length > 0
      ? `<form method="post" class="card"><div class="row">${plain.map((k) => `<button class="quiet" name="q" value="${k}">${esc(KIND_TITLES[k])}</button>`).join('')}</div></form>`
      : '',
    ...link.kinds.flatMap((k) => {
      const f = at(k);
      return f === undefined
        ? []
        : [
            `<form method="post" class="card"><input type="hidden" name="q" value="${k}"><p class="say">${esc(KIND_TITLES[k])}</p><label class="field">${esc(f.label)}<input name="${f.name}" maxlength="${f.max}" required autocomplete="off"></label><p><button>Ask</button></p></form>`,
          ];
    }),
  ].join('');
  const asked = o.questions
    .map(
      (q) =>
        `<li class="card"><p>“${esc(q.text)}”</p><p class="soft">Asked on ${day(q.at)}${q.who !== undefined ? ` by ${esc(q.who)}` : ''}</p>${
          q.answer === undefined
            ? '<p class="soft">No answer yet.</p>'
            : `<p><b>${esc(q.answer.text)}</b></p><p class="soft">Answered on ${day(q.answer.at)}</p>`
        }</li>`,
    )
    .join('');
  return htmlPage(
    said.problem !== undefined ? 400 : 200,
    `Ask ${from}`,
    `<h1>Ask ${esc(from)}</h1><p>This page is for ${esc(link.company)}. It answers from the records of ${esc(from)}, about the two of you only. Whoever has its address can ask, so keep it to yourselves.</p>${top}${ask}
<form method="post" class="card"><input type="hidden" name="q" value="person"><p class="say">Ask a person</p><label class="field">Your question<textarea name="question" rows="3" maxlength="${DESK_LIMITS.text}" required></textarea></label><label class="field">Your name<input name="who" maxlength="120" autocomplete="name"></label><p><button>Send it</button></p></form>
${asked !== '' ? `<h2>What you asked a person</h2><ul class="plain">${asked}</ul>` : ''}${
      o.assistant !== null
        ? `<details class="card"><summary><b>Let your assistant ask</b></summary><p>Claude, ChatGPT and other assistants that take connectors can ask the same questions. Add a connector there with this address, and no sign-in:</p><label class="field">Address for your assistant<input readonly value="${esc(o.assistant)}"></label></details>`
        : ''
    }<p class="soft">Nothing you ask here changes a record or agrees to anything. This page works until ${day(link.endsAt)}.</p>`,
  );
}
export const tooManyPage = (): ApiResponse =>
  htmlPage(429, 'Too many questions', '<h1>Too many questions at once</h1><p>Wait a minute, then open the page again.</p>');
