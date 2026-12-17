/**
 * S8 — instance operators. They run the instance (organization counts, deletion certificates, system mail, support access), and
 * are separate from every organization role. Two places name them:
 *
 *  - `XO_INSTANCE_OPERATORS` (comma-separated identity ids): the operators the instance starts with. Only a change to the setting
 *    adds or removes one of these, so an operator signed in through the API can never lock out the people the host named.
 *  - `<data>/_instance/operators.json`: operators an operator added through `POST /instance/operators`, and removes through
 *    `DELETE /instance/operators/{identityId}`.
 *
 * The file is read on every check (it is small, and a change takes effect at once on every process sharing the data folder);
 * writes are serialised in this process and atomic on disk.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { instanceOperators } from '../organizations/organization.js';

export interface AddedOperator {
  readonly identityId: string;
  readonly addedBy: string;
  readonly addedAt: string;
}

export interface OperatorEntry {
  readonly identityId: string;
  /** `setting`: named in XO_INSTANCE_OPERATORS. `added`: added through the API. */
  readonly source: 'setting' | 'added';
  readonly addedBy?: string;
  readonly addedAt?: string;
}

/** An identity id as XO issues them (`usr_…`, `idn_…`, a service id): letters, digits and `_ . : -`. */
export const OPERATOR_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

/** At most this many operators can be added through the API (the setting is not limited). */
export const MAX_ADDED_OPERATORS = 50;

export class FsInstanceOperators {
  private readonly file: string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dataRootDir: string) {
    this.file = join(dataRootDir, '_instance', 'operators.json');
  }

  /** The added operators. A file that cannot be read as the expected shape is an error, never "no operators". */
  async list(): Promise<readonly AddedOperator[]> {
    let raw: string;
    try {
      raw = await readFile(this.file, 'utf8');
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw cause;
    }
    const parsed = JSON.parse(raw) as { operators?: unknown };
    if (!Array.isArray(parsed.operators)) throw new Error(`${this.file} is not an operators file`);
    return parsed.operators.filter(
      (o): o is AddedOperator =>
        typeof o === 'object' &&
        o !== null &&
        typeof (o as AddedOperator).identityId === 'string' &&
        OPERATOR_ID.test((o as AddedOperator).identityId) &&
        typeof (o as AddedOperator).addedBy === 'string' &&
        typeof (o as AddedOperator).addedAt === 'string',
    );
  }

  /** Applies `fn` to the current list and writes what it returns (serialised; atomic on disk). */
  async change<R>(fn: (current: readonly AddedOperator[]) => { next: readonly AddedOperator[]; result: R }): Promise<R> {
    const run = this.queue.then(async () => {
      const { next, result } = fn(await this.list());
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.${randomBytes(4).toString('hex')}.tmp`;
      await writeFile(tmp, `${JSON.stringify({ operators: next }, null, 2)}\n`, { mode: 0o600 });
      await rename(tmp, this.file);
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}

const stores = new Map<string, FsInstanceOperators>();
export function instanceOperatorStore(dataRootDir: string): FsInstanceOperators {
  let s = stores.get(dataRootDir);
  if (s === undefined) stores.set(dataRootDir, (s = new FsInstanceOperators(dataRootDir)));
  return s;
}

/** Every operator, the setting's first, then those added (in the order they were added). */
export async function listInstanceOperators(
  env: Readonly<Record<string, string | undefined>>,
  dataRootDir: string,
): Promise<readonly OperatorEntry[]> {
  const named = instanceOperators(env);
  const out: OperatorEntry[] = [...named].map((identityId) => ({ identityId, source: 'setting' as const }));
  for (const o of await instanceOperatorStore(dataRootDir).list())
    if (!named.has(o.identityId)) out.push({ identityId: o.identityId, source: 'added', addedBy: o.addedBy, addedAt: o.addedAt });
  return out;
}

/**
 * Is this identity an instance operator: named in `XO_INSTANCE_OPERATORS`, or added through the API? An unreadable operators
 * file refuses (fails closed) for everyone it does not name in the setting.
 */
export async function isInstanceOperator(
  env: Readonly<Record<string, string | undefined>>,
  dataRootDir: string,
  identityId: string | undefined,
): Promise<boolean> {
  if (identityId === undefined || identityId === '') return false;
  if (instanceOperators(env).has(identityId)) return true;
  try {
    return (await instanceOperatorStore(dataRootDir).list()).some((o) => o.identityId === identityId);
  } catch {
    return false;
  }
}
