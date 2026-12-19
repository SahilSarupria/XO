import { useState } from 'react';
import { formatDate, formatNumber } from '../domain/locale';
import type { ApiProblem } from '../platform/client';
import type { WhatIfView } from '../platform/wire-applications';
import { useGuardedAction } from './actions';
import { Button, Field, Select } from './kit';
import { loadedValue, ProblemNotice, useLoad } from './primitives';
import { useSession } from './session';

/**
 * RT8 — "what if": the decisions XO made in past runs, made again with today's rules and, if chosen, another version of an XO
 * from the Library, with every one that would come out differently. Nothing is run again, sent or changed.
 */
const answerWords = (o: Readonly<Record<string, string>>): string =>
  o['withheld'] !== undefined
    ? `not given (${o['withheld']})`
    : Object.entries(o)
        .map(([k, v]) => `${k}: ${v}`)
        .join(', ') || 'no answer';

const WHY: Readonly<Record<WhatIfView['changes'][number]['because'], string>> = {
  version: 'the other version',
  rules: 'your rules since',
  both: 'both',
};

export function WhatIfReplay(props: { workspaceId: string }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const lib = useLoad(() => client.listLibrary(props.workspaceId, { scope: 'all' }), [client, props.workspaceId]);
  const [days, setDays] = useState(30);
  const [packageId, setPackageId] = useState('');
  const [result, setResult] = useState<WhatIfView | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const packages = (loadedValue(lib.state)?.items ?? []).filter((p) => p.capabilities.length > 0);
  const replay = () =>
    void run(async () => {
      setProblem(undefined);
      const r = await client.whatIf(props.workspaceId, { days, ...(packageId !== '' ? { packageId } : {}) });
      if (!r.ok) return setProblem(r.problem);
      setResult(r.value);
    });
  const t = result?.totals;
  return (
    <section className="stack" aria-labelledby="whatif-h">
      <h3 id="whatif-h">What would change</h3>
      <p className="muted small">
        Decide the work of past runs again, with your rules as they are today, and with another version of an XO if you choose one. You see
        every decision that would come out differently. Nothing is run again, sent or changed.
      </p>
      <div className="row">
        <Field label="Runs of the last">
          <Select
            value={String(days)}
            onChange={(e) => setDays(Number(e.target.value))}
            options={[7, 30, 90, 365].map((d) => ({ value: String(d), label: d === 365 ? 'year' : `${d} days` }))}
          />
        </Field>
        <Field label="With">
          <Select
            value={packageId}
            onChange={(e) => setPackageId(e.target.value)}
            options={[
              { value: '', label: 'the versions in use' },
              ...packages.map((p) => ({ value: p.id, label: `${p.name} ${p.version}${p.installed ? '' : ' (not installed)'}` })),
            ]}
          />
        </Field>
      </div>
      <div className="row">
        <Button variant="secondary" loading={busy} onClick={replay}>
          Decide them again
        </Button>
      </div>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {result !== undefined && t !== undefined ? (
        <div className="stack" aria-label="What would change" role="status">
          <p>
            {t.decisions === 0
              ? `No decision was made in runs since ${formatDate(result.since)}.`
              : `${formatNumber(t.decisions)} decisions in ${formatNumber(t.runs)} runs since ${formatDate(result.since)}: ${
                  t.changed === 0
                    ? 'none would change.'
                    : `${formatNumber(t.changed)} would change${t.newlyWithheld > 0 ? `, ${formatNumber(t.newlyWithheld)} of them no longer given` : ''}${
                        t.noLongerWithheld > 0 ? `, ${formatNumber(t.noLongerWithheld)} given that were not` : ''
                      }.`
                }`}
          </p>
          {result.changes.length > 0 ? (
            <ul className="small" aria-label="Decisions that would change">
              {result.changes.map((c, i) => (
                <li key={`${c.runId}-${c.row}-${c.step}-${i}`}>
                  <strong>{c.row}</strong> in {c.workflow} ({c.step}, {formatDate(c.at)}): was {answerWords(c.before)}; would be{' '}
                  {answerWords(c.after)}. Because of {WHY[c.because]}.
                </li>
              ))}
            </ul>
          ) : null}
          {result.more > 0 ? <p className="small muted">And {formatNumber(result.more)} more.</p> : null}
          {result.notReplayed.map((n) => (
            <p key={`${n.workflow}-${n.step}`} className="small muted">
              {n.workflow}, {n.step}: {n.why} ({formatNumber(n.rows)} rows).
            </p>
          ))}
        </div>
      ) : null}
    </section>
  );
}
