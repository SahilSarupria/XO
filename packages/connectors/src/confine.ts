import { spawnSync } from 'node:child_process';
import { isAbsolute, normalize } from 'node:path';

/**
 * Confinement for child processes the host launches on someone else's behalf (MCP stdio servers). The default is CONFINED: when this host
 * cannot confine a child, planning throws instead of quietly launching it unconfined. Running unconfined needs `allowUnconfined: true`,
 * which is an operator decision and is recorded (the returned plan says so, and the CLI writes it into every run's journal).
 *
 * What each level actually gives (and what it does not) is returned with the plan, so a caller can show it and a ledger can store it:
 *   - `bwrap` (bubblewrap on Linux): new user/pid/ipc/uts/cgroup/net namespaces, a root that is EMPTY except the read-only and writable paths the
 *     operator lists plus a minimal system set, private /proc, /dev and /tmp, dies with the parent, own session (no terminal injection).
 *   - `namespaces` (Linux `unshare` only): new user/pid/ipc/uts (and net) namespaces. The child cannot reach the network (unless asked), cannot see or signal
 *     other processes, and gets no terminal. It CAN still read every file the host user can read and write every file that user can write.
 *   - `macos-sandbox` (C12: macOS's own sandbox, `sandbox-exec` with a profile XO writes): everything denied except reading the system
 *     directories and the read-only paths the operator lists, writing the writable paths they list, running programs and talking to a
 *     short list of system services; no network unless the operator shares it.
 *   - `operator-wrapper`: the operator supplied their own wrapper argv. XO cannot verify it, so it claims nothing.
 *   - `none`: no confinement (operator opt-in, or a platform where none is available).
 * Not covered at any level: CPU, memory and disk-quota limits (use cgroups/containers), kernel or sandbox escapes, and what the server does with data
 * it is legitimately given. Linux and macOS are supported. Windows has no confinement XO can set up without a helper of its own: there the
 * plan refuses (or is `none` with the operator opt-in), and the refusal names the ways that do confine (WSL with bubblewrap, a container,
 * an operator wrapper).
 */
export type ConfinementKind = 'bwrap' | 'namespaces' | 'macos-sandbox' | 'operator-wrapper' | 'none';

export interface ConfinePolicy {
  /** The weakest acceptable level. `filesystem` (default) needs bubblewrap; `namespaces` also accepts `unshare`-only hosts. */
  readonly require?: 'filesystem' | 'namespaces';
  /** Operator decision: if confinement is unavailable on this host, launch unconfined instead of refusing. Recorded. Default false. */
  readonly allowUnconfined?: boolean;
  /** Operator decision: never confine, even where it is available. Recorded. Default false. */
  readonly disable?: boolean;
  /** `none` (default) gives the child no network; `host` shares the host network. */
  readonly network?: 'none' | 'host';
  /** Absolute paths the server may read (its own code and libraries). Only meaningful with bubblewrap. */
  readonly readOnlyPaths?: readonly string[];
  /** Absolute paths the server may write. Only meaningful with bubblewrap. */
  readonly writablePaths?: readonly string[];
  /** An operator-supplied wrapper argv; the child command is appended. Trusted as given and recorded as unverified. */
  readonly operatorWrapper?: readonly string[];
}

export interface Confinement {
  readonly kind: ConfinementKind;
  /** argv placed in front of the server command. */
  readonly prefix: readonly string[];
  readonly platform: string;
  readonly network: 'none' | 'host' | 'unknown';
  readonly protects: readonly string[];
  readonly notProtected: readonly string[];
  /** True when the operator chose to run without confinement that policy would otherwise require. */
  readonly operatorOptOut: boolean;
  /** Why the preferred level was not used, when it was not. */
  readonly reason?: string;
}

export class ConfinementUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfinementUnavailableError';
  }
}

export type Probe = (cmd: string, args: readonly string[]) => boolean;
const realProbe: Probe = (cmd, args) => {
  try {
    return spawnSync(cmd, [...args], { stdio: 'ignore', timeout: 5000 }).status === 0;
  } catch {
    return false;
  }
};

export interface PlanDeps {
  readonly platform?: string;
  /** Runs a command and says whether it exited 0. Injected so tests need not depend on the host. */
  readonly probe?: Probe;
}

const SYSTEM_RO = [
  '/usr',
  '/bin',
  '/sbin',
  '/lib',
  '/lib32',
  '/lib64',
  '/etc/ssl',
  '/etc/ca-certificates',
  '/etc/resolv.conf',
  '/etc/passwd',
  '/etc/group',
];
const BWRAP_PROBE = [
  '--unshare-all',
  '--die-with-parent',
  '--ro-bind',
  '/usr',
  '/usr',
  '--proc',
  '/proc',
  '--dev',
  '/dev',
  '/usr/bin/true',
];

