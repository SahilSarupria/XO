/** ADR 0131 — the part of the Ask box that answers with a picture. */
import { nextViews, stemsOf, type Means, type OurWord, type Read, type Table, type View } from '@xo/pictures';
import { askTables, listWords, readMeans, readView, tablesHere, todayOf, type Asked, type Where } from '../pictures/service.js';
import type { AskAnswer } from './ask-types.js';

export interface PictureAsked {
  readonly tables: readonly Table[];
  readonly words: readonly OurWord[];
  readonly today: number;
  readonly asked: Asked;
}
/** The picture that is on the screen: the last answer of this conversation, where that was one. */
export function lastView(
  history: readonly { readonly role: string; readonly card?: Readonly<Record<string, unknown>> }[],
): View | undefined {
  // a card about something else in between does not take the picture off the screen
  const last = [...history]
    .reverse()
    .filter((m) => m.role === 'assistant')
    .slice(0, 4)
    .find((m) => m.card?.['kind'] === 'show');
  return last?.card?.['view'] as View | undefined;
}
export async function askForPicture(
  c: Where,
  text: string,
  before: unknown,
  meaning: unknown,
  now = new Date(),
  /** Only of these files: the ones a person attached. */
  only?: ReadonlySet<string>,
): Promise<PictureAsked> {
  const [all, kept] = await Promise.all([tablesHere(c, now), listWords(c)]);
  const tables = only === undefined ? all : all.filter((t) => only.has(t.source));
  const said = (meaning ?? {}) as Record<string, unknown>;
  const once: OurWord[] =
    meaning === undefined
      ? []
      : [{ word: typeof said['word'] === 'string' ? said['word'].slice(0, 60) : '', means: readMeans(said['means'], tables) }];
  // what was just said counts before what was kept
  const words = [...once, ...kept.map((w): OurWord => ({ word: w.word, means: w.means }))];
  const today = todayOf(now);
  return { tables, words, today, asked: tables.length === 0 ? {} : askTables(text, tables, words, today, onScreen(before, tables)) };
}
/** The picture the person is looking at, where its rows are still here. */
function onScreen(raw: unknown, tables: readonly Table[]): View | undefined {
  if (raw === undefined) return undefined;
  try {
    return readView(raw, tables).view;
  } catch {
    return undefined;
  }
}
const asOf = (m: Means): string =>
  m.kind === 'column' ? m.column : m.kind === 'rows' ? ('is' in m.test ? m.test.is.join(' or ') : m.test.column) : '';
export function showAnswer(p: PictureAsked, text: string, d: NonNullable<Asked['drawn']>, byModel = false): AskAnswer {
  const table = p.tables.find((t) => t.id === d.view.table)!;
  const { source } = table;
  const stems = ` ${stemsOf(text).join(' ')} `;
  const ours = p.words.filter(
    (w) => w.word !== '' && w.means.source === source && w.means.kind !== 'nothing' && stems.includes(` ${stemsOf(w.word).join(' ')} `),
  );
  return {
    kind: 'show',
    view: d.view,
    picture: d.picture,
    next: nextViews(d.view, table, p.today),
    ...(ours.length > 0 ? { ours: ours.slice(0, 4).map((w) => ({ word: w.word, as: asOf(w.means) })) } : {}),
    ...(byModel ? { byModel: true as const } : {}),
  };
}
export function meanAnswer(text: string, u: Extract<Read, { ok: false }>): AskAnswer {
  const question =
    u.why === 'nothing_called'
      ? `Nothing here is called “${u.word}”. Which do you mean?`
      : u.why === 'which'
        ? u.word !== ''
          ? `Which “${u.word}”?`
          : 'Which one?'
        : u.choices.every((c) => c.means?.kind === 'nothing')
          ? `XO does not know “${u.word}” here.`
          : `What does “${u.word}” mean here?`;
  return { kind: 'mean', why: u.why, word: u.word, question, asked: text, choices: u.choices };
}

/** "What can you do?": answered with everything there is, not with a paragraph about it. */
const MENU =
  /^\s*(?:(?:so\s+)?what\s+(?:all\s+)?(?:can|could|does|do)\s+(?:you|xo|this|it|i)\s+(?:do|help)(?:\s+(?:with|for\s+(?:me|us)|here))?|what\s+is\s+(?:xo|this)(?:\s+for)?|(?:show|give)\s+me\s+(?:everything|what\s+(?:you|xo)\s+can\s+do)|how\s+(?:can|do)\s+(?:you|xo|i)\s+(?:help|start|begin|use\s+(?:this|xo))(?:\s+me|\s+us)?|help(?:\s+me)?|get(?:ting)?\s+started|features?|menu)\s*[?.!]*\s*$/i;
export const asksForMenu = (text: string): boolean => MENU.test(text);

/** The address of an app's connector, pasted into the chat. Only its host is kept: the rest of an address can hold a key. */
export function connectorAddress(text: string): { readonly host: string; readonly without: string } | undefined {
  const m = /\bhttps:\/\/[^\s<>"“”]+/i.exec(text);
  if (m === null) return undefined;
  let u: URL;
  try {
    u = new URL(m[0].replace(/[.,;!?)]+$/, ''));
  } catch {
    return undefined;
  }
  const looks =
    /(?:^|\.)mcp\.|^mcp[.-]/i.test(u.hostname) ||
    /\/(?:mcp|sse)(?:\/|$)/i.test(u.pathname) ||
    /\bconnector\b/i.test(text.replace(m[0], ''));
  return looks ? { host: u.host, without: text.replace(m[0], u.host).trim() } : undefined;
}
