/**
 * X6 (SPECIFICATION §3.3–3.4, XO_PROTOCOL §12.5–12.7, §13) — independent verification of the scores a catalogue shows.
 *
 * - **Claims.** A publisher publishes a score report (`library/score-reports.ts`) for one of the catalogue's XOs: what its own suite
 *   measured on a host model, signed by the instance that ran it. It must be about this package and its own suite. A published claim
 *   is **self-reported**, whoever's key signed it: the publisher chose to publish it. A score is **certified** only when one of the
 *   catalogue's verified runners (a runner token made with that runner's key) measured it in a challenge, never at the publisher's
 *   request. The two are always marked apart (§12.6).
 * - **Challenges.** Anyone who can read the catalogue disputes a standing score with a task set of their own (in the suite format)
 *   and their methodology. The set is shown only to runners (§3.3: private sets are revealed only to verify).
 * - **Re-runs.** A verified runner — never the one whose key signed the disputed score (§13.3) — claims the challenge and re-runs, on
 *   the same host model, both the disputed suite (exactly the tasks the claim was measured on) and the challenger's set, and returns
 *   both reports signed with its key.
 * - **Outcome.** When the claim and the re-measured score on its own tasks differ by more than the catalogue's tolerance (3 points
 *   unless its owners set another), or the XO scores more than that below its claim on the challenger's set, the challenge is upheld:
 *   the claim is overturned and a revision becomes the standing score (the lower of the two re-measured scores). Otherwise it is
 *   rejected, and the claim is marked as reproduced by that runner. The owners may find a challenger's set invalid (mislabelled
 *   answers, out of domain), which ends the challenge.
 * - **Nothing is removed.** Every report and every outcome is kept with its time (§13.8); each challenger's record (challenges,
 *   upheld, rejected, invalid) is public (§13.5). No bond, stake or token: the record is the consequence.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson } from '@xo/capability-layer';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { readSuite } from '../library/suite.js';
import { verifyScoreReport, type ScoreStatement, type SignedScoreReport } from '../library/score-reports.js';

export type EntryKind = 'claim' | 'rerun' | 'revision';
export type EntryStatus = 'standing' | 'challenged' | 'overturned' | 'superseded' | 'evidence';

export interface ScoreEntry {
  readonly entryId: string;
  readonly packageId: string;
  readonly name: string;
  readonly version: string;
  /** `claim`: published by the publisher. `rerun`: a runner's report for a challenge. `revision`: what an upheld challenge set. */
  readonly kind: EntryKind;
  readonly status: EntryStatus;
  readonly hostModel: { readonly provider: string; readonly model: string };
  readonly suite: {
    readonly digest: string;
    readonly origin: 'xo' | 'challenger';
    readonly tasks: number;
    readonly taskIds: readonly string[];
  };
  readonly withXo: number;
  readonly alone: number | null;
  readonly scored: number;
  /** Signed by one of this catalogue's verified runners. */
  readonly certified: boolean;
  readonly signer: { readonly keyId: string; readonly runner: string | null };
  readonly report?: SignedScoreReport;
  readonly reportId?: string;
  readonly challengeId?: string;
  /** A revision: the claim it replaces and the re-runs it rests on. */
  readonly revises?: string;
  readonly evidence?: readonly string[];
  /** A claim re-measured within tolerance by an independent runner. */
  readonly reproducedBy?: readonly { readonly challengeId: string; readonly runner: string; readonly at: string }[];
  readonly submittedAt: string;
  readonly submittedBy: string;
  readonly history: readonly { readonly at: string; readonly status: EntryStatus; readonly why: string }[];
}

export type ChallengeState = 'open' | 'running' | 'upheld' | 'rejected' | 'invalid';

