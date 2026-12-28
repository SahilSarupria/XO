/**
 * ADR 0159 — the page where somebody says what counts for them, before they see what anybody else said: three taps for each respect, the one they would take, and
 * why. No account and no script. When they have said it, they see where that leads.
 */
import { createHash } from 'node:crypto';
import { COST, costWords, firstWords, lookAt, optionOf, valueWords, type Level } from '@xo/choosing';
import type { PageOut } from '../roads/page.js';
import type { KeptChoice, View } from './store.js';
import { asSeenBy } from './view.js';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const CSS = `
.op{list-style:none;margin:0 0 1.6rem;padding:0;display:grid;gap:.7rem}
.op>li{background:var(--card);border:1.5px solid var(--line);border-radius:14px;padding:.9rem 1rem}
.op h2{font-size:1.1rem;margin:0;overflow-wrap:anywhere;display:flex;justify-content:space-between;gap:.8rem}.op h2 b{white-space:nowrap}
.op p{margin:.3rem 0 0;color:var(--soft);font-size:.95rem;overflow-wrap:anywhere}
fieldset{border:0;margin:0 0 1rem;padding:0;min-width:0}legend{font-weight:600;padding:0;margin:0 0 .45rem;overflow-wrap:anywhere}
.lv{display:grid;grid-template-columns:repeat(3,1fr);gap:.5rem}
.lv label,.pk label{position:relative;display:flex;align-items:center;justify-content:center;text-align:center;min-height:2.9rem;padding:.4rem;border:1.5px solid var(--line);border-radius:12px;background:var(--card);cursor:pointer;overflow-wrap:anywhere}
.lv input,.pk input{position:absolute;opacity:0;inset:0;width:100%;height:100%;margin:0;cursor:pointer}
.lv label:has(input:checked),.pk label:has(input:checked){border-color:var(--act);box-shadow:inset 0 0 0 1.5px var(--act);font-weight:600}
.lv label:has(input:focus-visible),.pk label:has(input:focus-visible){outline:3px solid var(--act);outline-offset:3px}
.pk{display:grid;gap:.5rem}h3{font-size:1.15rem;margin:1.6rem 0 .8rem}
.why{display:block;margin:1rem 0 .4rem}.big{font-size:1.25rem;margin:.2rem 0 1rem}`;

const top = (sender: string, who: string): string => `<div class="top"><div><b>${esc(sender)}</b><span>For ${esc(who)}</span></div></div>`;
const foot = (sender: string): string =>
  `<footer>Only ${esc(sender)} sees what you say here. You can come back with the same link and change it until it is decided.</footer>`;
/** The respects they are asked about: those that tell the options apart. */
export const askedOf = (r: KeptChoice) =>
  r.aspects
    .filter((a) => a.id === COST || a.counts > 0 || new Set(r.options.map((o) => JSON.stringify(o.values[a.id]?.v ?? null))).size > 1)
    .slice(0, 9);
const live = (r: KeptChoice) => r.options.filter((o) => o.aside !== true);
/** What stands first is taken more often, so each of them sees the options in an order of their own; the same one every time they come back. */
export const mixed = (r: KeptChoice, who: string) => {
  const place = (id: string) => createHash('sha256').update(`${r.choiceId}|${who}|${id}`).digest('hex');
  return live(r)
    .map((o) => ({ o, at: place(o.id) }))
    .sort((a, b) => (a.at < b.at ? -1 : 1))
    .map((x) => x.o);
};

