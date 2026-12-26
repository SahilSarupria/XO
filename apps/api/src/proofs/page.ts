/**
 * ADR 0106 — what a bank, an auditor or a lawyer opens: the proof as it was made, what has happened to each line since, and a place
 * to check a file they were handed. Plain HTML with no script, no account and no cookie, like the pages of ADR 0101.
 */
import { SINCE_WORDS, STANDING_WORDS, VOICE_WORDS, type Proof, type SealCheck } from '@xo/sealed-files';
import { htmlPage, money } from '../both-sides/page.js';
import type { ApiResponse } from '../http/types.js';
import type { KeptProof, LineSince } from './service.js';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const day = (iso: string): string =>
  new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
export const headingOf = (p: Proof): string => {
  const parties = [...new Set(p.lines.map((l) => l.party))];
  return parties.length === 1 ? `What ${parties[0]!} owes ${p.from}` : `What ${parties.length} companies owe ${p.from}`;
};

export const closedProofPage = (): ApiResponse =>
  htmlPage(
    404,
    'This link does not open',
    '<h1>This link does not open</h1><p>It may have ended, been replaced by a newer one, or been cut short when it was copied. Ask whoever sent it for a new link.</p><p class="soft">If you hold a file, do not rely on it while its link does not open.</p>',
  );

export function proofStatusPage(k: KeptProof, now: { readonly lines: readonly LineSince[]; readonly stillOpen: number }): ApiResponse {
  const p = k.sealed.body;
  const several = new Set(p.lines.map((l) => l.party)).size > 1;
  const same = now.lines.every((l) => l.since === 'stands');
  const twice = now.lines.filter((l) => l.alsoIn > 0).length;
  const rows = p.lines
    .map((l, n) => {
      const s = now.lines[n]!;
      const left = s.outstanding !== l.outstanding ? `, ${money(s.outstanding, p.currency)} open` : '';
      return `<div class="card"><table><tbody><tr><th scope="row">${esc(several ? `${l.party}, ${l.reference}` : l.reference)}</th><td class="n"><strong>${esc(money(l.outstanding, p.currency))}</strong></td></tr>
<tr><td>In the file</td><td>${esc(STANDING_WORDS[l.standing])}${l.due !== undefined ? `; due ${day(l.due)}` : ''}</td></tr>
<tr><td>Today</td><td><strong>${esc(SINCE_WORDS[s.since])}</strong>${esc(left)}</td></tr>${
        s.alsoIn > 0
          ? `<tr><td>Also offered</td><td>${s.alsoIn === 1 ? 'This line is in another file made for someone else' : `This line is in ${s.alsoIn} other files`}</td></tr>`
          : ''
      }</tbody></table><details><summary>What is on record</summary><table><tbody>${l.entries
        .map((e) => `<tr><td>${day(e.at)}<br><span class="soft">${esc(VOICE_WORDS[e.voice])}</span></td><td>${esc(e.words)}</td></tr>`)
        .join('')}</tbody></table></details></div>`;
    })
    .join('');
  return htmlPage(
    200,
    headingOf(p),
    `<h1>${esc(headingOf(p))}</h1>
<p class="soft">Made for ${esc(p.madeFor)} on ${day(p.madeAt)}. ${
      p.fromDomain !== undefined ? `XO checked that ${esc(p.from)} controls ${esc(p.fromDomain)}. ` : ''
    }This page reads the records of ${esc(p.from)} as they are now.</p>
<p class="note${same && twice === 0 ? ' good' : ''}" role="status">${
      same
        ? '<strong>Everything in the file still stands today.</strong>'
        : `<strong>Something has changed since the file was made.</strong> ${esc(money(now.stillOpen, p.currency))} of ${esc(money(p.total, p.currency))} is still open.`
    }${twice > 0 ? ` <strong>${twice === 1 ? 'One line is' : `${twice} lines are`} also in a file made for someone else.</strong>` : ''}</p>
<p>${esc(money(p.total, p.currency))} in the file. ${
      p.inTheirWords > 0
        ? `${p.inTheirWords >= p.total ? 'All' : esc(money(p.inTheirWords, p.currency))} of it is in the other side’s own words: they confirmed it or gave a day they will pay.`
        : 'None of it has been confirmed by the other side.'
    }${p.leftOut > 0 ? ` ${p.leftOut === 1 ? '1 other open line' : `${p.leftOut} other open lines`} with the same companies ${p.leftOut === 1 ? 'is' : 'are'} not in the file.` : ''}</p>
${rows}
<form method="get"><p class="row"><button name="file" value="1">Keep the sealed file</button></p></form>
<p class="soft">This shows what was recorded, whose word it is and when. It is not legal advice, and XO does not decide what is owed. Names are as people gave them. This link works until ${day(k.expiresAt)}.</p>`,
  );
}

const CHECK_FORM = `<form method="post" enctype="multipart/form-data"><div class="card"><label class="field">The file you were given (.html or .json)<input type="file" name="file" accept=".html,.json,text/html,application/json" required></label><p class="row"><button type="submit">Check it</button></p></div></form>`;
export const checkPage = (): ApiResponse =>
  htmlPage(
    200,
    'Check a file XO sealed',
    `<h1>Check a file XO sealed</h1><p>Choose the file. This page says whether it is as it was made, and whether it was made here. The file is read and not kept.</p>${CHECK_FORM}`,
  );
export function checkedPage(r: { readonly check: SealCheck; readonly ours: boolean; readonly proof?: Proof }): ApiResponse {
  const { check, proof } = r;
  const body = !check.ok
    ? check.why === 'not_a_sealed_file'
      ? '<p class="note" role="alert"><strong>This is not a file XO sealed.</strong> Nothing in it can be checked.</p>'
      : '<p class="note" role="alert"><strong>This file has been changed since it was made.</strong> Do not rely on anything in it.</p>'
    : r.ours
      ? `<p class="note good" role="status"><strong>This file was made here and has not been changed.</strong>${
          proof !== undefined
            ? ` It says ${esc(headingOf(proof).replace(/^What /, 'what '))}: ${esc(money(proof.total, proof.currency))}, made for ${esc(proof.madeFor)} on ${day(proof.madeAt)}.`
            : ''
        }</p>${proof !== undefined ? '<p>To see whether it is still true today, open the link that came with it.</p>' : ''}`
      : `<p class="note" role="alert"><strong>This file was not made here.</strong> It has not been changed since somebody sealed it, but this address cannot say who. Its key is ${esc(check.keyId)}.</p>`;
  return htmlPage(
    check.ok && r.ours ? 200 : 422,
    'Check a file XO sealed',
    `<h1>Check a file XO sealed</h1>${body}<h1>Check another</h1>${CHECK_FORM}`,
  );
}
