import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { CommandRegistry } from '../../command-registry.js';
import type { ParsedArgs } from '../../arg-parser.js';

/**
 * D3 — workspace work from the command line, through the instance's API, as Studio does it: the same permissions, the same audit,
 * and the instance's residency rules on every model call (they are applied where the call is made, on the instance).
 *
 *   xo api <METHOD> <path> [--body <json> | --body-file <file>] [--query k=v …]   any operation of the API (/v1)
 *   xo ws list                                     the workspaces the key may open
 *   xo ws sources | upload <file>                  the workspace's sources; add one
 *   xo ws workflows | runs <workflowId> | run <workflowId>
 *   xo ws tasks                                    the approvals waiting for the key's person, soonest first
 *   xo ws approve|reject <workflowId> <runId> <approvalId> --digest <digest>
 *   xo ws explain <workflowId> <runId> [--row n]   why each row was decided or left out
 *   xo ws ask "<question>"                         an answer from the workspace's knowledge, with its sources
 *
 * The instance is `--api-url`, else XO_API_URL, else http://127.0.0.1:4000; the workspace `--ws`, else XO_WORKSPACE. The key is read
 * from XO_API_KEY only: a key on the command line lands in shell history and process listings. `--json` prints the raw answer.
 */
const SUBSYSTEM = 'workspace';

export interface WsIo {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly out: (s: string) => void;
  readonly err: (s: string) => void;
  readonly fetch?: typeof fetch;
}

const defaultIo = (): WsIo => ({
  env: process.env,
  out: (s) => void process.stdout.write(`${s}\n`),
  err: (s) => void process.stderr.write(`error: ${s}\n`),
});

const str = (f: ParsedArgs['flags'], k: string): string | undefined => (typeof f[k] === 'string' ? (f[k] as string) : undefined);

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function client(args: ParsedArgs, io: WsIo) {
  const base = `${(str(args.flags, 'api-url') ?? io.env['XO_API_URL'] ?? 'http://127.0.0.1:4000').replace(/\/+$/, '')}/v1`;
  const key = io.env['XO_API_KEY'];
  if (key === undefined || key === '') throw new ApiError(0, 'NO_KEY', 'set XO_API_KEY to an API key the instance issued');
  const f = io.fetch ?? fetch;
  return async <T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    query?: Readonly<Record<string, string>>,
    raw?: Buffer,
  ): Promise<T> => {
    const url = new URL(base + path);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
    const res = await f(url, {
      method,
      headers: {
        authorization: `Bearer ${key}`,
        accept: 'application/json',
        ...(raw !== undefined
          ? { 'content-type': 'application/octet-stream' }
          : body !== undefined
            ? { 'content-type': 'application/json' }
            : {}),
      },
      ...(raw !== undefined ? { body: raw } : body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(120_000),
    });
    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = text === '' ? undefined : JSON.parse(text);
    } catch {
      parsed = text;
    }
    if (!res.ok) {
      const e = (parsed as { error?: { code?: string; message?: string } } | undefined)?.error;
      throw new ApiError(res.status, e?.code ?? `HTTP_${res.status}`, e?.message ?? res.statusText);
    }
    return parsed as T;
  };
}

const workspaceOf = (args: ParsedArgs, io: WsIo): string => {
  const ws = str(args.flags, 'ws') ?? io.env['XO_WORKSPACE'];
  if (ws === undefined || ws === '')
    throw new ApiError(0, 'NO_WORKSPACE', 'name the workspace with --ws or XO_WORKSPACE (xo ws list shows them)');
  return encodeURIComponent(ws);
};

const enc = encodeURIComponent;

/** `xo api …` */
export async function apiCommand(args: ParsedArgs, io: WsIo = defaultIo()): Promise<number> {
  try {
    const [method, path] = args.positionals;
    if (method === undefined || path === undefined || !/^(GET|POST|PUT|PATCH|DELETE)$/i.test(method) || !path.startsWith('/'))
      return (io.err('usage: xo api <GET|POST|PUT|PATCH|DELETE> </path> [--body <json> | --body-file <file>] [--query k=v …]'), 2);
    const bodyText =
      str(args.flags, 'body') ??
      (str(args.flags, 'body-file') !== undefined ? await readFile(str(args.flags, 'body-file')!, 'utf8') : undefined);
    let body: unknown;
    if (bodyText !== undefined) {
      try {
        body = JSON.parse(bodyText);
      } catch {
        return (io.err('--body is JSON'), 2);
      }
    }
    const query: Record<string, string> = {};
    for (const q of args.flagLists['query'] ?? []) {
      const i = q.indexOf('=');
      if (i <= 0) return (io.err(`--query ${q}: write it as name=value`), 2);
      query[q.slice(0, i)] = q.slice(i + 1);
    }
    const r = await client(args, io)(method.toUpperCase(), path.replace(/^\/v1(?=\/)/, ''), body, query);
    io.out(JSON.stringify(r, null, 2));
    return 0;
  } catch (e) {
    return failed(e, io);
  }
}