/** C12: what a confined process on macOS may read besides the paths the operator lists: the system, its libraries and tools. */
const MACOS_SYSTEM_RO = [
  '/usr',
  '/bin',
  '/sbin',
  '/System',
  '/Library/Apple',
  '/Library/Frameworks',
  '/private/var/db/timezone',
  '/private/etc/ssl',
  '/private/etc/resolv.conf',
  '/private/etc/hosts',
  '/private/etc/localtime',
  '/opt/homebrew',
  '/usr/local',
  '/dev/null',
  '/dev/zero',
  '/dev/random',
  '/dev/urandom',
];
/** System services a program needs to start and resolve its own user (not the launch, pasteboard or window services). */
const MACOS_SERVICES = [
  'com.apple.system.logger',
  'com.apple.system.notification_center',
  'com.apple.system.opendirectoryd.libinfo',
  'com.apple.system.opendirectoryd.membership',
  'com.apple.SecurityServer',
  'com.apple.trustd',
  'com.apple.trustd.agent',
  'com.apple.logd',
  'com.apple.diagnosticd',
  'com.apple.analyticsd',
  'com.apple.dnssd.service',
  'com.apple.mDNSResponder',
];
const sbString = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
/** A path as macOS resolves it (/tmp, /etc and /var live under /private), which is what the sandbox matches against. */
const macosPath = (p: string) => (/^\/(?:tmp|etc|var)(?:\/|$)/.test(p) ? `/private${p}` : p);
const sbPath = (p: string) => `(subpath ${sbString(macosPath(p))})`;

/** C12: the sandbox profile (SBPL) for a confined process on macOS: denied by default, allowed only what is listed. */
export function macosSandboxProfile(ro: readonly string[], rw: readonly string[], network: 'none' | 'host'): string {
  const reads = [...MACOS_SYSTEM_RO, ...ro, ...rw];
  return [
    '(version 1)',
    '(deny default)',
    '(allow process-fork)',
    '(allow process-exec)',
    '(allow signal (target self))',
    '(allow sysctl-read)',
    '(allow file-read-metadata)',
    '(allow ipc-posix-shm-read-data ipc-posix-shm-write-data ipc-posix-shm-write-create)',
    `(allow mach-lookup ${MACOS_SERVICES.map((n) => `(global-name ${sbString(n)})`).join(' ')})`,
    `(allow file-read* ${reads.map(sbPath).join(' ')})`,
    `(allow file-write* (literal "/dev/null") (literal "/dev/zero")${rw.map((p) => ` ${sbPath(p)}`).join('')})`,
    ...(network === 'host' ? ['(allow network*)', '(allow system-socket)'] : []),
  ].join('\n');
}

function checkPaths(kind: string, paths: readonly string[] | undefined): readonly string[] {
  for (const p of paths ?? []) {
    if (isAbsolute(p) && normalize(p) === '/') throw new ConfinementUnavailableError(`${kind} path "/" would expose the whole filesystem`);
    if (!isAbsolute(p) || normalize(p) !== p.replace(/\/+$/, '') || /[\0\n]/.test(p))
      throw new ConfinementUnavailableError(`${kind} path "${p}" must be an absolute, normalised path`);
  }
  return paths ?? [];
}

const NOT_ANY = [
  'CPU, memory and disk-quota limits (use cgroups or a container for those)',
  'kernel or sandbox-runtime vulnerabilities',
  'what the server does with data it is legitimately given, and the correctness of its answers',
];