export interface Challenge {
  readonly challengeId: string;
  readonly packageId: string;
  readonly name: string;
  readonly version: string;
  readonly disputedEntryId: string;
  readonly claimed: number;
  readonly hostModel: { readonly provider: string; readonly model: string };
  readonly disputedSuite: { readonly digest: string; readonly taskIds: readonly string[] };
  readonly disputedSigner: string;
  readonly challenger: { readonly name: string; readonly tokenId: string | null };
  readonly methodology: string;
  readonly set: { readonly digest: string; readonly tasks: number; readonly name: string | null };
  readonly state: ChallengeState;
  readonly openedAt: string;
  readonly runner?: { readonly tokenId: string; readonly label: string; readonly keyId: string; readonly claimedAt: string };
  readonly outcome?: {
    readonly tolerancePoints: number;
    readonly original: { readonly entryId: string; readonly withXo: number };
    readonly challenger: { readonly entryId: string; readonly withXo: number };
    /** Claimed less re-measured, in points. */
    readonly deltaOriginal: number;
    readonly deltaChallenger: number;
    readonly revisedEntryId?: string;
    readonly revised?: number;
    readonly decidedAt: string;
    readonly why: string;
  };
  readonly invalid?: { readonly by: string; readonly reason: string; readonly at: string };
}

export interface ChallengerRecord {
  readonly challenger: string;
  readonly challenges: number;
  readonly upheld: number;
  readonly rejected: number;
  readonly invalid: number;
  readonly open: number;
}

export const MIN_CHALLENGE_TASKS = 5;
const MAX_ACTIVE_PER_CHALLENGER = 5;
/** A claimed challenge with no results for a day may be claimed by another runner. */
const CLAIM_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_SET_BYTES = 4 * 1024 * 1024;

const chains = new Map<string, Promise<unknown>>();
function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (chains.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn);
  chains.set(key, run);
  const forget = () => {
    if (chains.get(key) === run) chains.delete(key);
  };
  run.then(forget, forget);
  return run;
}
const now = () => new Date().toISOString();
const round1 = (n: number) => Math.round(n * 10) / 10;
const sameIds = (a: readonly string[], b: readonly string[]) => canonicalJson([...a].sort()) === canonicalJson([...b].sort());

export interface RunnerIdentity {
  readonly tokenId: string;
  readonly label: string;
  readonly keyId: string;
}

export class CatalogueVerification {
  constructor(private readonly dir: string) {}

  private get file(): string {
    return join(this.dir, 'verification.json');
  }
  private setFile(challengeId: string): string {
    return join(this.dir, 'sets', `${challengeId}.json`);
  }

