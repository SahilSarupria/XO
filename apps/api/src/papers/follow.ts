/** ADR 0144 — what is said after a table of papers was shown: a column more or less, a row for each line, its name; or a table by its name. */
import { norm, PAPER_CALLED, readAsk, says, type Want } from '@xo/papers';
import type { Where } from '../ways/service.js';
import { keepGoing, keepHere, rename, setColumns, type Helper } from './service.js';
import { getTable, tablesOf, type PaperTable } from './store.js';

const LEAD = /^(?:(?:please|can\s+you|could\s+you|now|ok(?:ay)?|and|also|then|xo)[\s,]+)*/i;
const ADD = /^(?:add|include|put\s+in|with)\s+(?!up\b)/i;
const ALSO = /^(?:\s*(?:and|also|plus)\s+)(?:the\s+|their\s+|a\s+)?[^?]{2,70}$/i;
const OUT = /^(?:take\s+out|remove|drop|leave\s+out|without|delete|hide|lose)\s+(?:the\s+)?(.+?)(?:\s+columns?)?\s*[.!]?$/i;
const EACH_LINE =
  /\b(?:one|a)\s+(?:row|line)\s+(?:for|per)\s+(?:each|every)?\s*(?:line|item|thing|product|transaction|entry)\b|^itemi[sz]e\b|\b(?:split|break)\s+(?:it|them|these)\s+(?:up\s+)?(?:into|down\s+(?:into|by))\s+(?:lines|items)\b|^(?:show|list|give\s+me)\s+(?:me\s+)?(?:every|each|all\s+the|the)\s+(?:line|item|transaction)s?\b/i;
const EACH_PAPER = new RegExp(String.raw`\b(?:one|a)\s+(?:row|line)\s+(?:for|per)\s+(?:each|every)?\s*(?:${PAPER_CALLED})\b`, 'i');
const NAME = /^(?:call|name|rename)\s+(?:it|this|that|them|the\s+table|the\s+list)\s+(?:to\s+|as\s+)?["“”']?(.+?)["“”']?\s*[.!]?$/i;
const EVERY =
  /\b(?:from\s+now\s+on|every\s+time|always|keep\s+(?:adding|doing|going)|new\s+ones\s+(?:too|as\s+well)|the\s+next\s+ones?)\b/i;

const alike = (t: PaperTable, said: string): number => {
  const n = norm(said);
  const exact = t.columns.findIndex((c) => norm(c.title) === n);
  if (exact >= 0) return exact;
  const w: Want | undefined = readAsk(said).wants[0];
  if (w === undefined) return -1;
  const best = t.columns
    .map((c, i) => ({
      i,
      s: c.want?.concept !== undefined && c.want.concept === w.concept && w.own.join() === c.want.own.join() ? 1 : says(w, c.title),
    }))
    .sort((a, b) => b.s - a.s)[0];
  return best !== undefined && best.s >= 0.6 ? best.i : -1;
};

/** The table changed as they said, or nothing where they talk of something else. */
export async function followTable(
  c: Where,
  me: string,
  tableId: string,
  text: string,
  may: { readonly keep: boolean; readonly help?: Helper },
): Promise<PaperTable | undefined> {
  const t = await getTable(c, tableId, me).catch(() => undefined);
  if (t === undefined || text.length > 200) return undefined;
  const said = text.trim().replace(LEAD, '');
  const name = NAME.exec(said);
  if (name !== null) return rename(c, t, name[1]!);
  if (!t.lines && EACH_LINE.test(said)) return setColumns(c, t, [], true);
  if (t.lines && EACH_PAPER.test(said)) return setColumns(c, t, ['Who sent it', 'Date', 'Total'], false, may.help);
  if (EVERY.test(said) && said.length < 90 && may.keep) return keepGoing(c, t.kept === undefined ? await keepHere(c, t) : t, true);
  const out = OUT.exec(said);
  if (out !== null) {
    const gone = out[1]!.split(/\s*(?:,|\band\b)\s*/i).map((x) => alike(t, x));
    if (gone.some((i) => i < 0) || gone.length >= t.columns.length || t.lines) return undefined;
    return setColumns(
      c,
      t,
      t.columns.filter((_, i) => !gone.includes(i)).map((x) => x.title),
    );
  }
  const add = ADD.test(said) ? said.replace(ADD, '') : ALSO.test(text) ? said : undefined;
  if (add !== undefined && !t.lines) {
    const a = readAsk(add.replace(/\s+columns?\s*[.!]?$/i, ''));
    const fresh = a.wants.filter((w) => !t.columns.some((x) => x.title.toLowerCase() === w.title.toLowerCase()));
    if (fresh.length === 0 || a.left.length > 0 || a.lines) return undefined;
    return setColumns(c, t, [...t.columns.map((x) => x.title), ...fresh.map((w) => w.title)], t.lines, may.help);
  }
  return undefined;
}
/** "Show my bills": a table of theirs, by its whole name. */
export async function tableNamed(c: Where, me: string, text: string): Promise<PaperTable | undefined> {
  const m =
    /^(?:(?:please\s+)?(?:open|show(?:\s+me)?|go\s+to|back\s+to|where\s+(?:is|are))\s+)(?:my\s+|our\s+|the\s+)?(?:(?:table|list)\s+(?:of\s+)?)?["“]?(.{2,80}?)["”]?\s*[.?!]*$/i.exec(
      text.trim(),
    );
  if (m === null) return undefined;
  const n = norm(m[1]!);
  const mine = await tablesOf(c, me);
  return mine.find((t) => norm(t.name) === n) ?? undefined;
}
