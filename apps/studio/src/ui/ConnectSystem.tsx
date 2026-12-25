/**
 * C4 — connect a system the business already uses (Google Sheets, Zoho, Tally, WhatsApp Business, Razorpay, HubSpot, Salesforce,
 * QuickBooks, Slack, Teams) from XO's recipe for it: the steps on that system's side, its credentials and options, and what XO may
 * do there. The platform makes an ordinary integration; each thing it does is still checked under Integrations before XO uses it.
 */
import { useMemo, useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { RecipeConnected, RecipeView } from '../platform/wire-capabilities';
import { Checkbox, Field, Select, TextField } from './kit';
import { Badge, Button, ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { useSession } from './session';

const CREDENTIAL_ORDER = ['clientId', 'username', 'key', 'refreshToken'] as const;
const SECRET = new Set(['key', 'refreshToken']);

export function ConnectSystem(props: { workspaceId: string; onConnected: () => void }) {
  const { client } = useSession();
  const recipes = useLoad(() => client.recipes(props.workspaceId), [client, props.workspaceId]);
  const [chosen, setChosen] = useState<string | undefined>();
  const list = loadedValue(recipes.state);
  const recipe = list?.recipes.find((r) => r.id === chosen);
  if (recipes.state.phase === 'loading') return <Skeleton label="Loading the systems XO knows" rows={2} />;
  if (recipes.state.phase === 'error') return <ProblemNotice problem={recipes.state.problem} onRetry={recipes.reload} />;
  if (list === undefined) return null;
  if (recipe !== undefined)
    return (
      <RecipeForm
        key={recipe.id}
        workspaceId={props.workspaceId}
        recipe={recipe}
        privateAddresses={list.privateAddresses}
        onBack={() => setChosen(undefined)}
        onConnected={() => {
          recipes.reload();
          props.onConnected();
        }}
      />
    );
  return (
    <div className="stack">
      <p className="muted small">
        Pick one: XO shows what to do on its side, then sets up what XO can do there. Nothing is used until a manager checks it.
      </p>
      <ul className="cs-grid" aria-label="Systems XO knows">
        {list.recipes.map((r) => (
          <li key={r.id}>
            <button type="button" className="cs-card" onClick={() => setChosen(r.id)} aria-label={`Connect ${r.name}`}>
              <span className="cs-name">{r.name}</span>
              <span className="muted small">
                {r.operations
                  .map((o) => o.does)
                  .filter((d, i, a) => a.indexOf(d) === i)
                  .join(' · ')}
              </span>
              {r.connected ? <Badge tone="success">Connected</Badge> : null}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function RecipeForm(props: {
  workspaceId: string;
  recipe: RecipeView;
  privateAddresses: boolean;
  onBack: () => void;
  onConnected: () => void;
}) {
  const { client } = useSession();
  const r = props.recipe;
  const [creds, setCreds] = useState<Record<string, string>>({});
  const [opts, setOpts] = useState<Record<string, string>>(() =>
    Object.fromEntries(r.options.flatMap((o) => (o.default !== undefined ? [[o.name, o.default]] : []))),
  );
  const [take, setTake] = useState<Set<string>>(() => new Set(r.operations.map((o) => o.label)));
  const [limits, setLimits] = useState<Record<string, { perCall: string; perRun: string }>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [done, setDone] = useState<RecipeConnected | undefined>();

  const optionProblem = (name: string): string | undefined => {
    const o = r.options.find((x) => x.name === name)!;
    const v = (opts[name] ?? '').trim();
    if (v === '') return o.optional === true ? undefined : 'Needed';
    return new RegExp(o.pattern).test(v) ? undefined : `Not in the form it takes (for example ${o.example})`;
  };
  const missingFor = (needs: readonly string[] | undefined) =>
    (needs ?? []).filter((n) => (opts[n] ?? '').trim() === '').map((n) => r.options.find((o) => o.name === n)?.label ?? n);
  const money = (label: string) => {
    const l = limits[label];
    const a = Number(l?.perCall);
    const b = Number(l?.perRun);
    return l !== undefined && a > 0 && b >= a ? { maxAmount: a, maxRunTotal: b } : undefined;
  };
  const credentialFields = CREDENTIAL_ORDER.filter((k) => r.credentials[k] !== undefined);
  const blockers = useMemo(() => {
    const out: string[] = [];
    for (const k of credentialFields) if ((creds[k] ?? '').trim().length < 4) out.push(`${r.credentials[k]} is needed`);
    for (const o of r.options) if (optionProblem(o.name) !== undefined) out.push(`${o.label}: ${optionProblem(o.name)}`);
    const offered = r.operations.filter((o) => take.has(o.label) && missingFor(o.needs).length === 0);
    if (offered.length === 0) out.push('Choose at least one thing XO may do there');
    for (const o of offered) if (o.movesMoney === true && money(o.label) === undefined) out.push(`Set the limits for “${o.label}”`);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [creds, opts, take, limits, r]);

  if (done !== undefined)
    return (
      <div className="stack" role="status">
        <p>
          <strong>{r.name} is connected.</strong> XO set up {done.added === 1 ? 'one thing' : `${done.added} things`} it can do there. Check
          each under Integrations below before XO uses it.
        </p>
        {done.skipped.length > 0 ? (
          <div>
            <p className="muted small">Not set up:</p>
            <ul className="small" aria-label="Not set up">
              {done.skipped.map((s) => (
                <li key={s.label}>
                  {s.label}: {s.why}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="row">
          <Button variant="secondary" onClick={props.onBack}>
            Connect another system
          </Button>
        </div>
      </div>
    );

  return (
    <form
      className="stack"
      aria-label={`Connect ${r.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (blockers.length > 0 || busy) return;
        setBusy(true);
        setProblem(undefined);
        void (async () => {
          const chosen = r.operations.filter((o) => take.has(o.label) && missingFor(o.needs).length === 0);
          const res = await client.connectRecipe(props.workspaceId, r.id, {
            credentials: Object.fromEntries(credentialFields.map((k) => [k, (creds[k] ?? '').trim()])),
            options: Object.fromEntries(
              Object.entries(opts)
                .filter(([, v]) => v.trim() !== '')
                .map(([k, v]) => [k, v.trim()]),
            ),
            take: chosen.map((o) => o.label),
            limits: Object.fromEntries(chosen.flatMap((o) => (o.movesMoney === true ? [[o.label, money(o.label)!]] : []))),
          });
          setBusy(false);
          if (!res.ok) return setProblem(res.problem);
          setCreds({});
          setDone(res.value);
          props.onConnected();
        })();
      }}
    >
      <div className="row between">
        <h4 className="cs-title">Connect {r.name}</h4>
        <Button variant="quiet" onClick={props.onBack}>
          Back to the list
        </Button>
      </div>
      <section aria-label={`On ${r.name}’s side`}>
        <p className="small">
          <strong>On {r.name}’s side</strong> ·{' '}
          <a href={r.docs} target="_blank" rel="noreferrer">
            its API reference
          </a>
        </p>
        <ol className="small cs-steps">
          {r.connect.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        {r.local === true && !props.privateAddresses ? (
          <p className="small cs-warn">
            This XO cannot reach addresses inside your office. Give the https address of a secure tunnel to it, or run XO in your office.
          </p>
        ) : null}
      </section>
      <div className="ys-grid">
        {credentialFields.map((k) => (
          <Field key={k} label={`${r.credentials[k]!}${SECRET.has(k) ? ' (kept sealed, never shown again)' : ''}`}>
            <TextField
              value={creds[k] ?? ''}
              onChange={(e) => setCreds({ ...creds, [k]: e.target.value })}
              type={SECRET.has(k) ? 'password' : 'text'}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
        ))}
        {r.options.map((o) => (
          <Field
            key={o.name}
            label={o.label}
            optional={o.optional === true}
            {...(o.help !== undefined ? { hint: o.help } : {})}
            error={(opts[o.name] ?? '') !== '' ? optionProblem(o.name) : undefined}
          >
            {o.choices !== undefined ? (
              <Select
                value={opts[o.name] ?? ''}
                onChange={(e) => setOpts({ ...opts, [o.name]: e.target.value })}
                options={o.choices.map((c) => ({ value: c, label: c }))}
              />
            ) : (
              <TextField
                value={opts[o.name] ?? ''}
                onChange={(e) => setOpts({ ...opts, [o.name]: e.target.value })}
                placeholder={o.example}
                autoComplete="off"
                spellCheck={false}
              />
            )}
          </Field>
        ))}
      </div>
      <fieldset className="stack cs-ops">
        <legend>What XO may do in {r.name}</legend>
        {r.operations.map((o) => {
          const missing = missingFor(o.needs);
          const on = take.has(o.label) && missing.length === 0;
          return (
            <div key={o.label} className="stack cs-op">
              <Checkbox
                label={o.label}
                checked={on}
                disabled={missing.length > 0}
                hint={
                  missing.length > 0
                    ? `Needs ${missing.join(' and ')}`
                    : `${o.does}${o.changes ? ' (changes something there)' : ' (only reads)'}${o.note !== undefined ? `. ${o.note}` : ''}`
                }
                onChange={(v) => {
                  const next = new Set(take);
                  if (v) next.add(o.label);
                  else next.delete(o.label);
                  setTake(next);
                }}
              />
              {on && o.movesMoney === true ? (
                <div className="ys-grid cs-money">
                  <Field label="The most one call may move (₹)">
                    <TextField
                      inputMode="decimal"
                      value={limits[o.label]?.perCall ?? ''}
                      onChange={(e) =>
                        setLimits({ ...limits, [o.label]: { perCall: e.target.value, perRun: limits[o.label]?.perRun ?? '' } })
                      }
                    />
                  </Field>
                  <Field label="The most one run may move (₹)">
                    <TextField
                      inputMode="decimal"
                      value={limits[o.label]?.perRun ?? ''}
                      onChange={(e) =>
                        setLimits({ ...limits, [o.label]: { perCall: limits[o.label]?.perCall ?? '', perRun: e.target.value } })
                      }
                    />
                  </Field>
                </div>
              ) : null}
            </div>
          );
        })}
      </fieldset>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="row">
        <Button type="submit" variant="primary" disabled={blockers.length > 0 || busy}>
          {busy ? 'Connecting…' : `Connect ${r.name}`}
        </Button>
        {blockers.length > 0 ? <span className="muted small">{blockers[0]}</span> : null}
      </div>
    </form>
  );
}