  private async read(): Promise<{ entries: ScoreEntry[]; challenges: Challenge[] }> {
    try {
      const v = JSON.parse(await readFile(this.file, 'utf8')) as { entries?: ScoreEntry[]; challenges?: Challenge[] };
      return { entries: Array.isArray(v.entries) ? v.entries : [], challenges: Array.isArray(v.challenges) ? v.challenges : [] };
    } catch {
      return { entries: [], challenges: [] };
    }
  }
  private async write(v: { entries: ScoreEntry[]; challenges: Challenge[] }): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const tmp = `${this.file}.${randomBytes(4).toString('hex')}`;
    await writeFile(tmp, JSON.stringify(v), { mode: 0o600 });
    await rename(tmp, this.file);
  }
  private change<T>(f: (v: { entries: ScoreEntry[]; challenges: Challenge[] }) => T): Promise<T> {
    return serial(this.file, async () => {
      const v = await this.read();
      const result = f(v);
      await this.write(v);
      return result;
    });
  }

  /** A package's scores: what stands now on each model, everything ever recorded, and its challenges. */
  async scoresOf(
    packageId: string,
  ): Promise<{
    readonly current: readonly ScoreEntry[];
    readonly history: readonly ScoreEntry[];
    readonly challenges: readonly Challenge[];
  }> {
    const v = await this.read();
    const history = v.entries.filter((e) => e.packageId === packageId);
    const current = history.filter(
      (e) => (e.kind === 'claim' || e.kind === 'revision') && (e.status === 'standing' || e.status === 'challenged'),
    );
    return { current, history: [...history].reverse(), challenges: v.challenges.filter((c) => c.packageId === packageId).reverse() };
  }

  /** Every package's standing score on each model (for the catalogue's listing). */
  async standing(): Promise<Map<string, ScoreEntry[]>> {
    const out = new Map<string, ScoreEntry[]>();
    for (const e of (await this.read()).entries)
      if ((e.kind === 'claim' || e.kind === 'revision') && (e.status === 'standing' || e.status === 'challenged'))
        out.set(e.packageId, [...(out.get(e.packageId) ?? []), e]);
    return out;
  }

  async challenges(filter?: { readonly state?: ChallengeState }): Promise<Challenge[]> {
    return (await this.read()).challenges
      .filter((c) => filter?.state === undefined || this.liveState(c) === filter.state)
      .map((c) => this.present(c))
      .reverse();
  }

  async challenge(challengeId: string): Promise<Challenge> {
    const c = (await this.read()).challenges.find((x) => x.challengeId === challengeId);
    if (c === undefined) throw new NotFoundError(`challenge "${challengeId}"`);
    return this.present(c);
  }

  /** A claim gone quiet for a day is open again. */
  private liveState(c: Challenge): ChallengeState {
    return c.state === 'running' && c.runner !== undefined && Date.now() - Date.parse(c.runner.claimedAt) > CLAIM_TTL_MS ? 'open' : c.state;
  }
  private present(c: Challenge): Challenge {
    const state = this.liveState(c);
    if (state === c.state) return c;
    const { runner: _r, ...rest } = c;
    return { ...rest, state };
  }

  async taskSet(challengeId: string): Promise<unknown> {
    await this.challenge(challengeId);
    return JSON.parse(await readFile(this.setFile(challengeId), 'utf8')) as unknown;
  }

  /**
   * Publishes a claim: a signed report about this package and its own suite. A newer claim on the same model supersedes the one
   * standing, unless that one is being challenged.
   */
  async claim(
    raw: unknown,
    pkg: { readonly packageId: string; readonly name: string; readonly version: string; readonly suiteDigest: string },
    by: string,
  ): Promise<ScoreEntry> {
    const checked = verifyScoreReport(raw);
    if (!checked.ok) throw new XoError(ErrorCode.REGISTRY_PACKAGE_UNVERIFIED, `this score report does not check out: ${checked.why}`);
    const st = checked.statement;
    if (st.xo.packageId !== pkg.packageId || st.xo.name !== pkg.name || st.xo.version !== pkg.version)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `this report is about ${st.xo.name} ${st.xo.version}, not this package`);
    if (st.suite.origin !== 'xo' || st.suite.digest !== pkg.suiteDigest)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'a published score is measured on the XO’s own suite, as this package holds it');
    return this.change((v) => {
      if (v.entries.some((e) => e.reportId === st.reportId))
        throw new XoError(ErrorCode.ALREADY_EXISTS, 'this report is already published');
      const same = (e: ScoreEntry) =>
        e.packageId === pkg.packageId && e.hostModel.provider === st.hostModel.provider && e.hostModel.model === st.hostModel.model;
      if (v.entries.some((e) => same(e) && e.status === 'challenged'))
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          'the score on this model is being challenged; a new one can be published once it is decided',
        );
      // a certified revision is never replaced by the publisher's own word: only a new challenge changes it
      if (v.entries.some((e) => same(e) && e.status === 'standing' && e.kind === 'revision'))
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          'an independent re-run revised this score; publish a new version of the XO, or challenge the revision with new cases',
        );
      for (const [i, e] of v.entries.entries())
        if (same(e) && e.status === 'standing' && (e.kind === 'claim' || e.kind === 'revision'))
          v.entries[i] = {
            ...e,
            status: 'superseded',
            history: [...e.history, { at: now(), status: 'superseded', why: 'a newer score was published' }],
          };
      const entry = entryOf(st, checked, 'claim', 'standing', undefined, by, 'published');
      v.entries.push(entry);
      return entry;
    });
  }

  /** Opens a challenge to a standing score with the challenger's own task set. */
  async open(input: {
    readonly packageId: string;
    readonly entryId: string;
    readonly taskSet: unknown;
    readonly methodology: string;
    readonly challenger: string;
    readonly tokenId: string | null;
  }): Promise<Challenge> {
    const bytes = Buffer.from(canonicalJson(input.taskSet as never), 'utf8');
    if (bytes.length > MAX_SET_BYTES)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `a task set is at most ${MAX_SET_BYTES / 1024 / 1024} MB`);
    const set = readSuite(new Uint8Array(bytes));
    if (set.tasks.length < MIN_CHALLENGE_TASKS)
      throw new XoError(
        ErrorCode.INVALID_ARGUMENT,
        `a challenge needs at least ${MIN_CHALLENGE_TASKS} tasks with an expected answer; this set has ${set.tasks.length}${
          set.unusable[0] !== undefined ? ` (${set.unusable[0].id}: ${set.unusable[0].why})` : ''
        }`,
      );
    const challengeId = `chl_${randomBytes(8).toString('hex')}`;
    const made = await this.change((v) => {
      const i = v.entries.findIndex((e) => e.entryId === input.entryId && e.packageId === input.packageId);
      const e = i < 0 ? undefined : v.entries[i]!;
      if (e === undefined || (e.kind !== 'claim' && e.kind !== 'revision')) throw new NotFoundError(`score "${input.entryId}"`);
      if (e.status !== 'standing')
        throw new XoError(ErrorCode.PRECONDITION_FAILED, `that score is ${e.status}: only a standing score is challenged`);
      const who = input.tokenId ?? `public:${input.challenger}`;
      const active = v.challenges.filter(
        (c) => (c.challenger.tokenId ?? `public:${c.challenger.name}`) === who && (c.state === 'open' || c.state === 'running'),
      ).length;
      if (active >= MAX_ACTIVE_PER_CHALLENGER)
        throw new XoError(
          ErrorCode.QUOTA_EXCEEDED,
          `${MAX_ACTIVE_PER_CHALLENGER} of your challenges are still open; wait for them to be decided`,
        );
      const c: Challenge = {
        challengeId,
        packageId: e.packageId,
        name: e.name,
        version: e.version,
        disputedEntryId: e.entryId,
        claimed: e.withXo,
        hostModel: e.hostModel,
        disputedSuite: { digest: e.suite.digest, taskIds: e.suite.taskIds },
        disputedSigner: e.signer.keyId,
        challenger: { name: input.challenger, tokenId: input.tokenId },
        methodology: input.methodology,
        set: { digest: set.digest, tasks: set.tasks.length, name: set.name },
        state: 'open',
        openedAt: now(),
      };
      v.entries[i] = {
        ...e,
        status: 'challenged',
        history: [...e.history, { at: now(), status: 'challenged', why: `challenged by ${input.challenger}` }],
      };
      v.challenges.push(c);
      return c;
    });
    await mkdir(join(this.dir, 'sets'), { recursive: true });
    await writeFile(this.setFile(challengeId), bytes, { mode: 0o600 });
    return made;
  }

  /** A runner takes a challenge to re-run. Never the runner whose key signed the disputed score. */
  async claimChallenge(challengeId: string, runner: RunnerIdentity): Promise<Challenge> {
    return this.change((v) => {
      const i = v.challenges.findIndex((c) => c.challengeId === challengeId);
      if (i < 0) throw new NotFoundError(`challenge "${challengeId}"`);
      const c = v.challenges[i]!;
      const state = this.liveState(c);
      if (c.disputedSigner === runner.keyId)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'you signed the score being challenged: another runner must re-run it');
      if (state === 'running' && c.runner?.tokenId === runner.tokenId) return c;
      if (state !== 'open')
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          `this challenge is ${state === 'running' ? 'being re-run by another runner' : state}`,
        );
      const next: Challenge = { ...c, state: 'running', runner: { ...runner, claimedAt: now() } };
      v.challenges[i] = next;
      return next;
    });
  }

  /**
   * The runner's two reports: the disputed suite on exactly the claim's tasks, and the challenger's set, both on the claim's host
   * model and signed with the runner's key. Decides the challenge.
   */
  async decide(
    challengeId: string,
    runner: RunnerIdentity,
    original: unknown,
    challenger: unknown,
    tolerancePoints: number,
  ): Promise<Challenge> {
    const o = verifyScoreReport(original);
    const k = verifyScoreReport(challenger);
    if (!o.ok) throw new XoError(ErrorCode.REGISTRY_PACKAGE_UNVERIFIED, `the re-run of the XO’s own suite does not check out: ${o.why}`);
    if (!k.ok) throw new XoError(ErrorCode.REGISTRY_PACKAGE_UNVERIFIED, `the re-run of the challenger’s set does not check out: ${k.why}`);
    if (o.keyId !== runner.keyId || k.keyId !== runner.keyId)
      throw new XoError(ErrorCode.REGISTRY_PACKAGE_UNVERIFIED, 'both re-runs must be signed with the key this runner was registered with');
    return this.change((v) => {
      const i = v.challenges.findIndex((c) => c.challengeId === challengeId);
      if (i < 0) throw new NotFoundError(`challenge "${challengeId}"`);
      const c = v.challenges[i]!;
      if (this.liveState(c) !== 'running' || c.runner?.tokenId !== runner.tokenId)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'claim this challenge before sending its results');
      const so = o.statement;
      const sk = k.statement;
      const model = (s: ScoreStatement) => s.hostModel.provider === c.hostModel.provider && s.hostModel.model === c.hostModel.model;
      if (so.xo.packageId !== c.packageId || sk.xo.packageId !== c.packageId)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, 'both re-runs must be of the challenged package');
      if (!model(so) || !model(sk))
        throw new XoError(
          ErrorCode.INVALID_ARGUMENT,
          `both re-runs must be on the claim’s host model, ${c.hostModel.provider}/${c.hostModel.model}`,
        );
      if (so.suite.origin !== 'xo' || so.suite.digest !== c.disputedSuite.digest || !sameIds(so.suite.taskIds, c.disputedSuite.taskIds))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the first re-run must ask exactly the tasks the claim was measured on');
      if (sk.suite.origin !== 'challenger' || sk.suite.challengeId !== c.challengeId || sk.suite.digest !== c.set.digest)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the second re-run must be of this challenge’s task set');
      if (v.entries.some((e) => e.reportId === so.reportId || e.reportId === sk.reportId))
        throw new XoError(ErrorCode.ALREADY_EXISTS, 'these reports are already recorded');
      const who = `${runner.label}`;
      const oe = entryOf(so, o, 'rerun', 'evidence', runner, runner.tokenId, `re-run for challenge ${c.challengeId}`, c.challengeId);
      const ke = entryOf(sk, k, 'rerun', 'evidence', runner, runner.tokenId, `re-run for challenge ${c.challengeId}`, c.challengeId);
      v.entries.push(oe, ke);
      const deltaOriginal = round1(c.claimed - so.results.withXo);
      const deltaChallenger = round1(c.claimed - sk.results.withXo);
      const upheld = Math.abs(deltaOriginal) > tolerancePoints || deltaChallenger > tolerancePoints;
      const d = v.entries.findIndex((e) => e.entryId === c.disputedEntryId);
      const disputed = v.entries[d]!;
      let outcome: NonNullable<Challenge['outcome']>;
      if (upheld) {
        const revised = deltaChallenger > tolerancePoints ? Math.min(so.results.withXo, sk.results.withXo) : so.results.withXo;
        const why =
          Math.abs(deltaOriginal) > tolerancePoints
            ? `the claim of ${c.claimed}% did not reproduce: ${so.results.withXo}% on the same tasks and model (a difference of ${Math.abs(deltaOriginal)} points, more than ${tolerancePoints})`
            : `the XO scored ${sk.results.withXo}% on the challenger’s set, ${deltaChallenger} points below its claim of ${c.claimed}% (more than ${tolerancePoints})`;
        v.entries[d] = { ...disputed, status: 'overturned', history: [...disputed.history, { at: now(), status: 'overturned', why }] };
        const revision: ScoreEntry = {
          entryId: `sce_${randomBytes(8).toString('hex')}`,
          packageId: c.packageId,
          name: c.name,
          version: c.version,
          kind: 'revision',
          status: 'standing',
          hostModel: c.hostModel,
          suite: disputed.suite,
          withXo: revised,
          alone: so.results.alone,
          scored: so.results.scored,
          certified: true,
          signer: { keyId: runner.keyId, runner: who },
          challengeId: c.challengeId,
          revises: disputed.entryId,
          evidence: [oe.entryId, ke.entryId],
          submittedAt: now(),
          submittedBy: runner.tokenId,
          history: [{ at: now(), status: 'standing', why: `revised by challenge ${c.challengeId}, re-run by ${who}` }],
        };
        v.entries.push(revision);
        outcome = {
          tolerancePoints,
          original: { entryId: oe.entryId, withXo: so.results.withXo },
          challenger: { entryId: ke.entryId, withXo: sk.results.withXo },
          deltaOriginal,
          deltaChallenger,
          revisedEntryId: revision.entryId,
          revised,
          decidedAt: now(),
          why,
        };
      } else {
        const why = `re-measured within ${tolerancePoints} points: ${so.results.withXo}% on the claim’s tasks and ${sk.results.withXo}% on the challenger’s set, against a claim of ${c.claimed}%`;
        v.entries[d] = {
          ...disputed,
          status: 'standing',
          reproducedBy: [...(disputed.reproducedBy ?? []), { challengeId: c.challengeId, runner: who, at: now() }],
          history: [...disputed.history, { at: now(), status: 'standing', why }],
        };
        outcome = {
          tolerancePoints,
          original: { entryId: oe.entryId, withXo: so.results.withXo },
          challenger: { entryId: ke.entryId, withXo: sk.results.withXo },
          deltaOriginal,
          deltaChallenger,
          decidedAt: now(),
          why,
        };
      }
      const decided: Challenge = { ...c, state: upheld ? 'upheld' : 'rejected', outcome };
      v.challenges[i] = decided;
      return decided;
    });
  }

  /** The owners find the challenger's set invalid: the challenge ends and the score stands as it was. */
  async invalidate(challengeId: string, by: string, reason: string): Promise<Challenge> {
    return this.change((v) => {
      const i = v.challenges.findIndex((c) => c.challengeId === challengeId);
      if (i < 0) throw new NotFoundError(`challenge "${challengeId}"`);
      const c = v.challenges[i]!;
      if (c.state !== 'open' && c.state !== 'running')
        throw new XoError(ErrorCode.PRECONDITION_FAILED, `this challenge is already ${c.state}`);
      const d = v.entries.findIndex((e) => e.entryId === c.disputedEntryId);
      if (d >= 0) {
        const e = v.entries[d]!;
        v.entries[d] = {
          ...e,
          status: 'standing',
          history: [
            ...e.history,
            { at: now(), status: 'standing', why: `challenge ${c.challengeId} ended: its task set was found invalid` },
          ],
        };
      }
      const next: Challenge = { ...c, state: 'invalid', invalid: { by, reason, at: now() } };
      v.challenges[i] = next;
      return next;
    });
  }

  /** Each challenger's public record (§13.5). */
  async challengers(): Promise<ChallengerRecord[]> {
    const by = new Map<string, ChallengerRecord>();
    for (const c of (await this.read()).challenges) {
      const name = c.challenger.name;
      const r = by.get(name) ?? { challenger: name, challenges: 0, upheld: 0, rejected: 0, invalid: 0, open: 0 };
      const state = this.liveState(c);
      by.set(name, {
        ...r,
        challenges: r.challenges + 1,
        upheld: r.upheld + (state === 'upheld' ? 1 : 0),
        rejected: r.rejected + (state === 'rejected' ? 1 : 0),
        invalid: r.invalid + (state === 'invalid' ? 1 : 0),
        open: r.open + (state === 'open' || state === 'running' ? 1 : 0),
      });
    }
    return [...by.values()].sort((a, b) => a.challenger.localeCompare(b.challenger));
  }
}

