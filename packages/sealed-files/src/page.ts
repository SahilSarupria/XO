import { createHash } from 'node:crypto';
import { BROWSER_SEAL, escapeHtml, PAGE_CSS } from './browser.js';
import { STANDING_WORDS, VOICE_WORDS, type Proof } from './proof.js';
import { embedded, type Sealed } from './seal.js';

const sha = (s: string): string => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;

/** One file, one page: its data, its own script and nothing loaded. The browser runs only the script the page was made with. */
export function selfContained(title: string, sealed: Sealed<unknown>, script: string, noScript: string): string {
  const css = PAGE_CSS;
  const js = `${BROWSER_SEAL}${script}`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${sha(js)}; style-src ${sha(css)}; base-uri 'none'; form-action 'none'"><title>${escapeHtml(title)}</title><style>${css}</style></head><body><main id="main"><noscript><p>${escapeHtml(noScript)}</p></noscript></main>${embedded(sealed)}<script>${js}</script></body></html>`;
}

export const jsString = (v: unknown): string => JSON.stringify(v).replace(/</g, '\\u003c');

/**
 * The proof as a file to hand over. Everything shown is read from the sealed data after it is checked. A page that checks itself
 * could itself be a fake, so it says where else to check: XO's own address, from its own records.
 */
export function proofPage(sealed: Sealed<Proof>, at: { readonly link?: string; readonly check?: string } = {}): string {
  const p = sealed.body;
  const parties = [...new Set(p.lines.map((l) => l.party))];
  const title = `What ${parties.length === 1 ? parties[0]! : `${parties.length} companies`} ${parties.length === 1 ? 'owes' : 'owe'} ${p.from}`;
  const script = String.raw`
const STANDING=${jsString(STANDING_WORDS)},VOICE=${jsString(VOICE_WORDS)},AT=${jsString(at)};
const main=document.getElementById('main'),p=file.body,add=(...x)=>x.forEach(e=>main.append(e));
const parties=[...new Set(p.lines.map(l=>l.party))];
(async()=>{
  const s=await checkSeal(file).catch(()=>'cannot');
  const seal=$('div','seal');seal.dataset.s=s;seal.setAttribute('role','status');
  seal.append($('strong','',s==='whole'?'The seal is whole. ':s==='changed'?'This file has been changed. ':'This browser cannot check the seal. '),
    s==='whole'?'Nothing in this file has changed since '+day(p.madeAt)+'.':s==='changed'?'Do not rely on anything in it.':'Open the file in a current Chrome, Edge, Firefox or Safari.');
  if(AT.link||AT.check){const w=$('p','soft','A page that checks itself could be a fake. ');
    if(AT.link){const a=$('a','','See it at the address it was made at');a.href=AT.link;a.rel='noreferrer';w.append(a,', which also says if it is still true.')}
    else{const a=$('a','','Check the file at '+AT.check);a.href=AT.check;a.rel='noreferrer';w.append(a,'.')}
    seal.append(w)}
  else seal.append($('p','soft','A page that checks itself could be a fake: open the link that came with it too. The link also says if this is still true.'));
  add($('h1','','What '+(parties.length===1?parties[0]+' owes ':parties.length+' companies owe ')+p.from));
  add($('p','soft','Made for '+p.madeFor+' on '+day(p.madeAt)+', from records as they stood on '+day(p.asOf)+'.'+(p.fromDomain?' XO checked that '+p.from+' controls '+p.fromDomain+'.':'')),seal);
  if(s==='changed')return;
  add($('p','big',money(p.total,p.currency)));
  add($('p','',(p.inTheirWords<=0?'None of it has been confirmed by the other side.':(p.inTheirWords>=p.total?'All':money(p.inTheirWords,p.currency))+' of it is in their own words: they confirmed it or gave a day they will pay.')));
  if(p.leftOut>0)add($('p','soft',p.leftOut+(p.leftOut===1?' other open line':' other open lines')+' with the same companies '+(p.leftOut===1?'is':'are')+' not in this file.'));
  const docs=new Map();
  for(const l of p.lines){
    const c=$('section','card'),t=$('div','top');
    t.append($('h3','',(parties.length>1?l.party+', ':'')+l.reference),$('strong','num',money(l.outstanding,p.currency)));
    const m=[l.outstanding!==l.amount?'of '+money(l.amount,p.currency):'',l.due?'due '+day(l.due):'',l.daysLate>0?l.daysLate+(l.daysLate===1?' day late':' days late'):''].filter(Boolean).join(', ');
    const g=$('span','tag',STANDING[l.standing]);g.dataset.s=l.standing;
    c.append(t,$('p','soft',m),g);
    const o=$('ol','log');
    for(const e of l.entries){const li=$('li'),w=$('div','who');w.append($('span','v',VOICE[e.voice]),day(e.at));li.append(w,$('div','',e.words));o.append(li);if(e.document){docs.set(e.document,[...(docs.get(e.document)||[]),l.reference])}}
    c.append(o);add(c)}
  if(docs.size){const c=$('section','card noprint');c.append($('h3','','Is this the same document?'),$('p','soft','Choose a document you were given. This page compares it with the ones XO read. The document stays on your device.'));
    const i=$('input');i.type='file';i.setAttribute('aria-label','A document to compare');const r=$('p');r.setAttribute('role','status');
    i.onchange=async()=>{const f=i.files[0];if(!f)return;const h=docs.get(await sha(await f.arrayBuffer()));r.textContent=h?'Yes. It is exactly the document XO read for '+[...new Set(h)].join(', ')+'.':'No. It is not one of the documents behind this file, or it was changed after XO read it.'};
    c.append(i,r);add(c)}
  add($('p','soft','This shows what was recorded, whose word it is and when. It is not legal advice, and XO does not decide what is owed. Names are as people gave them.'));
  add($('p','soft','File '+p.proofId+', key '+file.seal.keyId));
})();`;
  return selfContained(title, sealed, script, 'This page needs JavaScript to check its seal and show what is in it.');
}
