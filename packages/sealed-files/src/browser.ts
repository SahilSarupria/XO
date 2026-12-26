/**
 * What a page needs to check its own seal in the reader's browser: the same canonical text, SHA-256 and Ed25519 as `seal.ts`, with
 * nothing loaded from anywhere. A browser that cannot check says so; it never shows a seal as whole that it did not check.
 */
export const BROWSER_SEAL = String.raw`
const $=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!==undefined)e.textContent=x;return e};
const canonical=v=>Array.isArray(v)?'['+v.map(x=>canonical(x===undefined?null:x)).join(',')+']':v!==null&&typeof v==='object'?'{'+Object.entries(v).filter(([,x])=>x!==undefined).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>JSON.stringify(k)+':'+canonical(x)).join(',')+'}':JSON.stringify(v);
const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const sha=async x=>hex(await crypto.subtle.digest('SHA-256',typeof x==='string'?new TextEncoder().encode(x):x));
async function checkSeal(f){
  if(!globalThis.crypto||!crypto.subtle)return'cannot';
  if(await sha(canonical(f.body))!==f.seal.digest)return'changed';
  const der=bytes(f.seal.publicKey);
  if((await sha(der)).slice(0,32)!==f.seal.keyId)return'changed';
  let key;
  try{key=await crypto.subtle.importKey('spki',der,{name:'Ed25519'},false,['verify'])}catch{return'cannot'}
  return await crypto.subtle.verify({name:'Ed25519'},key,bytes(f.seal.value),new TextEncoder().encode(f.seal.digest))?'whole':'changed';
}
const day=s=>new Date(s.length===10?s+'T00:00:00Z':s).toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
const money=(n,c)=>(n<0?'-':'')+(c==='INR'?'\u20B9':c+' ')+Math.abs(n).toLocaleString(c==='INR'?'en-IN':'en-GB',{minimumFractionDigits:Number.isInteger(n)?0:2,maximumFractionDigits:2});
const file=JSON.parse(document.getElementById('sealed').textContent);
`;

export const PAGE_CSS = `
:root{color-scheme:light;--ink:#16181d;--soft:#565c69;--line:#d9dce3;--bg:#f5f6f8;--card:#fff;--act:#1d4ed8;--ok:#14713d;--bad:#a4262c;--warn:#8a5300}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:48rem;margin:0 auto;padding:1.5rem 1rem 4rem}
h1{font-size:1.5rem;line-height:1.25;margin:0 0 .5rem;text-wrap:balance}h2{font-size:1.1rem;margin:1.75rem 0 .5rem}h3{font-size:1rem;margin:0}
p{margin:.5rem 0;overflow-wrap:anywhere}.soft{color:var(--soft)}.big{font-size:1.9rem;font-weight:650;line-height:1.15;margin:.75rem 0 .1rem;font-variant-numeric:tabular-nums}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:1rem;margin:1rem 0}
.top{display:flex;gap:.25rem 1rem;justify-content:space-between;flex-wrap:wrap;align-items:baseline}.num{font-variant-numeric:tabular-nums;white-space:nowrap}
.seal{border-left:4px solid var(--soft);background:var(--card);padding:.7rem .9rem;margin:1rem 0}.seal[data-s=whole]{border-color:var(--ok)}.seal[data-s=changed]{border-color:var(--bad)}.seal[data-s=cannot]{border-color:var(--warn)}
.tag{display:inline-block;font-size:.85rem;font-weight:600;padding:.1rem .55rem;border-radius:99px;border:1px solid currentColor;color:var(--soft)}
.tag[data-s=they_agree],.tag[data-s=they_promised],.tag[data-s=stands],.tag[data-s=paid]{color:var(--ok)}.tag[data-s=in_dispute],.tag[data-s=they_differ],.tag[data-s=disputed]{color:var(--bad)}.tag[data-s=part_paid],.tag[data-s=changed],.tag[data-s=gone]{color:var(--warn)}
ol.log{list-style:none;margin:.75rem 0 0;padding:0}ol.log li{display:grid;grid-template-columns:8.5rem 1fr;gap:.1rem .9rem;padding:.55rem 0;border-top:1px solid var(--line)}ol.log .who{font-size:.85rem;color:var(--soft)}ol.log .v{font-weight:600;color:var(--ink);display:block}
label{display:block;font-size:.9rem;color:var(--soft);margin:.5rem 0}input,select,textarea{font:inherit;color:var(--ink);padding:.5rem .6rem;border:1px solid #aab0bd;border-radius:7px;width:100%;background:#fff;display:block;margin-top:.2rem}
button,.btn{font:inherit;font-weight:600;border-radius:8px;padding:.6rem 1rem;cursor:pointer;border:1px solid var(--act);background:var(--act);color:#fff;text-decoration:none;display:inline-block}button.quiet,.btn.quiet{background:#fff;color:var(--act)}
:focus-visible{outline:3px solid #93b4ff;outline-offset:2px}a{color:var(--act)}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:.92rem}td,th{text-align:left;padding:.45rem .5rem .45rem 0;border-bottom:1px solid var(--line);vertical-align:top}
details button{margin-top:.75rem}
@media (max-width:36rem){ol.log li{grid-template-columns:1fr}}
@media print{body{background:#fff}.card{break-inside:avoid}.noprint{display:none}}`;

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