function entryOf(
  st: ScoreStatement,
  checked: { readonly keyId: string; readonly publicKeyPem: string; readonly envelope: SignedScoreReport['envelope'] },
  kind: EntryKind,
  status: EntryStatus,
  runner: RunnerIdentity | undefined,
  by: string,
  why: string,
  challengeId?: string,
): ScoreEntry {
  return {
    entryId: `sce_${randomBytes(8).toString('hex')}`,
    packageId: st.xo.packageId,
    name: st.xo.name,
    version: st.xo.version,
    kind,
    status,
    hostModel: { provider: st.hostModel.provider, model: st.hostModel.model },
    suite: { digest: st.suite.digest, origin: st.suite.origin, tasks: st.suite.taskIds.length, taskIds: st.suite.taskIds },
    withXo: st.results.withXo,
    alone: st.results.alone,
    scored: st.results.scored,
    certified: runner !== undefined,
    signer: { keyId: checked.keyId, runner: runner?.label ?? null },
    report: { envelope: checked.envelope, publicKeyPem: checked.publicKeyPem },
    reportId: st.reportId,
    ...(challengeId !== undefined ? { challengeId } : {}),
    submittedAt: now(),
    submittedBy: by,
    history: [{ at: now(), status, why }],
  };
}

/** The digest of the suite a package holds (what a claim must be measured on). */
export function suiteDigestOf(suiteBytes: Uint8Array | undefined): string {
  return readSuite(suiteBytes).digest;
}
