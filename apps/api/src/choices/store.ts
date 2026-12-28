/**
 * ADR 0156 to 0159 — the choices of a workspace.
 *
 *   choices/<ch_…>.json     the options with what is known of each and where it stands, what counts, what was decided and why, and what colleagues said
 *
 * Which one comes first is never kept as a fact: it is worked out each time somebody looks. Only a decision keeps what it was like on its day.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Choice, Level } from '@xo/choosing';
import { NotFoundError } from '@xo/errors';
import { personKey } from '../roads/store.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import type { Where } from '../ways/service.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';

export const CHOICES = { kept: 200, past: 15, people: 40, rounds: 20 } as const;
export const WEIGH_PUBLIC_PREFIX = '/weigh/';

export interface Decided {
  readonly at: string;
  readonly by: string;
  readonly option: string;
  readonly why?: string;
  /** What came first by what counted on that day, and what it cost, in words. */
  readonly first?: string;
  readonly cost?: string;
}
/** What somebody says for themselves, before seeing the others. */
export interface View {
  readonly who: string;
  readonly at: string;
  readonly counts: Readonly<Record<string, Level>>;
  readonly pick?: string;
  readonly why?: string;
}
/** One time people were written to. */
export interface Round {
  readonly no: number;
  readonly at: string;
  readonly by: string;
  readonly jobId?: string;
  readonly to: readonly string[];
  readonly pages: Readonly<Record<string, string>>;
}
export interface KeptChoice extends Choice {
  readonly schema: 'xo.choice.v1';
  readonly choiceId: string;
  readonly at: string;
  readonly by: string;
  readonly changed: string;
  readonly timezone: string;
  readonly asked: string;
  readonly how: 'said' | 'papers' | 'list' | 'again' | 'handed';
  /** The assistant that handed it over; it waits for a person. */
  readonly handed?: string;
  /** Whom to write to about an option, where its paper says so. */
  readonly mail: Readonly<Record<string, string>>;
  readonly decided?: Decided;
  /** The day it is to be looked at again. */
  readonly look?: string;
  /** How it went, as a person here says. */
  readonly went?: { readonly at: string; readonly by: string; readonly how: 'well' | 'so' | 'badly'; readonly note?: string };
  readonly past: readonly { readonly at: string; readonly choice: Choice }[];
  readonly secret: string;
  /** Who was asked to say what counts for them. */
  readonly asks: readonly string[];
  readonly views: readonly View[];
  readonly rounds: readonly Round[];
  /** The choice it was made from. */
  readonly from?: string;
}
export const choiceOf = (c: Choice): Choice => ({
  name: c.name,
  ...(c.currency !== undefined ? { currency: c.currency } : {}),
  options: c.options,
  aspects: c.aspects,
  need: c.need,
  answers: c.answers,
  ...(c.people === true ? { people: true as const } : {}),
  ...(c.other === true ? { other: true as const } : {}),
});
export const state = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
export const newChoiceId = (): string => `ch_${randomBytes(10).toString('hex')}`;
export const newSecret = (): string => randomBytes(32).toString('base64url');
export const choiceKey = (id: string): string => {
  if (!/^ch_[0-9a-f]{20}$/.test(id)) throw new NotFoundError('there is no such choice');
  return `choices/${id}.json`;
};
export async function getChoice(c: Where, id: string): Promise<KeptChoice> {
  const r = await readDoc<KeptChoice>(state(c), choiceKey(id));
  if (r === undefined) throw new NotFoundError('there is no such choice');
  return r;
}
export const allChoices = async (c: Where): Promise<KeptChoice[]> =>
  (await listDocs<KeptChoice>(state(c), 'choices')).sort((a, b) => b.changed.localeCompare(a.changed));
export async function changeChoice(c: Where, id: string, f: (r: KeptChoice) => KeptChoice): Promise<KeptChoice> {
  const r = await updateDoc<KeptChoice>(state(c), c.workspace.workspaceId, choiceKey(id), (now) => {
    if (now === undefined) throw new NotFoundError('there is no such choice');
    return f(now);
  });
  return r!;
}
export async function keepChoice(c: Where, r: KeptChoice): Promise<KeptChoice> {
  await updateDoc<KeptChoice>(state(c), c.workspace.workspaceId, choiceKey(r.choiceId), () => r);
  // choices nobody made make room, the oldest first; a decision stays
  const open = (await allChoices(c)).filter((x) => x.decided === undefined && x.views.length === 0 && x.choiceId !== r.choiceId);
  for (const x of open.slice(CHOICES.kept)) await state(c).delete(choiceKey(x.choiceId));
  return r;
}

// ---- links ---------------------------------------------------------------------------------------------------------------------------------

const mac = (r: Pick<KeptChoice, 'choiceId' | 'secret'>, person: string): string =>
  createHmac('sha256', r.secret).update(`${r.choiceId}.${person}`).digest('base64url');
export const pathFor = (c: Where, r: Pick<KeptChoice, 'choiceId' | 'secret'>, name: string): string =>
  `${WEIGH_PUBLIC_PREFIX}${c.workspace.workspaceId}.${r.choiceId}.${personKey(name)}.${mac(r, personKey(name))}`;
export interface Opened {
  readonly c: Where;
  readonly r: KeptChoice;
  readonly who: string;
}
/** What a link opens, or nothing for any that opens nothing: the caller says one thing for all of them. */
export async function openWeigh(
  workspaces: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Where['env'],
  token: string,
): Promise<Opened | undefined> {
  const [workspaceId = '', choiceId = '', person = '', given = '', ...rest] = token.split('.');
  if (rest.length > 0 || !/^ch_[0-9a-f]{20}$/.test(choiceId) || !/^p[0-9a-f]{16}$/.test(person) || !/^[A-Za-z0-9_-]{43}$/.test(given))
    return undefined;
  const ws = await workspaces.get(workspaceId).catch(() => undefined);
  if (ws === undefined || !ws.ok) return undefined;
  const c: Where = { workspace: ws.value, dataConfig, env };
  const r = await readDoc<KeptChoice>(state(c), choiceKey(choiceId));
  if (r === undefined) return undefined;
  const [a, b] = [Buffer.from(given), Buffer.from(mac(r, person))];
  if (a.length !== b.length || !timingSafeEqual(a, b)) return undefined;
  const who = r.asks.find((n) => personKey(n) === person);
  return who === undefined ? undefined : { c, r, who };
}
