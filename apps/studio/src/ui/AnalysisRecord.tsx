/**
 * X21 — how XO read a document (what it read again, what it took from an earlier reading) and the signed record of the analysis,
 * which a person can have checked here or download to check with the server's public key, without XO.
 */
import { useState } from 'react';
import type { AttestationView, Compilation } from '../platform/wire';
import { Button, ProblemNotice } from './primitives';
import { useSession } from './session';
import type { ApiProblem } from '../platform/client';

const parts = (n: number) => `${n} ${n === 1 ? 'part' : 'parts'}`;
const all = (n: number) => (n === 1 ? 'the one part' : `all ${n} parts`);

/** What the compilation read anew and what it took from an earlier reading, in a sentence. */
export function readingSentence(c: Compilation): string | undefined {
  const inc = c.incremental;
  if (inc === undefined) return undefined;
  const k = inc.stages.find((s) => s.stage === 'knowledge') ?? inc.stages[0];
  if (k === undefined) return undefined;
  if (inc.notKept !== undefined) return `XO read ${all(k.units)} of this document; nothing was kept for next time (${inc.notKept}).`;
  if (k.reused === 0) return `XO read ${all(k.units)} of this document.`;
  if (k.extracted === 0)
    return `Nothing had changed since XO last read this document: ${all(k.units)} ${k.units === 1 ? 'was' : 'were'} taken from that reading.`;
  return `XO read again the ${parts(k.extracted)} that changed, and took the other ${k.reused} from its earlier reading of this document.`;
}

/** Each check the server made, in words a person reads. */
const CHECK_WORDS: Readonly<Record<string, { ok: string; failed: string }>> = {
  signature: { ok: "The signature is this server's.", failed: "The signature is not this server's." },
  statement: { ok: 'The record can be read.', failed: 'The record cannot be read.' },
  compilation: { ok: 'The record is for this analysis.', failed: 'The record is for another analysis.' },
  artifact: { ok: 'The stored results are the ones that were signed.', failed: 'The stored results have changed since they were signed.' },
  graph: { ok: 'The stored rules are the ones that were signed.', failed: 'The stored rules have changed since they were signed.' },
};

function save(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type CheckState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'checking' }
  | { readonly phase: 'done'; readonly view: AttestationView }
  | { readonly phase: 'error'; readonly problem: ApiProblem };

export function AnalysisRecord(props: { workspaceId: string; compilation: Compilation }) {
  const { client, mode } = useSession();
  const [check, setCheck] = useState<CheckState>({ phase: 'idle' });
  const c = props.compilation;
  const reading = readingSentence(c);
  const run = async () => {
    setCheck({ phase: 'checking' });
    const r = await client.getAttestation(props.workspaceId, c.compilationId);
    setCheck(r.ok ? { phase: 'done', view: r.value } : { phase: 'error', problem: r.problem });
  };
  return (
    <section className="xoi-card" aria-labelledby="record-h">
      <h2 id="record-h">How XO read it</h2>
      {reading !== undefined ? <p className="small">{reading}</p> : null}
      {c.attestation === undefined ? (
        <p className="muted small">This analysis was made before XO signed its analyses.</p>
      ) : c.attestation.status === 'not_signed' ? (
        <p className="muted small">This analysis has no signed record: {c.attestation.why}.</p>
      ) : (
        <>
          <p className="small">
            XO signed a record of this analysis: exactly which document it read, which version of XO read it, and what it found. Anyone can
            check the signature with this server&rsquo;s public key.
          </p>
          <div className="row">
            <Button variant="secondary" onClick={() => void run()} disabled={check.phase === 'checking'}>
              {check.phase === 'checking' ? 'Checking…' : 'Check the signed record'}
            </Button>
            {check.phase === 'done' ? (
              <Button
                variant="secondary"
                onClick={() =>
                  save(
                    `signed-record-${c.compilationId}.json`,
                    JSON.stringify({ envelope: check.view.envelope, publicKeyPem: check.view.publicKeyPem }, null, 2),
                  )
                }
              >
                Download the signed record
              </Button>
            ) : null}
          </div>
          {check.phase === 'error' ? <ProblemNotice problem={check.problem} onRetry={() => void run()} /> : null}
          {check.phase === 'done' ? (
            check.view.verification.ok ? (
              <p className="notice notice-success small" role="status">
                Checked: the signature is this server&rsquo;s, and what is stored now is exactly what was signed.
              </p>
            ) : (
              <div className="notice notice-warning small" role="alert">
                <p>The signed record does not match what is stored now:</p>
                <ul>
                  {check.view.verification.checks
                    .filter((x) => !x.ok)
                    .map((x) => (
                      <li key={x.check}>{CHECK_WORDS[x.check]?.failed ?? x.detail}</li>
                    ))}
                </ul>
              </div>
            )
          ) : null}
          {mode === 'builder' ? (
            <dl className="xoi-dl">
              <dt>Signing key</dt>
              <dd className="mono">{c.attestation.keyId}</dd>
              <dt>Record</dt>
              <dd className="mono">{c.attestation.statementDigest}</dd>
              <dt>Format</dt>
              <dd>in-toto statement in a DSSE envelope, Ed25519</dd>
            </dl>
          ) : null}
        </>
      )}
    </section>
  );
}