function failed(e: unknown, io: WsIo): number {
  if (e instanceof ApiError) {
    io.err(e.status === 0 ? e.message : `${e.message} (${e.code}, HTTP ${e.status})`);
    return e.status === 0 ? 2 : 1;
  }
  io.err(e instanceof Error ? e.message : String(e));
  return 1;
}

/** `xo ws …` */
export async function wsCommand(args: ParsedArgs, io: WsIo = defaultIo()): Promise<number> {
  const [sub, ...rest] = args.positionals;
  const asJson = args.flags['json'] === true;
  try {
    const call = client(args, io);
    const show = (v: unknown, lines: () => string[]) => {
      if (asJson) io.out(JSON.stringify(v, null, 2));
      else for (const l of lines()) io.out(l);
    };
    switch (sub) {
      case 'list': {
        const r = await call<{ workspaces: { workspaceId: string; name?: string }[] }>('GET', '/workspaces');
        show(r, () =>
          r.workspaces.length === 0 ? ['no workspaces'] : r.workspaces.map((w) => `${w.workspaceId}  ${w.name ?? ''}`.trimEnd()),
        );
        return 0;
      }
      case 'sources': {
        const r = await call<{ sources: { sourceId: string; originalFilename?: string; byteSize?: number }[] }>(
          'GET',
          `/workspaces/${workspaceOf(args, io)}/sources`,
        );
        show(r, () => r.sources.map((s) => `${s.sourceId}  ${s.originalFilename ?? ''}`.trimEnd()));
        return 0;
      }
      case 'upload': {
        const file = rest[0];
        if (file === undefined) return (io.err('usage: xo ws upload <file>'), 2);
        const bytes = await readFile(file);
        const r = await call<{ sourceId: string }>(
          'POST',
          `/workspaces/${workspaceOf(args, io)}/sources`,
          undefined,
          { filename: basename(file) },
          bytes,
        );
        show(r, () => [`added ${basename(file)} as ${r.sourceId}`]);
        return 0;
      }
      case 'workflows': {
        const r = await call<{ workflows: { workflowId: string; name: string }[] }>(
          'GET',
          `/workspaces/${workspaceOf(args, io)}/constructed-workflows`,
        );
        show(r, () => (r.workflows.length === 0 ? ['no workflows'] : r.workflows.map((w) => `${w.workflowId}  ${w.name}`)));
        return 0;
      }
      case 'runs': {
        const wf = rest[0];
        if (wf === undefined) return (io.err('usage: xo ws runs <workflowId>'), 2);
        const r = await call<{ runs: { runId: string; state?: string; startedAt?: string }[] }>(
          'GET',
          `/workspaces/${workspaceOf(args, io)}/constructed-workflows/${enc(wf)}/runs`,
        );
        show(r, () => r.runs.map((x) => `${x.runId}  ${x.state ?? ''}  ${x.startedAt ?? ''}`.trimEnd()));
        return 0;
      }
      case 'run': {
        const wf = rest[0];
        if (wf === undefined) return (io.err('usage: xo ws run <workflowId>'), 2);
        const r = await call<{
          run: { runId: string; state: string; waitingFor?: { approvalId: string; digest: string; summary?: string }[] };
        }>('POST', `/workspaces/${workspaceOf(args, io)}/constructed-workflows/${enc(wf)}/runs`, {});
        show(r, () => [
          `${r.run.runId}  ${r.run.state}`,
          ...(r.run.waitingFor ?? []).map(
            (a) =>
              `  waiting for approval ${a.approvalId} (digest ${a.digest})${a.summary !== undefined ? `\n    ${a.summary.split('\n').join('\n    ')}` : ''}`,
          ),
        ]);
        return 0;
      }
      case 'tasks': {
        const r = await call<{
          tasks: { workflow: string; workflowId: string; runId: string; approvalId: string; dueAt?: string; mine: boolean }[];
        }>('GET', `/workspaces/${workspaceOf(args, io)}/tasks`);
        show(r, () =>
          r.tasks.length === 0
            ? ['nothing waiting for you']
            : r.tasks.map(
                (t) =>
                  `${t.mine ? '* ' : '  '}${t.workflow}  ${t.workflowId} ${t.runId} ${t.approvalId}${t.dueAt !== undefined ? `  due ${t.dueAt}` : ''}`,
              ),
        );
        return 0;
      }
      case 'approve':
      case 'reject': {
        const [wf, runId, approvalId] = rest;
        const digest = str(args.flags, 'digest');
        if (wf === undefined || runId === undefined || approvalId === undefined || digest === undefined)
          return (io.err(`usage: xo ws ${sub} <workflowId> <runId> <approvalId> --digest <digest>`), 2);
        const r = await call<{ run?: { state: string }; votes?: { have: number; need: number } }>(
          'POST',
          `/workspaces/${workspaceOf(args, io)}/constructed-workflows/${enc(wf)}/runs/${enc(runId)}/approvals/${enc(approvalId)}`,
          { action: sub, digest },
        );
        show(r, () => [
          r.votes !== undefined && r.run === undefined
            ? `vote recorded (${r.votes.have} of ${r.votes.need})`
            : `run ${r.run?.state ?? 'updated'}`,
        ]);
        return 0;
      }
      case 'explain': {
        const [wf, runId] = rest;
        if (wf === undefined || runId === undefined) return (io.err('usage: xo ws explain <workflowId> <runId> [--row n]'), 2);
        const row = str(args.flags, 'row');
        const r = await call<{
          rows: {
            label: string;
            decisions: { step: string; decided: boolean; withheld?: string; because: string[] }[];
            leftOut?: { why: string }[];
          }[];
        }>(
          'GET',
          `/workspaces/${workspaceOf(args, io)}/constructed-workflows/${enc(wf)}/runs/${enc(runId)}/explain`,
          undefined,
          row !== undefined ? { row } : {},
        );
        show(r, () =>
          r.rows.flatMap((x) => [
            x.label,
            ...x.decisions.flatMap((d) => [
              `  ${d.step}: ${d.decided ? 'decided' : `not decided (${d.withheld ?? ''})`}`,
              ...d.because.map((b) => `    - ${b}`),
            ]),
            ...(x.leftOut ?? []).map((l) => `  left out: ${l.why}`),
          ]),
        );
        return 0;
      }
      case 'ask': {
        const text = rest.join(' ').trim();
        if (text === '') return (io.err('usage: xo ws ask "<question>"'), 2);
        const r = await call<{
          answer: { kind: string; text?: string; reason?: string; citations?: { index: number; sourceName: string }[] };
        }>('POST', `/workspaces/${workspaceOf(args, io)}/ask`, { text, context: { place: 'home' } });
        show(r, () => [
          r.answer.text ?? r.answer.reason ?? `(${r.answer.kind})`,
          ...(r.answer.citations ?? []).map((c) => `  [${c.index}] ${c.sourceName}`),
        ]);
        return 0;
      }
      default:
        io.err(
          'usage: xo ws list | sources | upload <file> | workflows | runs <wf> | run <wf> | tasks | approve|reject <wf> <run> <approval> --digest d | explain <wf> <run> [--row n] | ask "<question>"',
        );
        return 2;
    }
  } catch (e) {
    return failed(e, io);
  }
}

export function registerCommands(registry: CommandRegistry): void {
  registry.declareSubsystem(SUBSYSTEM, 'workspace work through the instance’s API, under its permissions, audit and residency rules');
  registry.register({
    name: 'api',
    subsystem: SUBSYSTEM,
    usage:
      'xo api <METHOD> </path> [--body <json> | --body-file <file>] [--query k=v …]   any operation of the instance’s API (XO_API_URL, XO_API_KEY)',
    run: (args) => apiCommand(args),
  });
  registry.register({
    name: 'ws',
    subsystem: SUBSYSTEM,
    usage: 'xo ws list | sources | upload | workflows | runs | run | tasks | approve | reject | explain | ask   [--ws <id>] [--json]',
    run: (args) => wsCommand(args),
  });
}
