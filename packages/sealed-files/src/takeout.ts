/**
 * Everything a business settled, in one file it keeps. It opens in any browser with no XO, no model and no connection, and it still
 * answers: a question the business has settled is answered as XO would answer it, for one row or for a whole list.
 */
import { selfContained } from './page.js';
import type { Sealed } from './seal.js';

export interface TakenStep {
  /** As XO names the step: part of what a question's digest is made of. */
  readonly id: string;
  readonly instruction: string;
  readonly into: readonly string[];
  readonly labels?: readonly string[];
  /** The columns its rows had, so a person knows what to fill in. */
  readonly columns: readonly string[];
  readonly readsDocument: boolean;
  /** Settled answers by the question's digest: the questions themselves are not in the file. */
  readonly answers: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly rules: readonly {
    readonly when: { readonly column: string; readonly op: 'is' | 'says'; readonly value: string };
    readonly column: string;
    readonly then: string;
    readonly words: string;
  }[];
}
export type Cell = string | number | null;
/** One list of things, shown as a table and saved as a spreadsheet. */
export interface TakenTable {
  readonly name: string;
  readonly about: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly Cell[])[];
}
export interface Takeout {
  readonly format: 'xo.takeout.v1';
  readonly from: string;
  readonly madeAt: string;
  readonly steps: readonly TakenStep[];
  readonly tables: readonly TakenTable[];
  /** The full records behind the tables, for another system to read. */
  readonly records: Readonly<Record<string, unknown>>;
}

/** The rules of `@xo/judgments` as a browser runs them: the same question gets the same digest, and the same rule fires. */
export const BROWSER_DECIDE = String.raw`
const tidy=s=>s.normalize('NFC').replace(/\s+/g,' ').trim(),low=s=>tidy(s).toLowerCase();
const STOP=new Set('about after again also been before being below between both could does doing down during each from further have having here hers into itself just more most much must only other ours over same should some such than that their them then there these they this those through under until very were what when where which while whom will with would your yours please hello dear regards thank thanks'.split(' '));
const wordsOf=s=>new Set((low(s).match(/\p{L}[\p{L}\p{N}'-]{3,29}/gu)||[]).filter(w=>!STOP.has(w)).slice(0,400));
async function questionId(step,fields,text){
  const f=Object.entries(fields).map(([k,v])=>[tidy(k),tidy(v)]).filter(([,v])=>v!=='').sort(([a],[b])=>a<b?-1:a>b?1:0);
  return'jq_'+(await sha(JSON.stringify([step,f,!text||text.trim()===''?null:tidy(text)]))).slice(0,24);
}
const meets=(fields,text,c)=>{
  if(c.column==='(document)')return!!text&&wordsOf(text).has(c.value);
  const e=Object.entries(fields).find(([k])=>low(k)===low(c.column));
  return!!e&&(c.op==='is'?low(e[1])===c.value:wordsOf(e[1]).has(c.value));
};
async function decide(step,fields,text){
  const a=step.answers[await questionId(step.id,fields,text)];
  if(a)return{answer:a,why:'You settled exactly this before.'};
  const out={};let why='';
  for(const column of step.into){
    const hits=step.rules.filter(r=>r.column===column&&meets(fields,text,r.when));
    if(!hits.length||new Set(hits.map(r=>r.then)).size!==1)return null;
    out[column]=hits[0].then;why=why||hits[0].words;
  }
  return{answer:out,why:'By your rule: '+why+'.'};
}
const parseCsv=t=>{const rows=[];let row=[],cell='',q=false;t=t.replace(/^\uFEFF/,'');
  for(let i=0;i<t.length;i++){const c=t[i];if(q){if(c==='"'){if(t[i+1]==='"'){cell+='"';i++}else q=false}else cell+=c}
    else if(c==='"')q=true;else if(c===','){row.push(cell);cell=''}else if(c==='\n'||c==='\r'){if(c==='\r'&&t[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell=''}else cell+=c}
  if(cell!==''||row.length){row.push(cell);rows.push(row)}return rows.filter(r=>r.some(x=>x.trim()!==''))};
const csvCell=v=>{let s=v===null||v===undefined?'':String(v);if(typeof v==='string'&&(/^[=+@\t\r]/.test(s)||/^-(?![\d.,]+$)/.test(s)))s="'"+s;return/[",\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s};
const toCsv=rows=>rows.map(r=>r.map(csvCell).join(',')).join('\r\n')+'\r\n';
`;