/** Decides how a child will be launched. Throws `ConfinementUnavailableError` rather than return a weaker plan than the policy allows. */
export function planConfinement(policy: ConfinePolicy = {}, deps: PlanDeps = {}): Confinement {
  const platform = deps.platform ?? process.platform;
  const probe = deps.probe ?? realProbe;
  const network = policy.network ?? 'none';
  const ro = checkPaths('readOnly', policy.readOnlyPaths);
  const rw = checkPaths('writable', policy.writablePaths);

  if (policy.operatorWrapper !== undefined) {
    if (policy.operatorWrapper.length === 0) throw new ConfinementUnavailableError('operatorWrapper must not be empty');
    return {
      kind: 'operator-wrapper',
      prefix: [...policy.operatorWrapper],
      platform,
      network: 'unknown',
      protects: [],
      notProtected: ['everything: XO cannot verify an operator-supplied wrapper, so nothing is claimed', ...NOT_ANY],
      operatorOptOut: false,
    };
  }

  let reason: string | undefined;
  if (policy.disable === true) reason = 'confinement disabled by the operator';
  else if (platform === 'linux') {
    if (probe('bwrap', BWRAP_PROBE)) {
      const prefix = [
        'bwrap',
        '--die-with-parent',
        '--new-session',
        '--unshare-all',
        ...(network === 'host' ? ['--share-net'] : []),
        ...SYSTEM_RO.flatMap((p) => ['--ro-bind-try', p, p]),
        '--proc',
        '/proc',
        '--dev',
        '/dev',
        '--tmpfs',
        '/tmp',
        ...ro.flatMap((p) => ['--ro-bind', p, p]),
        ...rw.flatMap((p) => ['--bind', p, p]),
        '--chdir',
        '/tmp',
        '--',
      ];
      return {
        kind: 'bwrap',
        prefix,
        platform,
        network,
        protects: [
          'filesystem: only the system directories, the listed read-only paths and the listed writable paths exist; home directories, the run directory and secrets files do not',
          network === 'none' ? 'network: none' : 'network: SHARED with the host (operator choice)',
          'processes: the child sees and can signal only itself',
          'terminal and session: detached; dies when the host dies',
        ],
        notProtected: NOT_ANY,
        operatorOptOut: false,
      };
    }
    if (probe('unshare', ['-r', '-p', '-f', '-i', '-u', '-n', 'true'])) {
      if ((policy.require ?? 'filesystem') === 'namespaces') {
        return {
          kind: 'namespaces',
          prefix: ['unshare', '-r', '-p', '-f', '-i', '-u', ...(network === 'none' ? ['-n'] : []), '--kill-child', '--'],
          platform,
          network,
          protects: [
            network === 'none' ? 'network: none' : 'network: SHARED with the host (operator choice)',
            'processes: the child cannot see or signal other processes',
            'IPC and hostname: separate',
          ],
          notProtected: [
            'filesystem: the child can read every file this user can read and write every file this user can write (install bubblewrap for filesystem confinement)',
            ...NOT_ANY,
          ],
          operatorOptOut: false,
        };
      }
      reason =
        'bubblewrap (bwrap) is not usable here; only namespace isolation is available, which does not confine files (set require: "namespaces" to accept that)';
    } else reason = 'neither bubblewrap nor unprivileged user namespaces (unshare) work on this host';
  } else if (platform === 'darwin') {
    if (probe('sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true'])) {
      return {
        kind: 'macos-sandbox',
        prefix: ['sandbox-exec', '-p', macosSandboxProfile(ro, rw, network)],
        platform,
        network,
        protects: [
          'filesystem: everything is denied except reading the system directories and the listed read-only paths, and writing the listed writable paths; home directories, the run directory and secrets files cannot be read',
          network === 'none' ? 'network: none' : 'network: SHARED with the host (operator choice)',
          'system services: only those a program needs to start (no launch, pasteboard, keychain or window services)',
        ],
        notProtected: [
          'processes: the child can see other processes of this user (macOS has no process namespaces), though it may signal only itself',
          'file names and sizes elsewhere can be looked up (metadata), not read',
          ...NOT_ANY,
        ],
        operatorOptOut: false,
      };
    }
    reason = 'the macOS sandbox (sandbox-exec) does not work on this host';
  } else if (platform === 'win32')
    reason =
      'Windows has no confinement XO can set up without a helper of its own; run the MCP server in WSL with bubblewrap, in a container, or behind an operator wrapper (operatorWrapper)';
  else reason = `no confinement is implemented for platform "${platform}" (Linux and macOS)`;

  if (policy.allowUnconfined !== true && policy.disable !== true)
    throw new ConfinementUnavailableError(
      `cannot confine the MCP server: ${reason}. Run on Linux with bubblewrap or on macOS, or set allowUnconfined to accept the risk (it is recorded in the ledger).`,
    );
  return {
    kind: 'none',
    prefix: [],
    platform,
    network: 'unknown',
    protects: [],
    notProtected: [
      'filesystem: the server runs as the host user and can read and write whatever that user can',
      'network: unrestricted',
      "processes: can see and signal this user's other processes",
      ...NOT_ANY,
    ],
    operatorOptOut: true,
    ...(reason !== undefined ? { reason } : {}),
  };
}

/** A compact, secret-free record of a plan, for journals and logs. */
export function confinementRecord(c: Confinement): Record<string, unknown> {
  return {
    kind: c.kind,
    platform: c.platform,
    network: c.network,
    operatorOptOut: c.operatorOptOut,
    ...(c.reason !== undefined ? { reason: c.reason } : {}),
    protects: c.protects,
    notProtected: c.notProtected,
  };
}