export function weighPage(r: KeptChoice, who: string, sender: string, problem?: string): PageOut {
  const mine = r.views.find((v) => v.who === who);
  const asked = askedOf(r);
  const cur = r.currency;
  const all = mixed(r, who);
  const options = all
    .map((o) => {
      const said = r.aspects.flatMap((a) => {
        const v = o.values[a.id];
        if (v === undefined || a.id === COST) return [];
        return [v.v === true ? a.name : v.v === false ? `no ${a.name.toLowerCase()}` : `${a.name}: ${valueWords(a, v, cur)}`];
      });
      const cost = costWords(r, o.id);
      return `<li><h2><span>${esc(o.name)}</span>${cost !== undefined ? `<b>${esc(cost)}</b>` : ''}</h2>${said.length > 0 ? `<p>${esc(said.slice(0, 8).join(' · '))}</p>` : ''}</li>`;
    })
    .join('');
  const level = (id: string, name: string) => {
    const now: Level | undefined = mine?.counts[id];
    const one = (l: Level, words: string) =>
      `<label><input type="radio" name="w_${id}" value="${l}"${(now ?? 2) === l || (now === 1 && l === 2) ? ' checked' : ''}>${words}</label>`;
    return `<fieldset><legend>${esc(name)}</legend><div class="lv">${one(0, 'No matter')}${one(2, 'Counts')}${one(3, 'A lot')}</div></fieldset>`;
  };
  const body = [
    top(sender, who),
    `<h1>${esc(r.name)}</h1>`,
    '<p class="hint">Say what counts for you, before you hear what the others think. This page never shows what anybody else said.</p>',
    problem !== undefined ? `<p class="box" role="alert">${esc(problem)}</p>` : '',
    `<ul class="op">${options}</ul>`,
    '<form method="post" action="?">',
    asked.length > 0 ? `<h3>What counts for you?</h3>${asked.map((a) => level(a.id, a.id === COST ? 'The price' : a.name)).join('')}` : '',
    `<h3>Which one would you take?</h3><fieldset><legend class="hp">Which one would you take?</legend><div class="pk">${all
      .map((o) => `<label><input type="radio" name="pick" value="${o.id}"${mine?.pick === o.id ? ' checked' : ''}>${esc(o.name)}</label>`)
      .join(
        '',
      )}<label><input type="radio" name="pick" value=""${mine !== undefined && mine.pick === undefined ? ' checked' : ''}>I cannot say</label></div></fieldset>`,
    `<label class="why" for="why">Anything the others should know?</label><textarea id="why" name="why" maxlength="300">${esc(mine?.why ?? '')}</textarea>`,
    `<button class="go">${mine === undefined ? 'Say it' : 'Change what I said'}</button></form>`,
    foot(sender),
  ].join('');
  return { title: `${r.name}: what counts for you`, body, css: CSS };
}
/** After it was said: where that leads, and what they chose. */
export function saidPage(r: KeptChoice, v: View, sender: string): PageOut {
  const mine = asSeenBy(r, v);
  const now = lookAt(mine);
  const pick = v.pick === undefined ? undefined : optionOf(r, v.pick)?.name;
  const body = [
    top(sender, v.who),
    '<h1>Thank you</h1>',
    r.people === true ? '' : `<p class="big">By what you say counts: <b>${esc(firstWords(mine, now))}</b></p>`,
    pick !== undefined
      ? `<p class="hint">You would take ${esc(pick)}.${now.first !== undefined && v.pick !== now.first && r.people !== true ? ' If that is not what you expected, something else counts for you. Say so on your page.' : ''}</p>`
      : '',
    '<div class="else"><a href="?">Look at it again</a></div>',
    foot(sender),
  ].join('');
  return { title: `${r.name}: thank you`, body, css: CSS };
}
/** It was decided: what, and why. */
export function decidedPage(r: KeptChoice, who: string, sender: string): PageOut {
  const d = r.decided!;
  return {
    title: `${r.name}: decided`,
    body: [
      top(sender, who),
      '<h1>It is decided</h1>',
      `<p class="big"><b>${esc(optionOf(r, d.option)?.name ?? '')}</b></p>`,
      d.why !== undefined ? `<p class="hint">${esc(d.why)}</p>` : '',
      '<p class="hint">Thank you for saying what counts for you.</p>',
      foot(sender),
    ].join(''),
    css: CSS,
  };
}