export function takeoutPage(sealed: Sealed<Takeout>): string {
  const t = sealed.body;
  const script = String.raw`${BROWSER_DECIDE}
const main=document.getElementById('main'),t=file.body,add=(...x)=>x.forEach(e=>main.append(e));
const save=(name,text,type)=>{const a=$('a');a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name.replace(/[^\p{L}\p{N}._ -]/gu,' ').trim();document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1e4)};
const NONE='Nobody has settled this one, so a person decides.';
(async()=>{
  const s=await checkSeal(file).catch(()=>'cannot');
  add($('h1','','Everything '+t.from+' settled in XO'),$('p','soft','Made on '+day(t.madeAt)+'. This file works without XO, without AI and without the internet. Keep a copy somewhere safe.'));
  const seal=$('div','seal');seal.dataset.s=s;seal.append($('strong','',s==='whole'?'Unchanged since it was made.':s==='changed'?'This file has been changed since it was made.':'This browser cannot check whether the file was changed.'));add(seal);
  if(t.steps.length){
    add($('h2','','Ask it'));const card=$('section','card'),pick=$('select'),box=$('div'),out=$('div');out.setAttribute('role','status');
    t.steps.forEach((x,i)=>{const o=$('option','',x.instruction.slice(0,90)+' ('+x.into.join(', ')+')');o.value=i;pick.append(o)});
    const l=$('label','','What to decide');l.append(pick);card.append(l,box,out);add(card);
    const show=()=>{const x=t.steps[pick.value];box.replaceChildren();out.replaceChildren();
      box.append($('p','soft',Object.keys(x.answers).length+' settled answers'+(x.rules.length?' and '+x.rules.length+(x.rules.length===1?' rule':' rules'):'')+'.'));
      const f=$('form'),ins=x.columns.map(c=>{const i=$('input'),b=$('label','',c);i.name=c;b.append(i);f.append(b);return i});let doc;
      if(x.readsDocument){doc=$('textarea');doc.rows=4;const b=$('label','','The text of the document');b.append(doc);f.append(b)}
      const go=$('button','','What would XO say?');f.append(go);
      f.onsubmit=async e=>{e.preventDefault();const r=await decide(x,Object.fromEntries(ins.map(i=>[i.name,i.value])),doc&&doc.value);
        out.replaceChildren($('p','big',r?x.into.map(c=>(x.into.length>1?c+': ':'')+r.answer[c]).join(', '):'Not settled'),$('p','soft',r?r.why:NONE))};
      box.append(f);
      const many=$('label','','Or a whole list at once: a CSV file with these columns'),i=$('input');i.type='file';i.accept='.csv,text/csv';many.append(i);const said=$('p','soft');said.setAttribute('role','status');
      i.onchange=async()=>{const file=i.files[0];if(!file)return;const rows=parseCsv(await file.text()),head=rows[0]||[];
        const missing=x.columns.filter(c=>!head.some(h=>low(h)===low(c)));if(!rows.length||missing.length===x.columns.length&&x.columns.length){said.textContent='That file has none of these columns: '+x.columns.join(', ')+'.';return}
        const at=x.columns.map(c=>head.findIndex(h=>low(h)===low(c)));let n=0;const done=[[...head,...x.into,'Why']];
        for(const row of rows.slice(1)){const r=await decide(x,Object.fromEntries(x.columns.map((c,k)=>[c,at[k]<0?'':row[at[k]]||''])));if(r)n++;done.push([...head.map((_,k)=>row[k]||''),...x.into.map(c=>r?r.answer[c]:''),r?r.why:NONE])}
        said.textContent=n+' of '+(rows.length-1)+' rows decided. The answers are in the file that was saved.';save(file.name.replace(/\.csv$/i,'')+' decided.csv',toCsv(done),'text/csv')};
      box.append(many,said)};
    pick.onchange=show;show()}
  if(t.tables.length)add($('h2','','What is in it'));
  for(const b of t.tables){const d=$('details','card'),h=$('summary');h.append($('strong','',b.name),' ',$('span','soft',b.rows.length+(b.rows.length===1?' row. ':' rows. ')+b.about));
    const w=$('div','scroll'),tb=$('table'),hr=$('tr');b.columns.forEach(c=>hr.append($('th','',c)));tb.append(hr);
    b.rows.slice(0,200).forEach(r=>{const x=$('tr');r.forEach(v=>x.append($('td',typeof v==='number'?'num':'',v===null?'':typeof v==='number'?v.toLocaleString('en-IN'):v)));tb.append(x)});w.append(tb);
    const go=$('button','quiet','Save as a spreadsheet');go.onclick=()=>save(b.name+'.csv',toCsv([b.columns,...b.rows]),'text/csv');
    d.append(h,...(b.rows.length>200?[$('p','soft','The first 200 are shown; the spreadsheet has them all.')]:[]),w,go);add(d)}
  const all=$('button','quiet','Save every record, for another system to read');all.onclick=()=>save('xo records.json',JSON.stringify(file,null,1),'application/json');add($('p').appendChild(all).parentNode);
})();`;
  return selfContained(`Everything ${t.from} settled in XO`, sealed, script, 'This page needs JavaScript to show what is in it.');
}
