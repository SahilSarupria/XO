/** XO_PROTOCOL §4.3 — what a conformance suite reports: per role, each check with the requirement it tests. */

export const SUITE_VERSION = 'xo-conformance/1';
export const PROTOCOL_VERSION = 'xo-protocol/1.0';

export type Role = 'registry' | 'distribution' | 'loader' | 'benchmark';

export interface ConformanceCheck {
  /** Stable id, e.g. `registry.integrity`. */
  readonly id: string;
  /** The requirement it tests, by section. */
  readonly requirement: string;
  readonly ok: boolean;
  /** What was seen (why it failed, or what passed). */
  readonly detail: string;
  /** Not run, and why (a check that needs something the caller did not give). */
  readonly skipped?: string;
}

export interface RoleReport {
  readonly role: Role;
  readonly suite: typeof SUITE_VERSION;
  readonly protocol: typeof PROTOCOL_VERSION;
  /** What was checked: a catalogue address, or the implementation's name. */
  readonly target: string;
  readonly checkedAt: string;
  readonly checks: readonly ConformanceCheck[];
  /** Every check that ran held, and at least one ran. */
  readonly passed: boolean;
}

/** Collects checks; a check that throws fails with what it threw. */
export class Checks {
  readonly list: ConformanceCheck[] = [];

  async run(id: string, requirement: string, fn: () => Promise<string> | string): Promise<boolean> {
    try {
      const detail = await fn();
      this.list.push({ id, requirement, ok: true, detail });
      return true;
    } catch (e) {
      this.list.push({ id, requirement, ok: false, detail: e instanceof Error ? e.message : String(e) });
      return false;
    }
  }

  skip(id: string, requirement: string, why: string): void {
    this.list.push({ id, requirement, ok: true, detail: 'not run', skipped: why });
  }

  report(role: Role, target: string): RoleReport {
    const ran = this.list.filter((c) => c.skipped === undefined);
    return {
      role,
      suite: SUITE_VERSION,
      protocol: PROTOCOL_VERSION,
      target,
      checkedAt: new Date().toISOString(),
      checks: this.list,
      passed: ran.length > 0 && ran.every((c) => c.ok),
    };
  }
}

/** Fails a check with a message. */
export function must(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}
