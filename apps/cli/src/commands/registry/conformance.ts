/**
 * X20 — `xo conformance`: runs the XO_PROTOCOL §4 conformance suites (`@xo/conformance`), one per role, and prints each check with
 * the requirement it tests. Exit code 0 when every suite that ran passed.
 *
 *   xo conformance registry <catalogue-address> [--token <read token>] [--publish-token <token>]
 *   xo conformance distribution
 *   xo conformance loader
 *   xo conformance all [<catalogue-address>] [--token …]
 *
 * `--json` prints the reports as JSON. The registry suite reads the catalogue over HTTP as any client would; given a publish token it
 * also checks that a version never changes, by publishing a probe package (which stays there).
 */
import { checkDistribution, checkLoader, checkRegistry, type RoleReport } from '@xo/conformance';

export interface ConformanceArgs {
  readonly role: string | undefined;
  readonly catalogue?: string;
  readonly token?: string;
  readonly publishToken?: string;
  readonly json: boolean;
  readonly write?: (s: string) => void;
}

export const CONFORMANCE_USAGE = [
  'xo conformance registry <catalogue-address> [--token <read token>] [--publish-token <token>]',
  'xo conformance distribution | loader',
  'xo conformance all [<catalogue-address>] [--token <read token>]',
].join('\n');

function print(r: RoleReport, write: (s: string) => void): void {
  write(`${r.role} — ${r.target}: ${r.passed ? 'conformant' : 'NOT conformant'} (${r.suite}, ${r.protocol})\n`);
  for (const c of r.checks) {
    const mark = c.skipped !== undefined ? '-' : c.ok ? '✓' : '✗';
    write(`  ${mark} ${c.id}  ${c.requirement}\n      ${c.skipped !== undefined ? `not run: ${c.skipped}` : c.detail}\n`);
  }
}

export async function conformanceCommand(a: ConformanceArgs): Promise<number> {
  const write = a.write ?? ((s: string) => void process.stdout.write(s));
  const roles =
    a.role === 'all'
      ? ['distribution', 'loader', ...(a.catalogue !== undefined ? ['registry'] : [])]
      : a.role === undefined
        ? []
        : [a.role];
  if (roles.length === 0 || roles.some((r) => !['registry', 'distribution', 'loader'].includes(r))) {
    write(`${CONFORMANCE_USAGE}\n`);
    return 1;
  }
  if (roles.includes('registry') && a.catalogue === undefined) {
    write('xo conformance registry needs the catalogue’s address: https://<host>/registry/v1/catalogues/<organisation>\n');
    return 1;
  }
  const reports: RoleReport[] = [];
  for (const role of roles) {
    if (role === 'distribution') reports.push(await checkDistribution());
    else if (role === 'loader') reports.push(await checkLoader());
    else
      reports.push(
        await checkRegistry({
          catalogueUrl: a.catalogue!,
          ...(a.token !== undefined ? { token: a.token } : {}),
          ...(a.publishToken !== undefined ? { publishToken: a.publishToken } : {}),
        }),
      );
  }
  if (a.json) write(`${JSON.stringify(reports.length === 1 ? reports[0] : reports, null, 2)}\n`);
  else for (const r of reports) print(r, write);
  return reports.every((r) => r.passed) ? 0 : 1;
}
